import { preliminaryDeclaration } from '../common/preliminary-review';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException
} from '@nestjs/common';
import { EnquiryStatus, EnquiryType, KycCaseStatus, KycFormSectionKey, NotificationType, Prisma } from '@prisma/client';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { basename, isAbsolute, join, normalize, relative } from 'path';
import PizZip from 'pizzip';
import { randomUUID } from 'crypto';
import { beneficialOwners } from '../common/ownership';
import { documentPeopleRows } from './document-people';
import { chainParentId, directOwnershipTotal, overOwnedCompanies } from '../common/preliminary-ownership-chain';
import { KycPdfRenderer } from '../kyc/export/kyc-pdf-renderer';
import { preliminaryPdfHtml } from './preliminary-pdf';
import { isPathInsideRoot, standardDocumentKinds, validateUploadFiles } from '../common/security/upload-security';
import { MrzResult } from '../common/mrz';
import { IdDocumentReaderService } from '../compliance-clients/id-document-reader.service';
import { DocumentReaderService } from '../compliance-clients/document-reader.service';
import { identityReading } from '../common/identity-reading';
import { clampPage, pagingOf, searchTerm, TablePage, TableQueryDto } from '../common/table-query';
import { RequestUser } from '../common/types/request-user.type';
import { userSummarySelect } from '../common/user-summary';
import { PrismaService } from '../prisma/prisma.service';
import { CreateEnquiryDto } from './dto/create-enquiry.dto';
import { AddEnquiryCommentDto, UpdateEnquiryDto, UpdateEnquiryStatusDto } from './dto/update-enquiry.dto';

const REQUIRED_DOCUMENT_TYPES = [
  'Commercial Registration / CR Extract',
  'Entity Card / Computer Card',
  'Certificate of Incorporation',
  'Articles of Association',
  'Company Profile',
  'QID / Passport copies',
  'CR of legal entity shareholders',
  'National address certificates',
  'Latest Audited Financial Statements',
  'Tax Card'
];

@Injectable()
export class EnquiriesService {
  private readonly logger = new Logger(EnquiriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly preliminaryPdf: KycPdfRenderer,
    @Optional() private readonly idReader?: IdDocumentReaderService,
    @Optional() private readonly documentReader?: DocumentReaderService
  ) {}

  // Pre-fills a person's passport / QID details on the enquiry form. Reading is a convenience: when the file cannot
  // be read the user types the values. Nothing is stored; the copy itself is uploaded with the enquiry attachments.
  async readIdentityDocument(identityType: string | undefined, files: Array<{ originalname: string; mimetype: string; size: number; buffer: Buffer }>) {
    if (files.length !== 1) throw new BadRequestException('Select one file to read.');
    validateUploadFiles(files, standardDocumentKinds, 'document');
    let read: MrzResult | null = null;
    try {
      read = this.idReader ? await this.idReader.read(files[0]) : null;
    } catch {
      read = null;
    }
    // A card without machine-readable lines (older residency permit) is read from its printed labels.
    let card = null;
    if (this.idReader) card = await this.idReader.readPrintedCard(files[0]).catch(() => null);
    return identityReading(read, identityType, card);
  }

  // Reads a company's Commercial Registration to pre-fill the company and its corporate shareholders on the enquiry
  // form: with the company's AI service when it is set up, otherwise on this server. Nothing is stored.
  async readCompanyDocument(user: RequestUser, files: Array<{ originalname: string; mimetype: string; size: number; buffer: Buffer }>, documentType?: string) {
    if (files.length !== 1) throw new BadRequestException('Select one file to read.');
    validateUploadFiles(files, standardDocumentKinds, 'document');
    if (!this.documentReader) throw new BadRequestException('Document reading is not available.');
    const types: Record<string, string> = {
      'Commercial Registration / CR Extract': 'CR_EXTRACT_EN', 'Commercial Registration Extract (Arabic)': 'CR_EXTRACT_AR',
      'Public CR (Public portal)': 'PUBLIC_CR', 'Entity Card / Computer Card': 'COMPUTER_CARD',
      'Tax Card': 'TAX_CARD', 'Commercial License': 'COMMERCIAL_LICENSE',
      'Certificate of Incorporation': 'CERT_INCORPORATION', 'Articles of Association': 'ARTICLES'
    };
    const type = documentType ? types[documentType] : 'CR_EXTRACT_EN';
    if (documentType && !type) throw new BadRequestException('Unsupported company document type.');
    return this.documentReader.read(user.tenantId || '', type, files[0]);
  }

  async downloadPreliminaryPdf(user: RequestUser, id: string) {
    const { data } = await this.getPreliminaryKyc(user, id);
    if (!Object.keys(data).length) throw new BadRequestException('No Preliminary KYC form is available to download.');
    return this.preliminaryPdf.render(preliminaryPdfHtml(data), { headerTemplate: '<span></span>', footerTemplate: '<span></span>', marginTopMm: 12, marginBottomMm: 12, marginLeftMm: 12, marginRightMm: 12 });
  }

