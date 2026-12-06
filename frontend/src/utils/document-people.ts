import { identityFill } from './document-fill';
import { personKeys } from './linked-people';
import type { EnquiryIdentityReading } from '../services/kyc-workflow.service';

// Individuals use the identity and personal fields; an entity (a corporate shareholder / UBO) uses fullName as its legal name
// plus the company profile fields. Address, telephone and email are shared by both.
const fields = [
  'fullName', 'dateOfBirth', 'nationality', 'qidNumber', 'qidExpiry', 'passportNumber', 'passportExpiry', 'ownershipPercentage',
  'title', 'dualCitizenship', 'address', 'nationalAddressExpiry', 'telephone', 'email', 'pep', 'representedEntity', 'uboPercentage',
  'crNumber', 'incorporationDate', 'crExpiry', 'country', 'place', 'legalForm', 'shareCapital', 'taxNo', 'poBox', 'website',
  'nature', 'industry', 'activities', 'financialYearEnd', 'auditor',
  'taxExpiryDate', 'computerCardNo', 'computerCardExpiryDate', 'commercialLicenseNo', 'commercialLicenseExpiryDate',
  'additionalPassportNumber', 'additionalPassportExpiry', 'additionalPassportNationality', 'additionalPassportFile'
] as const;
export type PartyField = typeof fields[number];
// positions: what the person is to the company (Shareholder, Director, Contact Person ...), chosen on the Attachments step.
// partyType: an individual or an entity (default individual).
// kinds: what each copy is: 'QID' / 'PASSPORT' for an individual, the document type for an entity.
export type DocumentPerson = { id: string; files: string[]; row: Partial<Record<PartyField, string>>; positions?: string[]; kinds?: Record<string, string>; partyType?: 'INDIVIDUAL' | 'ENTITY'; manualFields?: PartyField[]; readValues?: Partial<Record<PartyField, string>>; verifiedPassport?: string };

export function restoreDocumentPeople(value: unknown): DocumentPerson[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 100).flatMap(item => {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.row || typeof item.row !== 'object') return [];
    const row = Object.fromEntries(fields.flatMap(key => typeof item.row[key] === 'string' ? [[key, item.row[key].slice(0, 500)]] : []));
    const kinds = item.kinds && typeof item.kinds === 'object' ? Object.fromEntries(Object.entries(item.kinds).filter(([, value]) => typeof value === 'string' && Boolean(value)).map(([name, value]) => [name, String(value).slice(0, 80)]).slice(0, 40)) as Record<string, string> : undefined;
    const positions = Array.isArray(item.positions) ? item.positions.filter((value: unknown): value is string => typeof value === 'string' && Boolean(value.trim())).map((value: string) => value.slice(0, 80)).slice(0, 20) : [];
    const manualFields = Array.isArray(item.manualFields) ? fields.filter(key => item.manualFields.includes(key)) : [];
    const readValues = item.readValues && typeof item.readValues === 'object' ? Object.fromEntries(fields.flatMap(key => typeof item.readValues[key] === 'string' ? [[key, item.readValues[key].slice(0, 500)]] : [])) : undefined;
    return [{ id: item.id.slice(0, 100), files: Array.isArray(item.files) ? item.files.filter((file: unknown): file is string => typeof file === 'string').slice(0, 40) : [], row, ...(positions.length ? { positions } : {}), ...(kinds ? { kinds } : {}), ...(manualFields.length ? { manualFields } : {}), ...(readValues ? { readValues } : {}), ...(typeof item.verifiedPassport === 'string' ? { verifiedPassport: item.verifiedPassport.slice(0, 40) } : {}), ...(item.partyType === 'ENTITY' ? { partyType: 'ENTITY' as const } : {}) }];
  });
}

