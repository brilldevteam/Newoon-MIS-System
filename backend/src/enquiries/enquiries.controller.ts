import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, UploadedFile, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '@nestjs/passport';
import { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { safeResponseFileName, standardDocumentKinds, uploadInterceptorOptions } from '../common/security/upload-security';
import { TableQueryDto } from '../common/table-query';
import { RequestUser } from '../common/types/request-user.type';
import { CreateEnquiryDto } from './dto/create-enquiry.dto';
import { AddEnquiryCommentDto, UpdateEnquiryDto, UpdateEnquiryStatusDto } from './dto/update-enquiry.dto';
import { EnquiriesService } from './enquiries.service';

@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller('enquiries')
export class EnquiriesController {
  constructor(private readonly enquiriesService: EnquiriesService) {}

  @Roles('OPERATING_TEAM', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateEnquiryDto) {
    return this.enquiriesService.create(user, dto);
  }

  @Roles('OPERATING_TEAM', 'AML_TEAM', 'AML_SUPERVISOR', 'DMLRO', 'MLRO', 'SEF', 'CEO', 'ACCOUNTING_TEAM', 'HR_TEAM', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Get()
  findAll(@CurrentUser() user: RequestUser) {
    return this.enquiriesService.findAll(user);
  }

  // Declared before ':id' so "table" is not read as an enquiry id.
  @Roles('OPERATING_TEAM', 'AML_TEAM', 'AML_SUPERVISOR', 'DMLRO', 'MLRO', 'SEF', 'CEO', 'ACCOUNTING_TEAM', 'HR_TEAM', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Get('table')
  table(@CurrentUser() user: RequestUser, @Query() query: TableQueryDto) {
    return this.enquiriesService.table(user, query);
  }

  // Declared before ':id' so "duplicate-check" is not read as an enquiry id.
  @Roles('OPERATING_TEAM', 'AML_SUPERVISOR', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Get('duplicate-check')
  duplicateCheck(
    @CurrentUser() user: RequestUser,
    @Query('enquiryType') enquiryType?: string,
    @Query('name') name?: string,
    @Query('clientId') clientId?: string,
    @Query('excludeId') excludeId?: string
  ) {
    return this.enquiriesService.findOpenDuplicate(user, { enquiryType, name, clientId, excludeId });
  }

  // Reads the number, expiry date, name and date of birth from a passport or QID copy to pre-fill a person on the
  // enquiry form. Read on this server (MRZ); nothing is stored. Declared before ':id' routes.
  @Roles('OPERATING_TEAM', 'AML_SUPERVISOR', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Post('identity-documents/read')
  @UseInterceptors(FilesInterceptor('files', 1, uploadInterceptorOptions(standardDocumentKinds)))
  readIdentityDocument(@Body('identityType') identityType: string | undefined, @UploadedFiles() files: Array<{ originalname: string; mimetype: string; size: number; buffer: Buffer }>) {
    return this.enquiriesService.readIdentityDocument(identityType, files || []);
  }

  // Reads a Commercial Registration copy to pre-fill the company (or a corporate shareholder) on the enquiry form.
  // Uses the company's AI service when it is set up, otherwise this server. Nothing is stored.
  @Roles('OPERATING_TEAM', 'AML_SUPERVISOR', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Post('company-documents/read')
  @UseInterceptors(FilesInterceptor('files', 1, uploadInterceptorOptions(standardDocumentKinds)))
  readCompanyDocument(@CurrentUser() user: RequestUser, @UploadedFiles() files: Array<{ originalname: string; mimetype: string; size: number; buffer: Buffer }>, @Body('documentType') documentType?: string) {
    return this.enquiriesService.readCompanyDocument(user, files || [], documentType);
  }

  @Roles('AML_SUPERVISOR', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Post(':id/convert-to-kyc')
  convertToKyc(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.enquiriesService.convertToKyc(user, id);
  }

  @Roles('OPERATING_TEAM', 'AML_TEAM', 'AML_SUPERVISOR', 'DMLRO', 'MLRO', 'SEF', 'CEO', 'ACCOUNTING_TEAM', 'HR_TEAM', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Get(':id')
  findOne(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.enquiriesService.findOne(user, id);
  }

  @Roles('OPERATING_TEAM', 'AML_SUPERVISOR', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: UpdateEnquiryDto) {
    return this.enquiriesService.update(user, id, dto);
  }

  @Roles('OPERATING_TEAM', 'AML_SUPERVISOR', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Patch(':id/status')
  updateStatus(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: UpdateEnquiryStatusDto) {
    return this.enquiriesService.updateStatus(user, id, dto);
  }

  @Roles('OPERATING_TEAM', 'AML_TEAM', 'AML_SUPERVISOR', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Post(':id/comments')
  addComment(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: AddEnquiryCommentDto) {
    return this.enquiriesService.addComment(user, id, dto);
  }

  @Roles('OPERATING_TEAM', 'AML_SUPERVISOR', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Post(':id/attachments/upload')
  @UseInterceptors(FileInterceptor('file', uploadInterceptorOptions()))
  uploadAttachmentFile(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body('documentType') documentType: string,
    @UploadedFile() file: { originalname: string; mimetype?: string; size: number; buffer?: Buffer }
  ) {
    return this.enquiriesService.uploadAttachmentFile(user, id, documentType, file);
  }

  @Get(':id/preliminary-kyc')
  getPreliminaryKyc(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.enquiriesService.getPreliminaryKyc(user, id);
  }

  @Get(':id/preliminary-kyc/pdf')
  async downloadPreliminaryPdf(@CurrentUser() user: RequestUser, @Param('id') id: string, @Res() response: Response) {
    const pdf = await this.enquiriesService.downloadPreliminaryPdf(user, id);
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Disposition', `attachment; filename="${safeResponseFileName(`preliminary-kyc-${id}.pdf`)}"`);
    response.setHeader('Cache-Control', 'private, no-store');
    response.send(pdf);
  }

  @Roles('OPERATING_TEAM', 'AML_TEAM', 'AML_SUPERVISOR', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Patch(':id/preliminary-kyc')
  savePreliminaryKyc(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: Record<string, unknown>) {
    return this.enquiriesService.savePreliminaryKyc(user, id, dto);
  }

  @Roles('OPERATING_TEAM', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Post(':id/preliminary-kyc/complete')
  completePreliminaryKyc(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: Record<string, unknown>) {
    return this.enquiriesService.completePreliminaryKyc(user, id, dto);
  }

  @Roles('OPERATING_TEAM', 'AML_SUPERVISOR', 'COMPANY_ADMIN', 'SUPER_ADMIN')
  @Post(':id/attachments/upload-many')
  @UseInterceptors(FilesInterceptor('files', 20, uploadInterceptorOptions()))
  uploadAttachmentFiles(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body('documentType') documentType: string,
    @UploadedFiles() files: Array<{ originalname: string; mimetype?: string; size: number; buffer?: Buffer }>
  ) {
    return this.enquiriesService.uploadAttachmentFiles(user, id, documentType, files);
  }

  @Get(':id/attachments/:attachmentId/view')
  async viewAttachment(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @Res() response: Response
  ) {
    const document = await this.enquiriesService.getAttachmentFile(user, id, attachmentId);
    response.setHeader('Content-Type', document.mimeType || 'application/octet-stream');
    response.setHeader('Content-Disposition', `inline; filename*=UTF-8''${safeResponseFileName(document.fileName)}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(document.content);
  }

  @Get(':id/attachments/download-group')
  async downloadAttachmentGroup(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Query('documentType') documentType: string,
    @Res() response: Response
  ) {
    const archive = await this.enquiriesService.getAttachmentGroupZip(user, id, documentType);
    response.setHeader('Content-Type', 'application/zip');
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${safeResponseFileName(archive.fileName)}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(archive.content);
  }

  // The service limits Operations / Company Admin to draft or returned enquiries that never became a KYC case.
  @Roles('SUPER_ADMIN', 'COMPANY_ADMIN', 'OPERATING_TEAM')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.enquiriesService.remove(user, id);
  }
}