  async create(user: RequestUser, dto: CreateEnquiryDto) {
    try {
      const tenantId = this.getTenantId(user);
      await this.assertClientTenant(user, dto.clientId);

      const enquiryId = await this.prisma.$transaction(async (prisma) => {
        // nextEnquiryCode holds the register lock, so two quick clicks cannot both pass the duplicate check.
        const enquiryCode = await this.nextEnquiryCode(prisma, tenantId);
        await this.assertNoOpenDuplicate(prisma, tenantId, dto);
        const enquiry = await prisma.enquiry.create({
          data: {
            tenantId,
            enquiryCode,
            enquiryType: dto.enquiryType,
            clientId: dto.enquiryType === EnquiryType.CURRENT_CLIENT_NEW_SERVICES ? dto.clientId : undefined,
            companyName: dto.companyName,
            proposedCompanyName: dto.proposedCompanyName,
            requestedServices: dto.requestedServices || [],
            keyContactName: dto.keyContactName,
            keyContactEmail: dto.keyContactEmail,
            keyContactPhone: dto.keyContactPhone,
            keyContactPosition: dto.keyContactPosition,
            headOfficeCountry: dto.headOfficeCountry,
            branchCountry: dto.branchCountry,
            areaOfOperation: dto.areaOfOperation,
            details: this.jsonValue(dto.details),
            notes: dto.notes,
            createdById: user.id,
            attachments: {
              create:
                dto.attachments?.map((attachment) => ({
                  tenantId,
                  documentType: attachment.documentType,
                  fileName: attachment.fileName,
                  storagePath: attachment.storagePath,
                  mimeType: attachment.mimeType,
                  size: attachment.size,
                  createdBy: user.id
                })) || []
            }
          }
        });

        await prisma.enquiryStatusHistory.create({
          data: {
            tenantId,
            enquiryId: enquiry.id,
            toStatus: EnquiryStatus.DRAFT,
            note: 'Enquiry created',
            changedById: user.id
          }
        });

        const reviewerRecipients = await prisma.user.findMany({
          where: {
            tenantId,
            roles: {
              some: {
                role: { name: { in: ['DMLRO', 'MLRO', 'SEF'] } }
              }
            }
          },
          select: { id: true }
        });

        if (reviewerRecipients.length) {
          await prisma.notification.createMany({
            data: reviewerRecipients.map((recipient) => ({
              tenantId,
              enquiryId: enquiry.id,
              recipientId: recipient.id,
              type: NotificationType.GENERAL,
              title: 'New enquiry created',
              message: `${this.enquiryDisplayName(enquiry)} was created by BD and is awaiting enquiry workflow action.`
            }))
          });
        }

        return enquiry.id;
      });

      return this.findOne(user, enquiryId);
    } catch (error) {
      this.logCreateFailure(user, dto, error);
      if (error instanceof HttpException) throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        throw this.enquiryCreateDatabaseException(error);
      }
      if (error instanceof Prisma.PrismaClientValidationError) {
        throw new ServiceUnavailableException(
          'Unable to create the enquiry because the application and database schema are not compatible. Please contact the system administrator.'
        );
      }
      throw error;
    }
  }

  findAll(user: RequestUser) {
    return this.prisma.enquiry.findMany({
      where: this.tenantWhere(user),
      orderBy: { createdAt: 'desc' },
      include: {
        client: true,
        generatedKycCases: { select: { id: true, kycNumber: true, title: true, status: true }, orderBy: { createdAt: 'desc' }, take: 1 },
        attachments: true,
        comments: { orderBy: { createdAt: 'desc' }, include: { author: { select: userSummarySelect } } },
        statusHistory: { orderBy: { createdAt: 'desc' }, include: { changedBy: { select: userSummarySelect } } }
      }
    });
  }

  // The enquiry register as a table: search, sort, quick tab, type filter and paging done here, on top of the same
  // tenant scoping as the full list. Rows are light (no comments, history or attachments).
  async table(user: RequestUser, query: TableQueryDto): Promise<TablePage<unknown>> {
    const q = searchTerm(query);
    const type = (Object.values(EnquiryType) as string[]).includes(query.type || '') ? { enquiryType: query.type as EnquiryType } : {};
    const common: Prisma.EnquiryWhereInput = {
      AND: [
        this.tenantWhere(user),
        type,
        q
          ? {
              OR: [
                { enquiryCode: { contains: q, mode: 'insensitive' } },
                { companyName: { contains: q, mode: 'insensitive' } },
                { proposedCompanyName: { contains: q, mode: 'insensitive' } },
                { keyContactName: { contains: q, mode: 'insensitive' } },
                { keyContactEmail: { contains: q, mode: 'insensitive' } },
                { client: { name: { contains: q, mode: 'insensitive' } } }
              ]
            }
          : {}
      ]
    };
    const tabs: Record<string, EnquiryStatus[]> = {
      draft: [EnquiryStatus.DRAFT],
      review: [EnquiryStatus.SUBMITTED_TO_AML_SUPERVISOR],
      returned: [EnquiryStatus.RETURNED_TO_BD],
      ready: [EnquiryStatus.READY_FOR_KYC, EnquiryStatus.CONVERTED_TO_KYC],
      closed: [EnquiryStatus.CLOSED]
    };
    const tab = query.tab && tabs[query.tab] ? query.tab : 'all';
    const where: Prisma.EnquiryWhereInput = tab === 'all' ? common : { AND: [common, { status: { in: tabs[tab] } }] };
    const direction = query.dir === 'asc' ? 'asc' : 'desc';
    const orderBy: Prisma.EnquiryOrderByWithRelationInput[] =
      query.sort === 'code' ? [{ enquiryCode: direction }]
      : query.sort === 'name' ? [{ companyName: direction }, { proposedCompanyName: direction }]
      : query.sort === 'status' ? [{ status: direction }, { createdAt: 'desc' }]
      : [{ createdAt: query.dir === 'asc' ? 'asc' : 'desc' }];
    const { pageSize, requested } = pagingOf(query);
    const [total, groups] = await Promise.all([
      this.prisma.enquiry.count({ where }),
      this.prisma.enquiry.groupBy({ by: ['status'], where: common, _count: { _all: true } })
    ]);
    const page = clampPage(requested, total, pageSize);
    const items = await this.prisma.enquiry.findMany({
      where,
      orderBy: [...orderBy, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, enquiryCode: true, enquiryType: true, status: true, companyName: true, proposedCompanyName: true, requestedServices: true,
        keyContactName: true, keyContactEmail: true, createdAt: true, updatedAt: true,
        client: { select: { id: true, name: true } },
        generatedKycCases: { select: { id: true, kycNumber: true, title: true, status: true }, orderBy: { createdAt: 'desc' }, take: 1 }
      }
    });
    const byStatus = new Map(groups.map((group) => [group.status, group._count._all]));
    const counts: Record<string, number> = { all: groups.reduce((sum, group) => sum + group._count._all, 0) };
    for (const [key, statuses] of Object.entries(tabs)) counts[key] = statuses.reduce((sum, status) => sum + (byStatus.get(status) || 0), 0);
    return { items, total, page, pageSize, counts };
  }

  async findOne(user: RequestUser, id: string) {
    const enquiry = await this.prisma.enquiry.findFirst({
      where: { id, ...this.tenantWhere(user) },
      include: {
        client: { include: { contacts: true, kycCases: true } },
        generatedKycCases: { select: { id: true, kycNumber: true, title: true, status: true }, orderBy: { createdAt: 'asc' } },
        attachments: { orderBy: { createdAt: 'desc' } },
        comments: { orderBy: { createdAt: 'desc' }, include: { author: { select: userSummarySelect } } },
        statusHistory: { orderBy: { createdAt: 'desc' }, include: { changedBy: { select: userSummarySelect } } },
        createdBy: { select: userSummarySelect }
      }
    });

    if (!enquiry) {
      throw new NotFoundException('Enquiry not found');
    }

    return enquiry;
  }

  async update(user: RequestUser, id: string, dto: UpdateEnquiryDto) {
    const existing = await this.findOne(user, id);
    if (!(await this.canModifyEnquiry(user, existing.status, id))) {
      throw new BadRequestException('This enquiry has already been submitted. It can be edited again only after AML returns it to BD.');
    }

    await this.assertClientTenant(user, dto.clientId || undefined);
    const nextClientId =
      dto.enquiryType && dto.enquiryType !== EnquiryType.CURRENT_CLIENT_NEW_SERVICES
        ? null
        : dto.clientId === undefined
          ? undefined
          : dto.clientId || null;

    await this.prisma.$transaction(async (prisma) => {
      await this.lockEnquiryRegister(prisma, existing.tenantId);
      await this.assertNoOpenDuplicate(prisma, existing.tenantId, {
        enquiryType: dto.enquiryType ?? existing.enquiryType,
        companyName: dto.companyName === undefined ? existing.companyName : dto.companyName,
        proposedCompanyName: dto.proposedCompanyName === undefined ? existing.proposedCompanyName : dto.proposedCompanyName,
        clientId: nextClientId === undefined ? existing.clientId : nextClientId
      }, existing.id);
      if (dto.attachments) {
        await prisma.enquiryAttachment.deleteMany({
          where: { enquiryId: existing.id, tenantId: existing.tenantId }
        });
      }

      await prisma.enquiry.update({
        where: { id: existing.id },
        data: {
          enquiryType: dto.enquiryType,
          clientId: nextClientId,
          companyName: dto.companyName,
          proposedCompanyName: dto.proposedCompanyName,
          requestedServices: dto.requestedServices,
          keyContactName: dto.keyContactName,
          keyContactEmail: dto.keyContactEmail,
          keyContactPhone: dto.keyContactPhone,
          keyContactPosition: dto.keyContactPosition,
          headOfficeCountry: dto.headOfficeCountry,
          branchCountry: dto.branchCountry,
          areaOfOperation: dto.areaOfOperation,
          details: this.jsonValue({ ...this.objectValue(existing.details), ...this.objectValue(dto.details) }),
          notes: dto.notes,
          ...(dto.attachments
            ? {
                attachments: {
                  create: dto.attachments.map((attachment) => ({
                    tenantId: existing.tenantId,
                    documentType: attachment.documentType,
                    fileName: attachment.fileName,
                    storagePath: attachment.storagePath,
                    mimeType: attachment.mimeType,
                    size: attachment.size,
                    createdBy: user.id
                  }))
                }
              }
            : {})
        }
      });
    });

    return this.findOne(user, id);
  }

  async updateStatus(user: RequestUser, id: string, dto: UpdateEnquiryStatusDto) {
    const existing = await this.findOne(user, id);

    if (existing.status === EnquiryStatus.CONVERTED_TO_KYC) {
      throw new BadRequestException('This enquiry has already been converted to KYC and its status cannot be changed.');
    }

    await this.prisma.$transaction(async (prisma) => {
      await prisma.enquiry.update({
        where: { id: existing.id },
        data: { status: dto.status }
      });

      await prisma.enquiryStatusHistory.create({
        data: {
          tenantId: existing.tenantId,
          enquiryId: existing.id,
          fromStatus: existing.status,
          toStatus: dto.status,
          note: dto.note,
          changedById: user.id
        }
      });

      if (dto.status === EnquiryStatus.SUBMITTED_TO_AML_SUPERVISOR) {
        const submittableStatuses: EnquiryStatus[] = [EnquiryStatus.DRAFT, EnquiryStatus.RETURNED_TO_BD];
        if (!submittableStatuses.includes(existing.status)) {
          throw new BadRequestException('This enquiry has already been submitted to AML Supervisor.');
        }
        if (existing.enquiryType === EnquiryType.PROPOSED_COMPANY) {
          this.assertCompletePreliminaryKyc(this.objectValue(this.objectValue(existing.details).preliminaryKyc));
        }

        const recipients = await prisma.user.findMany({
          where: {
            tenantId: existing.tenantId,
            roles: {
              some: {
                role: { name: { in: ['AML_SUPERVISOR', 'AML_TEAM'] } }
              }
            }
          },
          select: { id: true }
        });

        await prisma.notification.createMany({
          data: (recipients.length ? recipients : [{ id: null }]).map((recipient) => ({
            tenantId: existing.tenantId,
            enquiryId: existing.id,
            recipientId: recipient.id,
            type: NotificationType.AML_CASE_SUBMITTED,
            title: 'Enquiry submitted to AML Supervisor',
            message: `${this.enquiryDisplayName(existing)} is ready for AML Supervisor review.`
          }))
        });
      }

      if (dto.status === EnquiryStatus.RETURNED_TO_BD) {
        if (!this.hasAnyRole(user, ['AML_SUPERVISOR', 'AML_TEAM', 'COMPANY_ADMIN', 'SUPER_ADMIN'])) {
          throw new ForbiddenException('Only AML reviewers can return an enquiry to BD.');
        }

        const recipients = await prisma.user.findMany({
          where: {
            tenantId: existing.tenantId,
            roles: {
              some: {
                role: { name: 'OPERATING_TEAM' }
              }
            }
          },
          select: { id: true }
        });

        await prisma.notification.createMany({
          data: (recipients.length ? recipients : [{ id: null }]).map((recipient) => ({
            tenantId: existing.tenantId,
            enquiryId: existing.id,
            recipientId: recipient.id,
            type: NotificationType.ADDITIONAL_INFORMATION_REQUESTED,
            title: 'Enquiry returned to BD',
            message: `${this.enquiryDisplayName(existing)} was returned to BD by AML for additional documents or information.`
          }))
        });
      }

      if (dto.status === EnquiryStatus.READY_FOR_KYC && !this.hasAnyRole(user, ['AML_SUPERVISOR', 'AML_TEAM', 'COMPANY_ADMIN', 'SUPER_ADMIN'])) {
        throw new ForbiddenException('Only AML reviewers can mark an enquiry ready for KYC.');
      }
    });

    return this.findOne(user, id);
  }

  async addComment(user: RequestUser, id: string, dto: AddEnquiryCommentDto) {
    const existing = await this.findOne(user, id);

    await this.prisma.enquiryComment.create({
      data: {
        tenantId: existing.tenantId,
        enquiryId: existing.id,
        body: dto.body,
        authorId: user.id
      }
    });

    return this.findOne(user, id);
  }

  async convertToKyc(user: RequestUser, id: string) {
    try {
      return await this.convertToKycUnsafe(user, id);
    } catch (error) {
      this.logConvertFailure(user, id, error);
      if (error instanceof HttpException) throw error;
      if (
        error instanceof Prisma.PrismaClientKnownRequestError ||
        error instanceof Prisma.PrismaClientValidationError
      ) {
        throw new BadRequestException('Unable to create KYC case from this enquiry. Confirm the latest database migrations are applied and try again.');
      }
      throw new BadRequestException('Unable to create KYC case from this enquiry. Check the server log for the exact conversion error.');
    }
  }

  private async convertToKycUnsafe(user: RequestUser, id: string) {
    const enquiry = await this.findOne(user, id);

    if (enquiry.status === EnquiryStatus.CONVERTED_TO_KYC) {
      throw new BadRequestException('This enquiry has already been converted to a KYC case.');
    }

    if (enquiry.status !== EnquiryStatus.READY_FOR_KYC) {
      throw new BadRequestException('Mark the enquiry as ready for KYC before creating the KYC case.');
    }

    const tenantId = this.getTenantId(user);
    const displayName = this.enquiryDisplayName(enquiry);
    const details = this.objectValue(enquiry.details);

    return this.prisma.$transaction(async (prisma) => {
      const existingKycCase = await prisma.kycCase.findFirst({
        where: { tenantId, sourceEnquiryId: enquiry.id }
      });
      if (existingKycCase) {
        const resumedStatus = enquiry.attachments.length ? KycCaseStatus.LEGAL_DOCUMENTS_UPLOADED : KycCaseStatus.LEGAL_DOCUMENTS_PENDING;
        const claimed = await prisma.enquiry.updateMany({
          where: { id: enquiry.id, tenantId, status: EnquiryStatus.READY_FOR_KYC },
          data: { status: EnquiryStatus.CONVERTED_TO_KYC }
        });
        if (claimed.count !== 1) {
          throw new BadRequestException('This enquiry is no longer ready to resume its KYC case.');
        }
        await prisma.kycCase.update({ where: { id: existingKycCase.id }, data: { status: resumedStatus, updatedAt: new Date() } });
        await prisma.kycCaseStatusHistory.create({
          data: {
            tenantId,
            kycCaseId: existingKycCase.id,
            fromStatus: existingKycCase.status,
            toStatus: resumedStatus,
            changedById: user.id,
            note: `KYC case resumed after BD corrected enquiry ${enquiry.enquiryCode}`
          }
        });
        return prisma.kycCase.findUniqueOrThrow({ where: { id: existingKycCase.id } });
      }

      const claimed = await prisma.enquiry.updateMany({
        where: {
          id: enquiry.id,
          tenantId,
          status: EnquiryStatus.READY_FOR_KYC,
          generatedKycCases: { none: {} }
        },
        data: { status: EnquiryStatus.CONVERTED_TO_KYC }
      });

      if (claimed.count !== 1) {
        throw new BadRequestException('This enquiry has already been converted to a KYC case.');
      }

      let clientId = enquiry.clientId;

      if (!clientId) {
        const client = await prisma.client.create({
          data: {
            tenantId,
            name: displayName,
            industry: this.optionalText(details.proposedBusinessActivity),
            country: enquiry.headOfficeCountry || enquiry.branchCountry,
            contacts: enquiry.keyContactName
              ? {
                  create: {
                    tenantId,
                    name: enquiry.keyContactName,
                    email: enquiry.keyContactEmail,
                    phone: enquiry.keyContactPhone,
                    position: enquiry.keyContactPosition,
                    isPrimary: true
                  }
                }
              : undefined
          }
        });
        clientId = client.id;
      }

      const serviceName = this.serviceDisplayName(enquiry.requestedServices);
      const service = serviceName
        ? await prisma.clientService.upsert({
            where: { tenantId_name: { tenantId, name: serviceName } },
            update: {},
            create: { tenantId, name: serviceName }
          })
        : null;

      const kycNumber = await this.nextKycNumber(prisma, tenantId);
      const createdCase = await prisma.kycCase.create({
        data: {
          tenantId,
          sourceEnquiryId: enquiry.id,
          clientId,
          serviceId: service?.id,
          title: `${displayName} KYC`,
          kycNumber,
          status: enquiry.attachments.length ? KycCaseStatus.LEGAL_DOCUMENTS_UPLOADED : KycCaseStatus.LEGAL_DOCUMENTS_PENDING,
          createdById: user.id
        }
      });

      const legalDocuments = enquiry.attachments.map((attachment) => ({
        tenantId,
        kycCaseId: createdCase.id,
        documentType: attachment.documentType,
        fileName: attachment.fileName,
        storagePath: this.copyEnquiryAttachmentToLegalDocuments(enquiry.tenantId, createdCase.id, attachment),
        mimeType: attachment.mimeType,
        size: attachment.size,
        uploadedById: user.id
      }));

      if (legalDocuments.length) {
        await prisma.legalDocument.createMany({ data: legalDocuments });
      }

      const form = await prisma.kycForm.create({
        data: {
          tenantId,
          kycCaseId: createdCase.id,
          createdBy: user.id,
          updatedBy: user.id
        }
      });

      const preliminaryKyc = this.objectValue(details.preliminaryKyc);
      // People added with their positions on the Attachments step. A proposed company already has them on the Ownership and
      // Management steps; the other enquiry types have no such steps, so their KYC rows come from here.
      const attachmentPeople = enquiry.enquiryType === EnquiryType.PROPOSED_COMPANY ? documentPeopleRows(null) : documentPeopleRows(details.documentPeople);
      const preliminaryShareholders = [...this.asArray<Record<string, unknown>>(preliminaryKyc.shareholders), ...attachmentPeople.shareholders].map<Record<string, unknown>>((row) => ({ ...row, id: row.id || randomUUID() }));
      const preliminaryUbos = [...this.asArray<Record<string, unknown>>(preliminaryKyc.ubos), ...attachmentPeople.ubos];
      const preliminaryManagement = [...this.asArray<Record<string, unknown>>(preliminaryKyc.management), ...attachmentPeople.management];
      const ownershipIds = new Map(preliminaryShareholders.map((row) => [String(row.id || ''), randomUUID()]));
      const ownershipRows = preliminaryShareholders.filter((row) => this.optionalText(row.fullName)).map<Record<string, unknown> & { id: string }>((row) => ({
        ...row, id: ownershipIds.get(String(row.id || '')) || randomUUID(),
        parentRowId: ownershipIds.get(chainParentId(row, preliminaryShareholders)) || '',
        residenceAddress: row.address, shareholderPercentage: row.ownershipPercentage
      }));
      const beneficialRows = beneficialOwners(preliminaryShareholders, preliminaryUbos).map<Record<string, unknown> & { id: string }>((row) => ({
        ...row, id: randomUUID(), parentRowId: row.parentRowId ? ownershipIds.get(String(row.parentRowId)) || '' : '',
        sourceShareholderId: ownershipIds.get(String(row.sourceShareholderId || row.id || '')) || '',
        residenceAddress: row.address, uboInterestPercentage: row.ownershipPercentage, shareholderType: 'Individual'
      }));
      if (preliminaryShareholders.length || attachmentPeople.ubos.length) {
        await prisma.kycShareholder.createMany({
          data: ownershipRows.map((row, index) => ({
            id: row.id,
            tenantId, kycCaseId: createdCase.id, kycFormId: form.id, fullName: this.optionalText(row.fullName) || '', nationality: this.optionalText(row.nationality),
            identityNumber: this.optionalText(row.identityNumber), residenceAddress: this.optionalText(row.address), ownershipPercentage: this.ownershipPercentageValue(row.ownershipPercentage),
            dateOfBirth: this.preliminaryDate(row.dateOfBirth),
            sortOrder: index, createdBy: user.id, updatedBy: user.id
          }))
        });
        const ubos = beneficialRows;
        if (ubos.length) {
          await prisma.kycUbo.createMany({ data: ubos.map((row, index) => ({
            id: row.id,
            tenantId, kycCaseId: createdCase.id, kycFormId: form.id, fullName: this.optionalText(row.fullName) || '', nationality: this.optionalText(row.nationality),
            identityNumber: this.optionalText(row.identityNumber), residenceAddress: this.optionalText(row.address), ownershipPercentage: this.ownershipPercentageValue(row.ownershipPercentage),
            dateOfBirth: this.preliminaryDate(row.dateOfBirth),
            sortOrder: index, createdBy: user.id, updatedBy: user.id
          })) });
        }
      }
      if (preliminaryManagement.length) {
        await prisma.kycManager.createMany({ data: preliminaryManagement.filter((row) => this.optionalText(row.fullName)).map((row, index) => ({
          tenantId, kycCaseId: createdCase.id, kycFormId: form.id, fullName: this.optionalText(row.fullName) || '', identityNumber: this.optionalText(row.identityNumber),
          nationality: this.optionalText(row.nationality), position: this.optionalText(row.position) || this.asArray<string>(row.positions).map(String).filter(Boolean).join(', ') || null,
          dateOfBirth: this.preliminaryDate(row.dateOfBirth), qidNumber: this.optionalText(row.qidNumber), qidExpiry: this.preliminaryDate(row.qidExpiry),
          passportNumber: this.optionalText(row.passportNumber), passportExpiry: this.preliminaryDate(row.passportExpiry), isPep: row.isPep === 'Yes' || row.isPep === 'No' ? row.isPep : null,
          sortOrder: index, createdBy: user.id, updatedBy: user.id
        })) });
      }

      const sectionA = { ...this.enquirySectionA(enquiry, details), ...(enquiry.enquiryType === EnquiryType.PROPOSED_COMPANY ? { preliminaryKyc } : {}) };
      const sectionE = this.enquirySectionE(enquiry, details);
      const requiredRows = this.requiredDocumentRows(legalDocuments);

      await prisma.kycSectionData.createMany({
        data: [
          ...(enquiry.enquiryType === EnquiryType.PROPOSED_COMPANY ? [{
            tenantId, kycCaseId: createdCase.id, kycFormId: form.id, sectionKey: KycFormSectionKey.CLIENT_DECLARATION,
            data: this.requiredJsonValue(preliminaryDeclaration(preliminaryKyc)), createdBy: user.id, updatedBy: user.id
          }] : []),
          {
            tenantId, kycCaseId: createdCase.id, kycFormId: form.id, sectionKey: KycFormSectionKey.OWNERSHIP,
            data: this.requiredJsonValue({ shareholders: ownershipRows, ubos: beneficialRows }), createdBy: user.id, updatedBy: user.id
          },
          {
            tenantId,
            kycCaseId: createdCase.id,
            kycFormId: form.id,
            sectionKey: KycFormSectionKey.GENERAL_COMPANY,
            data: this.requiredJsonValue(sectionA),
            createdBy: user.id,
            updatedBy: user.id
          },
          {
            tenantId,
            kycCaseId: createdCase.id,
            kycFormId: form.id,
            sectionKey: KycFormSectionKey.COMMUNICATION_PERSON,
            data: this.requiredJsonValue(sectionE),
            createdBy: user.id,
            updatedBy: user.id
          },
          {
            tenantId,
            kycCaseId: createdCase.id,
            kycFormId: form.id,
            sectionKey: KycFormSectionKey.REQUIRED_DOCUMENTS,
            data: this.requiredJsonValue({ documents: requiredRows }),
            createdBy: user.id,
            updatedBy: user.id
          }
        ]
      });

      await prisma.kycRequiredDocument.createMany({
        data: requiredRows.map((row, index) => ({
          tenantId,
          kycCaseId: createdCase.id,
          kycFormId: form.id,
          documentType: row.documentType,
          isRequired: true,
          isProvided: Boolean(row.isProvided),
          fileName: row.fileName || null,
          storagePath: row.storagePath || null,
          mimeType: row.mimeType || null,
          size: row.size || null,
          sortOrder: index,
          createdBy: user.id,
          updatedBy: user.id
        }))
      });

      await prisma.kycCaseStatusHistory.create({
        data: {
          tenantId,
          kycCaseId: createdCase.id,
          toStatus: createdCase.status,
          changedById: user.id,
          note: `KYC case created from enquiry ${enquiry.enquiryCode}`
        }
      });

      await prisma.workflowComment.create({
        data: {
          tenantId,
          kycCaseId: createdCase.id,
          authorId: user.id,
          body: `Created from enquiry ${enquiry.enquiryCode}.`
        }
      });

      await prisma.enquiry.update({
        where: { id: enquiry.id },
        data: { clientId }
      });

      await prisma.enquiryStatusHistory.create({
        data: {
          tenantId,
          enquiryId: enquiry.id,
          fromStatus: enquiry.status,
          toStatus: EnquiryStatus.CONVERTED_TO_KYC,
          note: `Converted to KYC case ${createdCase.title}`,
          changedById: user.id
        }
      });

      return prisma.kycCase.findUniqueOrThrow({
        where: { id: createdCase.id },
        include: {
          client: { include: { contacts: true } },
          service: true,
          legalDocuments: { orderBy: { createdAt: 'desc' } },
          comments: { include: { author: { select: userSummarySelect } }, orderBy: { createdAt: 'desc' } },
          statusHistory: { orderBy: { createdAt: 'asc' } },
          notifications: { orderBy: { createdAt: 'desc' } }
        }
      });
    });
  }

  async uploadAttachmentFile(
    user: RequestUser,
    id: string,
    documentType: string,
    file?: { originalname: string; mimetype?: string; size: number; buffer?: Buffer }
  ) {
    const updated = await this.uploadAttachmentFiles(user, id, documentType, file ? [file] : []);
    return updated;
  }

  async getPreliminaryKyc(user: RequestUser, id: string) {
    const enquiry = await this.findOne(user, id);
    this.assertProposedCompanyEnquiry(enquiry);
    const details = this.objectValue(enquiry.details);
    const preliminary = this.objectValue(details.preliminaryKyc);
    const kycNumber = enquiry.generatedKycCases[0]?.kycNumber;
    return { enquiry, data: Object.keys(preliminary).length ? { ...preliminary, kycNumber: kycNumber || '' } : preliminary, completedAt: this.optionalText(preliminary.completedAt) };
  }

  async savePreliminaryKyc(user: RequestUser, id: string, dto: Record<string, unknown>) {
    const enquiry = await this.findOne(user, id);
    this.assertProposedCompanyEnquiry(enquiry);
    if (!(await this.canModifyEnquiry(user, enquiry.status, id))) {
      throw new BadRequestException('The Preliminary KYC form is locked after the enquiry is submitted. AML must return the enquiry before it can be edited.');
    }
    const data = this.preliminaryKycData(dto, enquiry);
    await this.prisma.enquiry.update({
      where: { id: enquiry.id },
      data: { details: this.requiredJsonValue({ ...this.objectValue(enquiry.details), preliminaryKyc: data }) }
    });
    return this.getPreliminaryKyc(user, id);
  }

  async completePreliminaryKyc(user: RequestUser, id: string, dto: Record<string, unknown>) {
    const saved = await this.savePreliminaryKyc(user, id, dto);
    this.assertCompletePreliminaryKyc(saved.data);
    const data = { ...saved.data, completedAt: new Date().toISOString(), completedById: user.id };
    await this.prisma.enquiry.update({
      where: { id },
      data: { details: this.requiredJsonValue({ ...this.objectValue(saved.enquiry.details), preliminaryKyc: data }) }
    });
    return this.getPreliminaryKyc(user, id);
  }

  async uploadAttachmentFiles(
    user: RequestUser,
    id: string,
    documentType: string,
    files: Array<{ originalname: string; mimetype?: string; size: number; buffer?: Buffer }> = []
  ) {
    if (!documentType?.trim()) {
      throw new BadRequestException('Document type is required');
    }

    if (!files.length) {
      throw new BadRequestException('Upload enquiry attachment files');
    }

    validateUploadFiles(files, ['pdf', 'word', 'excel', 'image'], 'enquiry attachment');

    const enquiry = await this.findOne(user, id);
    if (!(await this.canModifyEnquiry(user, enquiry.status, id))) {
      throw new BadRequestException('This enquiry has already been submitted. Uploads are enabled again only after AML returns it to BD.');
    }

    const uploadRoot = this.enquiryAttachmentUploadRoot();
    const enquiryDirectory = join(uploadRoot, enquiry.tenantId, enquiry.id);
    mkdirSync(enquiryDirectory, { recursive: true });

    const attachments = files.map((file, index) => {
      const fileName = this.safeFileName(file.originalname);
      const storedFileName = `${Date.now()}-${index}-${fileName}`;
      writeFileSync(join(enquiryDirectory, storedFileName), file.buffer!);

      return {
        tenantId: enquiry.tenantId,
        enquiryId: enquiry.id,
        documentType: documentType.trim(),
        fileName,
        storagePath: join(enquiry.tenantId, enquiry.id, storedFileName),
        mimeType: file.mimetype,
        size: file.size,
        createdBy: user.id
      };
    });

    await this.prisma.enquiryAttachment.createMany({ data: attachments });

    return this.findOne(user, id);
  }

  async getAttachmentFile(user: RequestUser, id: string, attachmentId: string) {
    const enquiry = await this.findOne(user, id);
    const attachment = enquiry.attachments.find((item) => item.id === attachmentId);

    if (!attachment) {
      throw new NotFoundException('Enquiry attachment not found');
    }

    if (!attachment.storagePath) {
      throw new NotFoundException('Uploaded file is not available for this attachment');
    }

    const absolutePath = this.resolveEnquiryAttachmentPath(attachment.storagePath);

    if (!absolutePath || !existsSync(absolutePath)) {
      throw new NotFoundException('Uploaded file is not available for this attachment');
    }

    return {
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
      content: readFileSync(absolutePath)
    };
  }

  async getAttachmentGroupZip(user: RequestUser, id: string, documentType: string) {
    if (!documentType?.trim()) {
      throw new BadRequestException('Document type is required');
    }

    const enquiry = await this.findOne(user, id);
    const attachments = enquiry.attachments.filter((item) => item.documentType === documentType && item.storagePath);

    if (!attachments.length) {
      throw new NotFoundException('No uploaded files are available for this attachment group');
    }

    const zip = new PizZip();
    const usedNames = new Set<string>();

    for (const attachment of attachments) {
      const absolutePath = this.resolveEnquiryAttachmentPath(attachment.storagePath!);
      if (!absolutePath || !existsSync(absolutePath)) continue;

      const fileName = this.uniqueArchiveFileName(this.safeFileName(attachment.fileName), usedNames);
      zip.file(fileName, readFileSync(absolutePath));
    }

    if (!Object.keys(zip.files).length) {
      throw new NotFoundException('Uploaded files are not available for this attachment group');
    }

    return {
      fileName: `${this.safeFileName(documentType)}.zip`,
      content: zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' })
    };
  }

  // Who may delete an enquiry:
  // - Super Admin: any enquiry (unchanged).
  // - Operations and Company Admin: only an enquiry that never became a KYC case and is still with Operations
  //   (draft or returned to BD). Once AML has it, or a KYC case exists, it stays for the audit trail.
  async remove(user: RequestUser, id: string) {
    const existing = await this.findOne(user, id);
    if (!this.hasAnyRole(user, ['SUPER_ADMIN'])) {
      if (!this.hasAnyRole(user, ['OPERATING_TEAM', 'COMPANY_ADMIN'])) throw new ForbiddenException('Only Operations or an administrator can delete enquiries.');
      const deletable: EnquiryStatus[] = [EnquiryStatus.DRAFT, EnquiryStatus.RETURNED_TO_BD];
      const kycCases = await this.prisma.kycCase.count({ where: { sourceEnquiryId: existing.id, tenantId: existing.tenantId } });
      if (kycCases || !deletable.includes(existing.status)) {
        throw new BadRequestException(`${existing.enquiryCode} cannot be deleted: it has already been sent to AML${kycCases ? ' and has a KYC case' : ''}. Only draft or returned enquiries can be deleted.`);
      }
    }

    // Record the deletion in the same transaction, so a delete never happens without an audit entry.
    await this.prisma.$transaction([
      this.prisma.auditLog.create({
        data: {
          tenantId: existing.tenantId,
          actorId: user.id,
          action: 'DELETE',
          entityType: 'Enquiry',
          entityId: existing.id,
          metadata: { enquiryCode: existing.enquiryCode, companyName: existing.companyName, status: existing.status }
        }
      }),
      this.prisma.enquiry.delete({ where: { id: existing.id } })
    ]);

    this.removeEnquiryAttachmentDirectory(existing.tenantId, existing.id);

    return { id: existing.id };
  }

  // Duplicate check for the enquiry form: is there already an open enquiry for this company / client?
  async findOpenDuplicate(user: RequestUser, query: { enquiryType?: string; name?: string; clientId?: string; excludeId?: string }) {
    const tenantId = this.getTenantId(user);
    const enquiryType = Object.values(EnquiryType).includes(query.enquiryType as EnquiryType) ? (query.enquiryType as EnquiryType) : undefined;
    if (!enquiryType) return { duplicate: null };
    const duplicate = await this.openDuplicate(this.prisma, tenantId, {
      enquiryType,
      companyName: query.name,
      proposedCompanyName: query.name,
      clientId: query.clientId
    }, query.excludeId);
    return { duplicate: duplicate ? { id: duplicate.id, enquiryCode: duplicate.enquiryCode, stage: duplicate.stage, message: this.duplicateMessage(duplicate) } : null };
  }

  private async assertNoOpenDuplicate(
    prisma: Prisma.TransactionClient, tenantId: string,
    candidate: { enquiryType?: EnquiryType | null; companyName?: string | null; proposedCompanyName?: string | null; clientId?: string | null },
    excludeId?: string
  ) {
    const duplicate = await this.openDuplicate(prisma, tenantId, candidate, excludeId);
    if (duplicate) throw new ConflictException(this.duplicateMessage(duplicate));
  }

  // One open enquiry per company (or per client for new services). An enquiry stays "open" until it is closed,
  // or until its KYC case finishes (client active or rejected). Names match ignoring case, spaces and punctuation,
  // and across the existing-company and proposed-company types (the same name is the same company).
  private async openDuplicate(
    prisma: Prisma.TransactionClient | PrismaService, tenantId: string,
    candidate: { enquiryType?: EnquiryType | null; companyName?: string | null; proposedCompanyName?: string | null; clientId?: string | null },
    excludeId?: string
  ) {
    const type = candidate.enquiryType;
    if (!type) return null;
    const byClient = type === EnquiryType.CURRENT_CLIENT_NEW_SERVICES;
    const rawName = type === EnquiryType.PROPOSED_COMPANY ? candidate.proposedCompanyName : candidate.companyName;
    const key = enquiryNameKey(rawName);
    if (byClient ? !candidate.clientId : !key) return null;
    const rows = await prisma.enquiry.findMany({
      where: {
        tenantId,
        enquiryType: byClient ? type : { in: [EnquiryType.EXISTING_LEGAL_ENTITY, EnquiryType.PROPOSED_COMPANY] },
        status: { not: EnquiryStatus.CLOSED },
        ...(excludeId ? { id: { not: excludeId } } : {}),
        ...(byClient ? { clientId: candidate.clientId } : {})
      },
      select: {
        id: true, enquiryCode: true, enquiryType: true, status: true, companyName: true, proposedCompanyName: true,
        generatedKycCases: { select: { status: true }, orderBy: { createdAt: 'desc' }, take: 1 }
      },
      orderBy: { createdAt: 'asc' }
    });
    const finishedKyc: KycCaseStatus[] = [KycCaseStatus.CLIENT_ACTIVE, KycCaseStatus.CLIENT_REJECTED, KycCaseStatus.MLRO_REJECTED, KycCaseStatus.SEF_REJECTED];
    for (const row of rows) {
      const rowName = row.enquiryType === EnquiryType.PROPOSED_COMPANY ? row.proposedCompanyName : row.companyName;
      if (!byClient && enquiryNameKey(rowName) !== key) continue;
      const kycStatus = row.generatedKycCases[0]?.status;
      if (row.status === EnquiryStatus.CONVERTED_TO_KYC && kycStatus && finishedKyc.includes(kycStatus)) continue;
      const stage = row.status === EnquiryStatus.CONVERTED_TO_KYC
        ? 'its KYC is in progress'
        : { DRAFT: 'it is a draft', SUBMITTED_TO_AML_SUPERVISOR: 'it is with the AML Supervisor', RETURNED_TO_BD: 'it was returned to BD for correction', READY_FOR_KYC: 'it is ready for KYC' }[row.status as string] || 'it is still open';
      return { id: row.id, enquiryCode: row.enquiryCode, name: rowName || '', stage };
    }
    return null;
  }

  private duplicateMessage(duplicate: { enquiryCode: string; name: string; stage: string }) {
    const subject = duplicate.name ? `"${duplicate.name}"` : 'this client';
    return `An enquiry for ${subject} already exists: ${duplicate.enquiryCode} (${duplicate.stage}). Open ${duplicate.enquiryCode} and continue there instead of creating a new one.`;
  }

  private lockEnquiryRegister(prisma: Prisma.TransactionClient, tenantId: string) {
    const year = new Date().getFullYear();
    return prisma.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}), CAST(${year} AS INTEGER))`;
  }

  private async nextEnquiryCode(prisma: Prisma.TransactionClient, tenantId: string) {
    const year = new Date().getFullYear();
    const prefix = `ENQ-${year}-`;

    await this.lockEnquiryRegister(prisma, tenantId);
    const latest = await prisma.enquiry.findFirst({
      where: {
        tenantId,
        enquiryCode: { startsWith: prefix }
      },
      orderBy: { enquiryCode: 'desc' },
      select: { enquiryCode: true }
    });

    const latestSequence = latest?.enquiryCode.startsWith(prefix)
      ? Number.parseInt(latest.enquiryCode.slice(prefix.length), 10)
      : 0;
    const nextSequence = Number.isFinite(latestSequence) ? latestSequence + 1 : 1;
    return `${prefix}${String(nextSequence).padStart(4, '0')}`;
  }

  private async nextKycNumber(prisma: Prisma.TransactionClient, tenantId: string) {
    const year = new Date().getFullYear();
    const prefix = `KYC-${year}-`;
    const count = await prisma.kycCase.count({
      where: {
        tenantId,
        kycNumber: { startsWith: prefix }
      }
    });

    return `${prefix}${String(count + 1).padStart(4, '0')}`;
  }

  private async assertClientTenant(user: RequestUser, clientId?: string) {
    if (!clientId) return;
    const client = await this.prisma.client.findFirst({
      where: { id: clientId, ...this.tenantWhere(user) }
    });

    if (!client) {
      throw new NotFoundException('Client not found for this enquiry');
    }
  }

  private jsonValue(data?: Record<string, unknown>) {
    return data === undefined ? undefined : (JSON.parse(JSON.stringify(data)) as Prisma.InputJsonValue);
  }

  private requiredJsonValue(data: unknown) {
    return JSON.parse(JSON.stringify(data)) as Prisma.InputJsonValue;
  }

  private tenantWhere(user: RequestUser) {
    return user.roles.includes('SUPER_ADMIN') ? {} : { tenantId: this.getTenantId(user) };
  }

  private getTenantId(user: RequestUser) {
    if (user.roles.includes('SUPER_ADMIN') && !user.tenantId) {
      throw new ForbiddenException('Super admin must act within a tenant for this operation');
    }

    if (!user.tenantId) {
      throw new ForbiddenException('User is not assigned to a tenant');
    }

    return user.tenantId;
  }

  private async canModifyEnquiry(user: RequestUser, status: EnquiryStatus, enquiryId: string) {
    if (!this.hasAnyRole(user, ['COMPANY_ADMIN', 'SUPER_ADMIN'])) {
      const cases = await this.prisma.kycCase.findMany({
        where: { sourceEnquiryId: enquiryId, ...this.tenantWhere(user) },
        select: { status: true }
      });
      const preparationStatuses: KycCaseStatus[] = [KycCaseStatus.INQUIRY_RECEIVED, KycCaseStatus.PROPOSAL_OPTIONAL, KycCaseStatus.LEGAL_DOCUMENTS_PENDING, KycCaseStatus.LEGAL_DOCUMENTS_UPLOADED, KycCaseStatus.RETURNED_TO_BD, KycCaseStatus.SUPERVISOR_REVIEW_PENDING, KycCaseStatus.SUPERVISOR_ADDITIONAL_INFORMATION_REQUIRED, KycCaseStatus.DMLRO_ADDITIONAL_INFORMATION_REQUIRED, KycCaseStatus.MLRO_ADDITIONAL_INFORMATION_REQUIRED];
      if (cases.some((item) => !preparationStatuses.includes(item.status))) return false;
    }
    if (this.hasAnyRole(user, ['COMPANY_ADMIN', 'SUPER_ADMIN', 'AML_SUPERVISOR', 'AML_TEAM'])) {
      return true;
    }

    const editableStatuses: EnquiryStatus[] = [EnquiryStatus.DRAFT, EnquiryStatus.RETURNED_TO_BD];
    return editableStatuses.includes(status);
  }

  private assertProposedCompanyEnquiry(enquiry: { enquiryType: EnquiryType }) {
    if (enquiry.enquiryType !== EnquiryType.PROPOSED_COMPANY) {
      throw new BadRequestException('Preliminary KYC is available only for Proposed Company - No Legal Status Yet enquiries.');
    }
  }

  private preliminaryKycData(dto: Record<string, unknown>, enquiry: { proposedCompanyName: string | null; details: unknown }) {
    const existing = this.objectValue(this.objectValue(enquiry.details).preliminaryKyc);
    const expectedBusiness = dto.expectedBusiness === undefined
      ? existing.expectedBusiness
      : (Array.isArray(dto.expectedBusiness) ? dto.expectedBusiness : [dto.expectedBusiness])
          .map((value) => this.optionalText(value))
          .filter((value): value is string => Boolean(value));
    return {
      ...existing,
      companyName: this.optionalText(dto.companyName) || enquiry.proposedCompanyName || '',
      proposedLegalForm: this.optionalText(dto.proposedLegalForm),
      jurisdiction: this.optionalText(dto.jurisdiction),
      countryOfIncorporation: dto.countryOfIncorporation === undefined ? this.optionalText(existing.countryOfIncorporation) : this.optionalText(dto.countryOfIncorporation),
      businessActivity: this.optionalText(dto.businessActivity),
      registeredOfficeAddress: this.optionalText(dto.registeredOfficeAddress),
      sourceOfFunds: this.optionalText(dto.sourceOfFunds),
      expectedBusiness,
      // A company row may name another company row as parentRowId (a parent company in the ownership chain).
      // Links to a missing, non-company or circular parent are cleared, so the row counts as a direct shareholder.
      shareholders: ((rows) => rows.map((row) => ({ ...row, parentRowId: chainParentId(row, rows) })))(this.asArray<Record<string, unknown>>(dto.shareholders).map((row) => ({
        id: this.optionalText(row.id) || randomUUID(), shareholderType: row.shareholderType === 'Corporate Entity' ? 'Corporate Entity' : 'Individual', parentRowId: this.optionalText(row.parentRowId),
        fullName: this.optionalText(row.fullName), nationality: this.optionalText(row.nationality), identityNumber: this.optionalText(row.identityNumber),
        ...this.preliminaryPersonFields(row),
        address: this.optionalText(row.address), ownershipPercentage: this.optionalText(row.ownershipPercentage), isUbo: Boolean(row.isUbo)
      }))),
      ubos: this.asArray<Record<string, unknown>>(dto.ubos).map((row) => ({
        id: this.optionalText(row.id) || randomUUID(), shareholderType: 'Individual', parentRowId: this.optionalText(row.parentRowId), sourceShareholderId: this.optionalText(row.sourceShareholderId),
        fullName: this.optionalText(row.fullName), nationality: this.optionalText(row.nationality), identityNumber: this.optionalText(row.identityNumber),
        ...this.preliminaryPersonFields(row),
        address: this.optionalText(row.address), ownershipPercentage: this.optionalText(row.ownershipPercentage), ...(row.parentRowId ? { uboPercentage: this.optionalText(row.uboPercentage) || '' } : {}), isUbo: true
      })),
      management: this.asArray<Record<string, unknown>>(dto.management).map((row) => ({
        id: this.optionalText(row.id) || randomUUID(),
        fullName: this.optionalText(row.fullName), identityNumber: this.optionalText(row.identityNumber), nationality: this.optionalText(row.nationality), ...this.preliminaryPersonFields(row),
        position: this.optionalText(row.position) || this.asArray<string>(row.positions).map(String).filter(Boolean).join(', '), positions: this.asArray<string>(row.positions).map(String).filter(Boolean), positionOther: this.optionalText(row.positionOther)
      })),
      documents: this.asArray<Record<string, unknown>>(dto.documents).map((row) => ({
        documentType: this.optionalText(row.documentType), description: this.optionalText(row.description), available: Boolean(row.available)
      })),
      contact: this.objectValue(dto.contact),
      declaration: this.objectValue(dto.declaration),
      updatedAt: new Date().toISOString()
    };
  }

  // A YYYY-MM-DD date typed on the enquiry form; anything else is left empty rather than failing the conversion.
  private preliminaryDate(value: unknown) {
    const text = this.optionalText(value);
    if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
    const date = new Date(`${text}T00:00:00.000Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  // Passport / QID split (number + expiry), date of birth (or incorporation for a company) and PEP Yes / No.
  // Field names match the KYC form rows, so they carry over when the enquiry becomes a KYC case.
  private preliminaryPersonFields(row: Record<string, unknown>) {
    return {
      dateOfBirth: this.optionalText(row.dateOfBirth),
      passportNumber: this.optionalText(row.passportNumber), passportExpiry: this.optionalText(row.passportExpiry),
      qidNumber: this.optionalText(row.qidNumber), qidExpiry: this.optionalText(row.qidExpiry),
      isPep: row.isPep === 'Yes' || row.isPep === 'No' ? row.isPep : null
    };
  }

  private assertCompletePreliminaryKyc(data: Record<string, unknown>) {
    const required = ['companyName', 'proposedLegalForm', 'jurisdiction', 'businessActivity', 'registeredOfficeAddress', 'sourceOfFunds'];
    if (required.some((key) => !this.optionalText(data[key]))) {
      throw new BadRequestException('Complete all Preliminary KYC company details before submitting the enquiry.');
    }
    const shareholders = this.asArray<Record<string, unknown>>(data.shareholders);
    if (!shareholders.length || shareholders.some((row) => !this.optionalText(row.fullName) || !this.optionalText(row.ownershipPercentage))) {
      throw new BadRequestException('Add at least one proposed shareholder with name and ownership percentage.');
    }
    shareholders.forEach((row) => this.ownershipPercentageValue(row.ownershipPercentage));
    // Parent companies hold a share of the company above them, so only direct shareholders count towards 100%.
    const total = directOwnershipTotal(shareholders);
    if (Math.abs(total - 100) > 0.005) {
      throw new BadRequestException(`Direct shareholder ownership must total 100%. Current total: ${total.toFixed(2)}%.`);
    }
    const overOwned = overOwnedCompanies(shareholders, this.asArray<Record<string, unknown>>(data.ubos))[0];
    if (overOwned) {
      throw new BadRequestException(`Owners of ${overOwned.name} add up to ${overOwned.total.toFixed(2)}%. The owners of one company cannot exceed 100%.`);
    }
    const management = this.asArray<Record<string, unknown>>(data.management);
    for (const row of this.asArray<Record<string, unknown>>(data.ubos)) {
      if (row.parentRowId) {
        if (!this.optionalText(row.uboPercentage)) throw new BadRequestException('Enter a UBO percentage for each beneficial owner linked to a corporate shareholder.');
        this.ownershipPercentageValue(row.uboPercentage);
      }
    }
    if (!management.length || management.some((row) => !this.optionalText(row.fullName) || !this.optionalText(row.position))) {
      throw new BadRequestException('Add at least one proposed management or control person with name and position.');
    }
    if (!this.asArray<Record<string, unknown>>(data.documents).some((row) => Boolean(row.available))) {
      throw new BadRequestException('Confirm at least one required Preliminary KYC document is available.');
    }
  }

  private hasAnyRole(user: RequestUser, roles: string[]) {
    return user.roles.some((role) => roles.includes(role));
  }

  private enquiryAttachmentUploadRoot() {
    return normalize(process.env.ENQUIRY_UPLOAD_DIR || join(process.cwd(), 'uploads', 'enquiry-attachments'));
  }

  private legalDocumentUploadRoot() {
    return normalize(process.env.UPLOAD_DIR || join(process.cwd(), 'uploads', 'legal-documents'));
  }

  private logCreateFailure(user: RequestUser, dto: CreateEnquiryDto, error: unknown) {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    const errorMessage = error instanceof Error ? error.message : String(error);
    this.logger.error(
      `Unable to create enquiry for user=${user.email} roles=${user.roles.join(',')} tenantId=${user.tenantId || 'none'} enquiryType=${dto.enquiryType}: ${errorName}: ${errorMessage}`
    );
  }

  private logConvertFailure(user: RequestUser, enquiryId: string, error: unknown) {
    const errorName = error instanceof Error ? error.name : 'UnknownError';
    const errorMessage = error instanceof Error ? error.message : String(error);
    const errorStack = error instanceof Error ? error.stack : undefined;
    this.logger.error(
      `Unable to convert enquiry=${enquiryId} for user=${user.email} roles=${user.roles.join(',')} tenantId=${user.tenantId || 'none'}: ${errorName}: ${errorMessage}`,
      errorStack
    );
  }

  private enquiryDisplayName(enquiry: { companyName: string | null; proposedCompanyName: string | null; enquiryCode: string }) {
    return enquiry.companyName || enquiry.proposedCompanyName || enquiry.enquiryCode;
  }

  private serviceDisplayName(services: string[]) {
    return services.filter(Boolean).join(', ');
  }

  private objectValue(value: unknown) {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  }

  private asArray<T>(value: unknown): T[] {
    return Array.isArray(value) ? (value as T[]) : [];
  }

  private optionalText(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private ownershipPercentageValue(value: unknown) {
    const text = this.optionalText(value);
    if (!text) return null;

    const normalized = text.replace(/\s*%\s*$/, '').replace(',', '.').trim();
    if (!/^\d+(?:\.\d+)?$/.test(normalized)) {
      throw new BadRequestException('Ownership percentage must be a number between 0 and 100.');
    }

    const percentage = Number(normalized);
    if (percentage < 0 || percentage > 100) {
      throw new BadRequestException('Ownership percentage must be a number between 0 and 100.');
    }

    return new Prisma.Decimal(normalized);
  }

  private enquirySectionA(
    enquiry: Awaited<ReturnType<EnquiriesService['findOne']>>,
    details: Record<string, unknown>
  ) {
    const preliminary = this.objectValue(details.preliminaryKyc);
    // Company details of an existing legal entity (Details step), read from its CR.
    const profile = this.objectValue(details.companyProfile);
    const company = (key: string) => this.optionalText(profile[key]) || '';
    return {
      ...Object.fromEntries(['commercialRegistrationNo', 'dateOfIncorporation', 'crExpiryDate', 'placeOfIncorporation', 'shareCapital', 'taxIdentificationNo', 'taxExpiryDate', 'computerCardNo', 'computerCardExpiryDate', 'commercialLicenseNo', 'commercialLicenseExpiryDate', 'poBox', 'website', 'financialYearEnd', 'approvedAuditor'].map((key) => [key, company(key)]).filter(([, value]) => value)),
      legalName: this.optionalText(preliminary.companyName) || enquiry.companyName || enquiry.proposedCompanyName || enquiry.client?.name || '',
      // Prefer the country captured on the enquiry; older enquiries fall back to the previous behaviour.
      countryOfIncorporation: this.optionalText(preliminary.countryOfIncorporation) || company('countryOfIncorporation') || this.optionalText(details.countryOfIncorporation) || this.optionalText(preliminary.jurisdiction) || enquiry.headOfficeCountry || enquiry.branchCountry || '',
      legalForm: this.optionalText(preliminary.proposedLegalForm) || company('legalForm'),
      registeredOfficeAddress: this.optionalText(preliminary.registeredOfficeAddress) || this.optionalText(details.proposedRegisteredOfficeAddress) || company('registeredOfficeAddress'),
      telephone: company('telephone') || enquiry.keyContactPhone || '',
      email: company('email') || enquiry.keyContactEmail || '',
      businessNature: this.optionalText(preliminary.businessActivity) || this.optionalText(details.proposedBusinessActivity) || company('businessNature'),
      licenseActivities: this.optionalText(preliminary.businessActivity) || this.optionalText(details.proposedBusinessActivity) || company('licenseActivities'),
      relatedIndustry: this.optionalText(details.relatedIndustry) || company('relatedIndustry'),
      prospectiveService: enquiry.requestedServices || [],
      formVariant: enquiry.enquiryType === EnquiryType.PROPOSED_COMPANY ? 'PRELIMINARY_PROPOSED_COMPANY' : 'STANDARD'
    };
  }

  private enquiryCreateDatabaseException(error: Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2021' || error.code === 'P2022') {
      return new ServiceUnavailableException(
        'Unable to create the enquiry because the enquiry database schema is not up to date. Please contact the system administrator.'
      );
    }

    if (error.code === 'P2002') {
      return new ConflictException(
        'An enquiry with the generated reference already exists. Please submit the enquiry again.'
      );
    }

    if (error.code === 'P2003' || error.code === 'P2025') {
      return new BadRequestException(
        'A linked tenant, client, or user record is no longer available. Refresh the page and try again.'
      );
    }

    return new BadRequestException(
      `The database rejected the enquiry request (reference ${error.code}). Please contact the system administrator.`
    );
  }

  private enquirySectionE(enquiry: Awaited<ReturnType<EnquiriesService['findOne']>>, details: Record<string, unknown>) {
    return {
      fullName: enquiry.keyContactName || '',
      position: enquiry.keyContactPosition || '',
      nationality: this.optionalText(details.keyContactNationality) || '',
      identityNumber: this.optionalText(details.keyContactIdentityNumber) || '',
      // The enquiry already captures these separately; keep them for the KYC and the client's expiry alerts.
      qidNumber: this.optionalText(details.keyContactQidNumber) || '',
      qidExpiry: this.optionalText(details.keyContactQidExpiryDate) || '',
      passportNumber: this.optionalText(details.keyContactPassportNumber) || '',
      passportExpiry: this.optionalText(details.keyContactPassportExpiryDate) || '',
      additionalPassportNumber: this.optionalText(details.keyContactAdditionalPassportNumber) || '',
      additionalPassportExpiry: this.optionalText(details.keyContactAdditionalPassportExpiry) || '',
      additionalPassportNationality: this.optionalText(details.keyContactAdditionalPassportNationality) || '',
      mobileNumber: enquiry.keyContactPhone || '',
      email: enquiry.keyContactEmail || ''
    };
  }

  private requiredDocumentRows(
    legalDocuments: Array<{ documentType: string; fileName: string; storagePath: string | null; mimeType: string | null; size: number | null }>
  ) {
    const matched = new Set<number>();
    const rows = REQUIRED_DOCUMENT_TYPES.map((documentType) => {
      const matchIndex = legalDocuments.findIndex((document, index) => !matched.has(index) && this.isSameDocumentType(document.documentType, documentType));
      const match = matchIndex >= 0 ? legalDocuments[matchIndex] : null;
      if (matchIndex >= 0) matched.add(matchIndex);
      return {
        documentType,
        isRequired: true,
        isProvided: Boolean(match),
        fileName: match?.fileName || '',
        storagePath: match?.storagePath || '',
        mimeType: match?.mimeType || '',
        size: match?.size || null
      };
    });

    return rows;
  }

  private isSameDocumentType(source: string, required: string) {
    const normalizeLabel = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const sourceText = normalizeLabel(source);
    const requiredText = normalizeLabel(required);
    return sourceText.includes(requiredText) || requiredText.includes(sourceText);
  }

  private resolveEnquiryAttachmentPath(storagePath: string) {
    const uploadRoot = this.enquiryAttachmentUploadRoot();
    const normalizedRoot = normalize(uploadRoot);
    const normalizedStoragePath = normalize(storagePath);
    const legacyUploadPrefix = normalize(join(process.cwd(), 'uploads'));
    const candidates = [
      isAbsolute(normalizedStoragePath) ? normalizedStoragePath : join(uploadRoot, normalizedStoragePath),
      join(process.cwd(), normalizedStoragePath)
    ];

    if (normalizedStoragePath.startsWith(legacyUploadPrefix)) {
      candidates.push(join(uploadRoot, relative(legacyUploadPrefix, normalizedStoragePath)));
    }

    return candidates
      .map((candidate) => normalize(candidate))
      .find((candidate) => isPathInsideRoot(candidate, normalizedRoot) && existsSync(candidate)) || null;
  }

  private copyEnquiryAttachmentToLegalDocuments(
    tenantId: string,
    kycCaseId: string,
    attachment: { id: string; fileName: string; storagePath: string | null }
  ) {
    if (!attachment.storagePath) return null;
    const source = this.resolveEnquiryAttachmentPath(attachment.storagePath);
    if (!source) return null;

    const uploadRoot = this.legalDocumentUploadRoot();
    const caseDirectory = join(uploadRoot, tenantId, kycCaseId);
    mkdirSync(caseDirectory, { recursive: true });

    const storedFileName = `${Date.now()}-${attachment.id}-${this.safeFileName(attachment.fileName)}`;
    writeFileSync(join(caseDirectory, storedFileName), readFileSync(source));
    return join(tenantId, kycCaseId, storedFileName);
  }

  private safeFileName(fileName: string) {
    const name = basename(fileName || 'document')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return name || 'document';
  }

  private uniqueArchiveFileName(fileName: string, usedNames: Set<string>) {
    const baseName = this.safeFileName(fileName);
    if (!usedNames.has(baseName)) {
      usedNames.add(baseName);
      return baseName;
    }

    const dotIndex = baseName.lastIndexOf('.');
    const name = dotIndex > 0 ? baseName.slice(0, dotIndex) : baseName;
    const extension = dotIndex > 0 ? baseName.slice(dotIndex) : '';
    let counter = 2;
    let candidate = `${name} (${counter})${extension}`;

    while (usedNames.has(candidate)) {
      counter += 1;
      candidate = `${name} (${counter})${extension}`;
    }

    usedNames.add(candidate);
    return candidate;
  }

  private removeEnquiryAttachmentDirectory(tenantId: string, enquiryId: string) {
    const uploadRoot = this.enquiryAttachmentUploadRoot();
    const normalizedRoot = normalize(uploadRoot);
    const enquiryDirectory = normalize(join(uploadRoot, tenantId, enquiryId));

    if (!isPathInsideRoot(enquiryDirectory, normalizedRoot)) return;

    rmSync(enquiryDirectory, { recursive: true, force: true });
  }
}

// "Nuclei W.L.L." and " nuclei wll " are the same company for the duplicate check.
function enquiryNameKey(value?: string | null) {
  return (value || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}
