import { useEffect, useState } from 'react';
import { Building2, ChevronDown, ChevronRight, CheckCircle2, CircleDashed, Plus, Trash2, UserRound } from 'lucide-react';
import { DocumentCard } from './AttachmentsPanel';
import { FillNote } from './DocumentFillBar';
import { SearchableMultiSelect, SearchableSelect } from './SearchableSelect';
import { TypedDateInput } from './TypedDateInput';
import type { FillOutcome } from '../utils/document-fill';
import type { PartyField } from '../utils/document-people';
import { CONTACT_PERSON, SHAREHOLDER, UBO } from '../utils/attachment-people';

export type PartyCard = {
  id: string;
  partyType: 'INDIVIDUAL' | 'ENTITY';
  row: Partial<Record<PartyField, string>>;
  positions: string[];
  files: Array<{ name: string; kind: string }>;
};

export type PartiesProps = {
  parties: PartyCard[];
  positionOptions: string[];
  countryOptions: string[];
  legalForms: string[];
  // Document types offered for an entity (its CR copies and company documents), and which of them are CR copies.
  entityDocumentTypes: string[];
  entityDocumentLabels: Record<string, string>;
  entityCrTypes: string[];
  // "personId:KIND" of the copy being read.
  readingId: string;
  note?: FillOutcome;
  onNote: (outcome: FillOutcome | undefined) => void;
  onAdd: (partyType: 'INDIVIDUAL' | 'ENTITY') => void;
  onRemove: (id: string) => void;
  onField: (id: string, key: PartyField, value: string) => void;
  onAddIdentityFiles: (id: string, kind: 'QID' | 'PASSPORT' | 'ADDITIONAL_PASSPORT', files: File[]) => void;
  onAddEntityFiles: (id: string, documentType: string, files: File[]) => void;
  onRemoveFile: (id: string, fileName: string) => void;
  onViewFile?: (name: string) => void;
  onPositions: (id: string, positions: string[]) => void;
  contactNote?: string;
};

const TITLES = ['Mr', 'Ms', 'Shiekh', 'Shiekha'];
const AUTHORISED_SIGNATORY = 'Authorized Signatory';
const ENTITY_POSITIONS = [SHAREHOLDER, UBO];
// The two individual attachments that are only kept with the enquiry (not read).
export const NATIONAL_ADDRESS_DOCUMENT = 'National address certificate';
export const POWER_OF_ATTORNEY_DOCUMENT = 'Power of attorney';
const LAYOUT = 'grid items-start gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]';
const input = 'min-h-8 w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-sm font-normal text-slate-900 focus:border-red-500 focus:outline-none focus:ring-1 focus:ring-red-500';

// The details side: an amber header with how many fields are filled, then the fields in two columns.
function ProfileShell({ title, filled, total, hint, children }: { title: string; filled: number; total: number; hint: string; children: React.ReactNode }) {
  const percent = total ? Math.round((filled / total) * 100) : 0;
  return (
    <aside aria-label={title} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="bg-amber-400 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
          <span className="text-xs font-medium text-slate-900">{filled} of {total} filled</span>
        </div>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-amber-200"><div className="h-full rounded-full bg-slate-900 transition-all" style={{ width: `${percent}%` }} /></div>
      </div>
      <p className="border-b border-slate-200 px-3 py-2 text-[11px] text-slate-500">{hint}</p>
      <ul className="grid gap-x-3 gap-y-2 p-3 sm:grid-cols-2">{children}</ul>
    </aside>
  );
}