export function mergeDocumentPerson(people: DocumentPerson[], reading: EnquiryIdentityReading, file: string): DocumentPerson[] {
  if (!reading.found) return people;
  const row = { ...identityFill({}, reading, reading.identityType || 'PASSPORT').change, ...(reading.nationality ? { nationality: reading.nationality } : {}) };
  const keys = personKeys(row);
  const normalize = (value: string | undefined) => (value || '').replace(/[\s-]+/g, '').toUpperCase();
  const matches = people.filter(person => {
    const conflictingNumber = (['qidNumber', 'passportNumber'] as const).some(key => person.row[key] && row[key] && normalize(person.row[key]) !== normalize(row[key]));
    if (conflictingNumber) return false;
    if (personKeys(person.row).some(key => keys.includes(key))) return true;
    return Boolean(row.fullName && row.dateOfBirth && normalize(person.row.fullName) === normalize(row.fullName) && person.row.dateOfBirth === row.dateOfBirth);
  });
  // Name alone is not sufficient to combine identities.
  if (matches.length !== 1) {
    const id = crypto.randomUUID();
    return mergeDocumentPersonInto([...people, { id, files: [], row: {} }], id, reading, file);
  }
  const match = matches[0];
  return mergeDocumentPersonInto(people, match.id, reading, file);
}

// A file added to one person's card is read into that person (their own values are kept; empty fields are filled).
export function mergeDocumentPersonInto(people: DocumentPerson[], personId: string, reading: EnquiryIdentityReading, file: string, additionalPassport = false): DocumentPerson[] {
  return people.map(person => {
    if (person.id !== personId) return person;
    const values: Partial<Record<PartyField, string>> = reading.found ? { ...identityFill({}, reading, reading.identityType || 'PASSPORT').change, ...(reading.nationality ? { nationality: reading.nationality } : {}) } : {};
    const row = { ...person.row };
    const readValues = { ...person.readValues };
    const normalize = (value?: string) => (value || '').replace(/[\s-]+/g, '').toUpperCase();
    const incoming = normalize(values.passportNumber);
    const primary = normalize(row.passportNumber);
    const verified = reading.found && reading.identityType === 'PASSPORT' && reading.documentNumberCheck === 'OK';
    const prefixCorrection = verified && !person.verifiedPassport && /^\d{5,10}$/.test(primary) && /^[A-Z]{1,3}\d{5,10}$/.test(incoming) && incoming.endsWith(primary) && !person.manualFields?.includes('passportNumber');
    const second = incoming && (additionalPassport || (primary && incoming !== primary && !prefixCorrection));
    if (second) {
      values.additionalPassportNumber = values.passportNumber;
      values.additionalPassportExpiry = values.passportExpiry;
      values.additionalPassportNationality = reading.found ? reading.nationality : '';
      values.additionalPassportFile = file;
      values.dualCitizenship = 'Yes';
      delete values.passportNumber;
      delete values.passportExpiry;
      delete values.nationality;
      delete values.fullName;
      delete values.dateOfBirth;
      delete values.qidNumber;
      delete values.qidExpiry;
    }
    for (const [key, value] of Object.entries(values) as Array<[PartyField, string]>) {
      if (!value || person.manualFields?.includes(key)) continue;
      // A second, different additional passport is never silently replaced.
      if (key.startsWith('additionalPassport') && row.additionalPassportNumber && normalize(row.additionalPassportNumber) !== normalize(values.additionalPassportNumber)) continue;
      const previousRead = readValues[key];
      const replaceRead = verified && previousRead && row[key] === previousRead && (!key.startsWith('passport') || !person.verifiedPassport);
      if (!row[key] || replaceRead || (prefixCorrection && (key === 'passportNumber' || key === 'passportExpiry'))) {
        row[key] = value;
        readValues[key] = value;
      }
    }
    return { ...person, files: [...new Set([...person.files, file])], row, readValues, ...(verified && !second && normalize(row.passportNumber) === incoming ? { verifiedPassport: row.passportNumber } : {}) };
  });
}

// A card for a file whose details could not be read: the name is typed in.
export function blankDocumentPerson(file?: string): DocumentPerson {
  return { id: crypto.randomUUID(), files: file ? [file] : [], row: {}, positions: [] };
}