// One field of the details side. `filled` is left out for choices that always have a value (Yes / No).
function Item({ label, filled, source, wide = false, children }: { label: string; filled?: boolean; source?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <li className={`min-w-0 ${wide ? 'sm:col-span-2' : ''}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-slate-700">
          {filled === undefined ? null : filled ? <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <CircleDashed aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
          <span className="truncate">{label}</span>
          {source ? <span className="shrink-0 font-normal text-slate-400">· {source}</span> : null}
        </span>
        {filled === false ? <span className="shrink-0 text-[10px] font-medium text-amber-600">Missing</span> : null}
      </div>
      <div className="mt-1">{children}</div>
    </li>
  );
}

function YesNo({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex overflow-hidden rounded-md border border-slate-300">
      {[true, false].map((option) => (
        <button
          key={String(option)}
          type="button"
          role="radio"
          aria-checked={value === option}
          onClick={() => onChange(option)}
          className={`min-h-8 px-4 text-sm font-medium ${value === option ? (option ? 'bg-red-600 text-white' : 'bg-slate-200 text-slate-800') : 'bg-white text-slate-500 hover:bg-slate-50'}`}
        >
          {option ? 'Yes' : 'No'}
        </button>
      ))}
    </div>
  );
}

const yes = (value: string | undefined) => value === 'Yes';
const has = (value: string | undefined) => Boolean((value || '').trim());

// A titled group of upload cards on the attachments side.
function DocGroup({ title, badge, children }: { title: string; badge?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="rounded-lg border border-slate-200 bg-slate-50/50 p-2">
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">{title}</h4>
        {badge ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">{badge}</span> : null}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export function PartiesPanel(props: PartiesProps) {
  const { parties, note, onNote, onAdd, contactNote } = props;
  const [tab, setTab] = useState<'INDIVIDUAL' | 'ENTITY'>('INDIVIDUAL');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const individuals = parties.filter((party) => party.partyType === 'INDIVIDUAL');
  const entities = parties.filter((party) => party.partyType === 'ENTITY');
  const shown = tab === 'INDIVIDUAL' ? individuals : entities;
  const missingPositions = parties.filter((party) => !party.positions.length).length;
  const toggle = (id: string) => setCollapsed((current) => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; });

  return (
    <section aria-labelledby="attachment-parties" className="rounded-lg border border-slate-200 bg-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <h3 id="attachment-parties" className="text-sm font-semibold text-slate-900">Shareholders, UBOs, directors and contacts</h3>
          <p className="mt-0.5 text-xs leading-5 text-slate-500">A shareholder or UBO can be an individual or an entity. Add each one under the matching tab, upload their documents and complete the profile.</p>
        </div>
        <button type="button" onClick={() => onAdd(tab)} className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-700">
          <Plus aria-hidden="true" className="h-4 w-4" />{tab === 'INDIVIDUAL' ? 'Add individual' : 'Add entity'}
        </button>
      </header>

      <div role="tablist" aria-label="Party type" className="flex gap-1 border-b border-slate-200 px-4">
        {([['INDIVIDUAL', 'Individual', individuals.length, UserRound], ['ENTITY', 'Entity', entities.length, Building2]] as const).map(([id, label, count, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-semibold transition-colors ${tab === id ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
          >
            <Icon aria-hidden="true" className="h-4 w-4" />{label}
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${tab === id ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-slate-600'}`}>{count}</span>
          </button>
        ))}
      </div>

      {shown.length ? (
        <ul className="space-y-3 p-4">
          {shown.map((party, index) => {
            const open = !collapsed.has(party.id);
            const name = party.row.fullName?.trim() || (party.partyType === 'INDIVIDUAL' ? `Individual ${index + 1}` : `Entity ${index + 1}`);
            return (
              <li key={party.id} className="rounded-lg border border-slate-200 bg-slate-50/40">
                <div className="flex items-center gap-2 px-3 py-2">
                  <button type="button" onClick={() => toggle(party.id)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                    {open ? <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-500" /> : <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-500" />}
                    <span className="truncate text-sm font-semibold text-slate-900">{name}</span>
                    {party.positions.length ? <span className="hidden truncate text-xs text-slate-500 sm:inline">{party.positions.join(', ')}</span> : <span className="text-xs font-medium text-amber-700">No position yet</span>}
                  </button>
                  <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">{party.files.length} {party.files.length === 1 ? 'file' : 'files'}</span>
                  <button type="button" onClick={() => props.onRemove(party.id)} aria-label={`Remove ${name}`} title="Remove" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-red-200 text-red-600 hover:bg-red-50"><Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button>
                </div>
                {open ? (party.partyType === 'INDIVIDUAL' ? <IndividualBody party={party} {...props} /> : <EntityBody party={party} {...props} />) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <button type="button" onClick={() => onAdd(tab)} className="m-4 flex w-[calc(100%-2rem)] flex-col items-center gap-1 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-4 py-6 text-center hover:bg-slate-50">
          {tab === 'INDIVIDUAL' ? <UserRound aria-hidden="true" className="h-6 w-6 text-slate-400" /> : <Building2 aria-hidden="true" className="h-6 w-6 text-slate-400" />}
          <span className="text-sm font-semibold text-slate-800">{tab === 'INDIVIDUAL' ? 'Add the first individual' : 'Add the first entity'}</span>
          <span className="text-xs text-slate-500">{tab === 'INDIVIDUAL' ? 'Shareholders, UBOs, directors, managers and the contact person' : 'A corporate shareholder or UBO, with its CR and company documents'}</span>
        </button>
      )}

      <div className="space-y-1 px-4 pb-3">
        {note ? <FillNote outcome={note} onChange={(outcome) => onNote(outcome)} /> : null}
        {missingPositions ? <p role="status" className="text-xs font-medium text-amber-700">{missingPositions === 1 ? 'One party has' : `${missingPositions} parties have`} no position yet. Choose a position so they appear in the KYC.</p> : null}
        {contactNote ? <p role="status" className="text-xs font-medium text-amber-700">{contactNote}</p> : null}
      </div>
    </section>
  );
}

type BodyProps = PartiesProps & { party: PartyCard };

function IndividualBody({ party, positionOptions, countryOptions, readingId, onField, onAddIdentityFiles, onAddEntityFiles, onRemoveFile, onPositions, onViewFile }: BodyProps) {
  const row = party.row;
  const set = (key: PartyField) => (value: string) => onField(party.id, key, value);
  const text = (key: PartyField, placeholder = '') => <input value={row[key] || ''} placeholder={placeholder} onChange={(event) => set(key)(event.target.value)} className={input} />;
  const date = (key: PartyField) => <TypedDateInput value={row[key] || ''} onChange={set(key)} className={input} />;
  const hasPosition = (position: string) => party.positions.includes(position);
  const setPosition = (position: string, on: boolean) => onPositions(party.id, on ? [...new Set([...party.positions, position])] : party.positions.filter((item) => item !== position));
  // Which identity documents this individual is added with: QID, passport or both. Starts from what is already there.
  const [ids, setIds] = useState<Array<'QID' | 'PASSPORT'>>(() => {
    const present = (['QID', 'PASSPORT'] as const).filter((kind) => party.files.some((file) => file.kind === kind) || has(kind === 'QID' ? row.qidNumber : row.passportNumber));
    return present.length ? [...present] : ['QID'];
  });
  useEffect(() => {
    const extracted = (['QID', 'PASSPORT'] as const).filter(kind => has(kind === 'QID' ? row.qidNumber : row.passportNumber));
    setIds(current => extracted.every(kind => current.includes(kind)) ? current : [...new Set([...current, ...extracted])]);
  }, [row.qidNumber, row.passportNumber]);
  const toggleId = (kind: 'QID' | 'PASSPORT') => setIds((current) => current.includes(kind) ? (current.length > 1 ? current.filter((item) => item !== kind) : current) : [...current, kind]);
  const withQid = ids.includes('QID');
  const withPassport = ids.includes('PASSPORT');
  const withAdditionalPassport = yes(row.dualCitizenship) || has(row.additionalPassportNumber) || party.files.some(file => file.kind === 'ADDITIONAL_PASSPORT');
  const tracked: PartyField[] = [
    'title', 'fullName', 'nationality', ...(withQid ? ['qidNumber', 'qidExpiry'] as PartyField[] : []), 'dateOfBirth', ...(withPassport ? ['passportNumber', 'passportExpiry'] as PartyField[] : []),
    'nationalAddressExpiry', 'telephone', 'email', 'address', ...(withAdditionalPassport ? ['additionalPassportNumber', 'additionalPassportExpiry'] as PartyField[] : [])
  ];
  const filled = tracked.filter((key) => has(row[key])).length + (party.positions.length ? 1 : 0);
  const filesOf = (kind: string) => party.files.filter((file) => file.kind === kind);
  // QID and passport are read into the profile; the national address certificate and power of attorney are only kept.
  const card = (kind: string, title: string, onSelect: (files: File[]) => void) => {
    const copies = filesOf(kind);
    return (
      <DocumentCard
        key={kind}
        title={title}
        dense
        names={copies.map((file) => file.name)}
        onView={onViewFile}
        reading={readingId === `${party.id}:${kind}`}
        onSelect={onSelect}
        onRemoveName={(index) => onRemoveFile(party.id, copies[index].name)}
      />
    );
  };

  return (
    <div className={`${LAYOUT} border-t border-slate-100 p-3`}>
      <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">Identity document</span>
        <div role="group" aria-label="Identity documents to upload" className="inline-flex overflow-hidden rounded-md border border-slate-300">
          {(['QID', 'PASSPORT'] as const).map((kind) => (
            <button key={kind} type="button" aria-pressed={ids.includes(kind)} onClick={() => toggleId(kind)} className={`min-h-8 px-3 text-xs font-semibold ${ids.includes(kind) ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
              {kind === 'QID' ? 'QID' : 'Passport'}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-slate-400">Choose one, or both.</span>
      </div>
      <DocGroup title="Individual documents" badge={`${[...ids, ...(withAdditionalPassport ? ['ADDITIONAL_PASSPORT'] : []), NATIONAL_ADDRESS_DOCUMENT, POWER_OF_ATTORNEY_DOCUMENT].filter((kind) => filesOf(kind).length).length} of ${ids.length + 2 + (withAdditionalPassport ? 1 : 0)} uploaded`}>
        {withQid ? card('QID', 'QID', (files) => onAddIdentityFiles(party.id, 'QID', files)) : null}
        {withPassport ? card('PASSPORT', 'Primary passport', (files) => onAddIdentityFiles(party.id, 'PASSPORT', files)) : null}
        {withAdditionalPassport ? card('ADDITIONAL_PASSPORT', 'Second passport', (files) => onAddIdentityFiles(party.id, 'ADDITIONAL_PASSPORT', files)) : null}
        {card(NATIONAL_ADDRESS_DOCUMENT, 'National Address certificate', (files) => onAddEntityFiles(party.id, NATIONAL_ADDRESS_DOCUMENT, files))}
        {card(POWER_OF_ATTORNEY_DOCUMENT, 'Power of attorney', (files) => onAddEntityFiles(party.id, POWER_OF_ATTORNEY_DOCUMENT, files))}
      </DocGroup>
      </div>

      <ProfileShell title="Individual profile" filled={filled} total={tracked.length + 1} hint="Name, nationality, dates and the ID number are read from the uploaded QID or passport. Check them and complete the rest.">
        <Item label="Title" filled={has(row.title)} source="Manual entry">
          <select value={row.title || ''} onChange={(event) => set('title')(event.target.value)} className={input}>
            <option value="">Select</option>
            {TITLES.map((title) => <option key={title} value={title}>{title}</option>)}
          </select>
        </Item>
        <Item label="Full Name" filled={has(row.fullName)} source={withQid ? (withPassport ? 'QID, match passport' : 'QID') : 'Passport'}>{text('fullName', 'As on the document')}</Item>
        <Item label="Nationality" filled={has(row.nationality)} source={withQid ? 'QID' : 'Passport'}><SearchableSelect label="" value={row.nationality || ''} options={countryOptions} onChange={set('nationality')} /></Item>
        {withQid ? <Item label="QID Number" filled={has(row.qidNumber)} source="QID">{text('qidNumber')}</Item> : null}
        {withQid ? <Item label="QID Expiry Date" filled={has(row.qidExpiry)} source="QID">{date('qidExpiry')}</Item> : null}
        <Item label="Date of Birth" filled={has(row.dateOfBirth)} source={withQid ? 'QID' : 'Passport'}>{date('dateOfBirth')}</Item>
        {withPassport ? <Item label="Passport Number" filled={has(row.passportNumber)} source="Passport">{text('passportNumber')}</Item> : null}
        {withPassport ? <Item label="Passport Expiry Date" filled={has(row.passportExpiry)} source="Passport">{date('passportExpiry')}</Item> : null}
        <Item label="Dual Citizenship"><YesNo label="Dual citizenship" value={yes(row.dualCitizenship)} onChange={(value) => set('dualCitizenship')(value ? 'Yes' : 'No')} /></Item>
        {withAdditionalPassport ? <>
          <Item label="Second Passport Number" filled={has(row.additionalPassportNumber)}>{text('additionalPassportNumber')}</Item>
          <Item label="Second Passport Expiry Date" filled={has(row.additionalPassportExpiry)}>{date('additionalPassportExpiry')}</Item>
          <Item label="Second Passport Nationality" filled={has(row.additionalPassportNationality)}><SearchableSelect label="" value={row.additionalPassportNationality || ''} options={countryOptions} onChange={set('additionalPassportNationality')} /></Item>
        </> : null}
        <Item label="PEP"><YesNo label="Politically exposed person" value={yes(row.pep)} onChange={(value) => set('pep')(value ? 'Yes' : 'No')} /></Item>
        <Item label="Designation" filled={party.positions.length > 0} source="Manual entry" wide>
          <SearchableMultiSelect label="" value={party.positions} options={positionOptions} onChange={(value) => onPositions(party.id, value)} placeholder="Select designations" />
        </Item>
        <Item label="Key Communication Person"><YesNo label="Key communication person" value={hasPosition(CONTACT_PERSON)} onChange={(value) => setPosition(CONTACT_PERSON, value)} /></Item>
        <Item label="Authorised Signatory"><YesNo label="Authorised signatory" value={hasPosition(AUTHORISED_SIGNATORY)} onChange={(value) => setPosition(AUTHORISED_SIGNATORY, value)} /></Item>
        {hasPosition(SHAREHOLDER) ? <Item label="Shareholder Percentage" filled={has(row.ownershipPercentage)}>{text('ownershipPercentage', '0 - 100')}</Item> : null}
        {hasPosition(UBO) ? <Item label="UBO Percentage" filled={has(row.uboPercentage)}>{text('uboPercentage', '0 - 100')}</Item> : null}
        <Item label="Entity (represented entity)">{text('representedEntity')}</Item>
        <Item label="National Address Certificate Expiry" filled={has(row.nationalAddressExpiry)} source="Manual entry">{date('nationalAddressExpiry')}</Item>
        <Item label="Telephone" filled={has(row.telephone)}>{text('telephone')}</Item>
        <Item label="Email" filled={has(row.email)}>{text('email')}</Item>
        <Item label="Address" filled={has(row.address)} wide>
          <textarea rows={2} value={row.address || ''} onChange={(event) => set('address')(event.target.value)} className={input} />
        </Item>
      </ProfileShell>
    </div>
  );
}

type EntityKind = 'text' | 'date' | 'country' | 'legalForm' | 'textarea';
// The same fields, in the same order, as the entity profile of the Company tab.
const ENTITY_FIELDS: Array<[PartyField, string, EntityKind]> = [
  ['fullName', 'Legal Name of Entity', 'text'],
  ['crNumber', 'Commercial Registration No', 'text'],
  ['incorporationDate', 'Date of Incorporation', 'date'],
  ['crExpiry', 'Commercial Registration Expiry Date', 'date'],
  ['country', 'Country of Incorporation', 'country'],
  ['place', 'Place of Incorporation', 'text'],
  ['legalForm', 'Legal Form', 'legalForm'],
  ['address', 'Registered Office Address', 'textarea'],
  ['shareCapital', 'Share Capital', 'text'],
  ['taxNo', 'Tax Card No (TIN)', 'text'],
  ['taxExpiryDate', 'Tax Card Expiry Date', 'date'],
  ['computerCardNo', 'Computer Card Number', 'text'],
  ['computerCardExpiryDate', 'Computer Card Expiry Date', 'date'],
  ['commercialLicenseNo', 'Commercial License Number', 'text'],
  ['commercialLicenseExpiryDate', 'Commercial License Expiry Date', 'date'],
  ['poBox', 'PO Box Number', 'text'],
  ['telephone', 'Telephone', 'text'],
  ['email', 'Email', 'text'],
  ['website', 'Website', 'text'],
  ['nature', 'Main Purpose / Nature of Business', 'textarea'],
  ['industry', 'Related Industry', 'text'],
  ['activities', 'License Activities', 'textarea'],
  ['financialYearEnd', 'Financial Year End', 'date'],
  ['auditor', 'Approved Auditor Name', 'text']
];

function EntityBody({ party, positionOptions, countryOptions, legalForms, entityDocumentTypes, entityDocumentLabels, entityCrTypes, readingId, onField, onAddEntityFiles, onRemoveFile, onPositions, onViewFile }: BodyProps) {
  const row = party.row;
  const options = positionOptions.filter((position) => ENTITY_POSITIONS.includes(position));
  const hasPosition = (position: string) => party.positions.includes(position);
  const filled = ENTITY_FIELDS.filter(([key]) => has(row[key])).length;
  const listId = `entity-legal-forms-${party.id}`;
  const card = (documentType: string) => {
    const copies = party.files.filter((file) => file.kind === documentType);
    return (
      <DocumentCard
        key={documentType}
        title={entityDocumentLabels[documentType] || documentType}
        dense
        names={copies.map((file) => file.name)}
        onView={onViewFile}
        reading={readingId === `${party.id}:${documentType}`}
        onSelect={(files) => onAddEntityFiles(party.id, documentType, files)}
        onRemoveName={(index) => onRemoveFile(party.id, copies[index].name)}
      />
    );
  };
  const crTypes = entityDocumentTypes.filter((type) => entityCrTypes.includes(type));
  const otherTypes = [...entityDocumentTypes.filter((type) => !entityCrTypes.includes(type)), 'Additional entity documents'];
  const crCopies = crTypes.filter((type) => party.files.some((file) => file.kind === type)).length;

  return (
    <div className={`${LAYOUT} border-t border-slate-100 p-3`}>
      <div className="space-y-3">
        <DocGroup title="Commercial Registration" badge={`${crCopies} of ${crTypes.length} copies`}>{crTypes.map(card)}</DocGroup>
        <DocGroup title={`Documents of ${row.fullName || 'this entity'}`}>{otherTypes.map(card)}</DocGroup>
      </div>

      <ProfileShell title="Entity profile" filled={filled} total={ENTITY_FIELDS.length} hint="Fills in as documents are uploaded. Check each value and complete what is missing.">
        <datalist id={listId}>{legalForms.map((option) => <option key={option} value={option} />)}</datalist>
        {ENTITY_FIELDS.map(([key, label, kind]) => (
          <Item key={key} label={label} filled={has(row[key])} wide={kind === 'textarea'}>
            {kind === 'date' ? <TypedDateInput value={row[key] || ''} onChange={(value) => onField(party.id, key, value)} className={input} />
              : kind === 'country' ? <SearchableSelect label="" value={row[key] || ''} options={countryOptions} onChange={(value) => onField(party.id, key, value)} />
              : kind === 'textarea' ? <textarea rows={2} value={row[key] || ''} onChange={(event) => onField(party.id, key, event.target.value)} className={input} />
              : <input value={row[key] || ''} list={kind === 'legalForm' ? listId : undefined} onChange={(event) => onField(party.id, key, event.target.value)} className={input} />}
          </Item>
        ))}
        <Item label="Designation" filled={party.positions.length > 0} wide>
          <SearchableMultiSelect label="" value={party.positions} options={options} onChange={(value) => onPositions(party.id, value)} placeholder="Shareholder / UBO" />
        </Item>
        {hasPosition(SHAREHOLDER) ? <Item label="Shareholder Percentage" filled={has(row.ownershipPercentage)}><input value={row.ownershipPercentage || ''} placeholder="0 - 100" onChange={(event) => onField(party.id, 'ownershipPercentage', event.target.value)} className={input} /></Item> : null}
        {hasPosition(UBO) ? <Item label="UBO Percentage" filled={has(row.uboPercentage)}><input value={row.uboPercentage || ''} placeholder="0 - 100" onChange={(event) => onField(party.id, 'uboPercentage', event.target.value)} className={input} /></Item> : null}
      </ProfileShell>
    </div>
  );
}
