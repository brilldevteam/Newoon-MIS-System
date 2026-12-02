import { CheckCircle2, CircleDashed, FileText } from 'lucide-react';
import { SearchableSelect } from './SearchableSelect';
import { TypedDateInput } from './TypedDateInput';

export type EntityProfileField = {
  key: string;
  label: string;
  kind: 'text' | 'date' | 'country' | 'textarea' | 'legalForm' | 'select';
  value: string;
  // A dropdown with an "Other" choice: the options, and the form key / value of the typed "other" text.
  options?: string[];
  otherKey?: string;
  otherValue?: string;
  // A required field is marked in the label.
  required?: boolean;
  // The document type the value was read from; empty when typed by hand or not read yet.
  source?: string;
};

const SOURCE_SHORT: Array<[RegExp, string]> = [
  [/Public CR/i, 'Public CR'],
  [/Commercial Registration|CR Extract/i, 'CR'],
  [/Entity Card|Computer Card/i, 'Entity Card'],
  [/Certificate of Incorporation/i, 'Cert. of Inc.'],
  [/Articles of Association/i, 'Articles'],
  [/Tax Card/i, 'Tax Card'],
  [/Company Profile/i, 'Profile'],
  [/Financial Statements/i, 'Financials']
];

const shortSource = (source: string) => SOURCE_SHORT.find(([pattern]) => pattern.test(source))?.[1] || source;

// Live Entity Profile beside the uploads: shows the company details read from each document, which document supplied
// each value, and what is still missing. Values are editable; they are the same fields as the Details step.
export function EntityProfilePanel({ fields, countryOptions, legalForms, onChange, title = 'Entity profile', hint = 'Fills in as documents are uploaded. Check each value and complete what is missing; it carries into the KYC.' }: { fields: EntityProfileField[]; countryOptions: string[]; legalForms: string[]; onChange: (key: string, value: string) => void; title?: string; hint?: string }) {
  const filled = fields.filter((field) => field.value.trim()).length;
  const percent = fields.length ? Math.round((filled / fields.length) * 100) : 0;
  const inputClass = 'min-h-8 w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-sm font-normal text-slate-900';

  return (
    <aside aria-label={title} className="overflow-hidden rounded-lg border border-slate-200 bg-white ">
      <div className="bg-amber-400 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          <span className="text-xs font-medium text-slate-900">{filled} of {fields.length} filled</span>
        </div>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-amber-200"><div className="h-full rounded-full bg-slate-900 transition-all" style={{ width: `${percent}%` }} /></div>
      </div>
      <p className="border-b border-slate-200 px-3 py-2 text-[11px] text-slate-500">{hint}</p>
      <datalist id="entity-profile-legal-forms">{legalForms.map((option) => <option key={option} value={option} />)}</datalist>
      <ul className="grid gap-x-3 gap-y-2 p-3 sm:grid-cols-2">
        {fields.map((field) => {
          const has = Boolean(field.value.trim());
          return (
            <li key={field.key} className={`min-w-0 ${field.kind === 'textarea' ? 'sm:col-span-2' : ''}`}>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={`entity-profile-${field.key}`} className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-slate-700">
                  {has ? <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <CircleDashed aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                  <span className="truncate">{field.label}{field.required ? ' *' : ''}</span>
                </label>
                {has && field.source ? (
                  <span title={`Read from ${field.source}`} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                    <FileText aria-hidden="true" className="h-3 w-3" />{shortSource(field.source)}
                  </span>
                ) : !has ? <span className="shrink-0 text-[10px] font-medium text-amber-600">Missing</span> : null}
              </div>
              <div className="mt-1">
                {field.kind === 'date' ? (
                  <TypedDateInput value={field.value} onChange={(value) => onChange(field.key, value)} className={inputClass} />
                ) : field.kind === 'country' ? (
                  <SearchableSelect label="" value={field.value} options={countryOptions} onChange={(value) => onChange(field.key, value)} />
                ) : field.kind === 'select' ? (
                  <SearchableSelect
                    label=""
                    value={field.value}
                    options={field.options || []}
                    onChange={(value) => onChange(field.key, value)}
                    allowOther={Boolean(field.otherKey)}
                    otherValue={field.otherValue || ''}
                    onOtherChange={field.otherKey ? (value) => onChange(field.otherKey as string, value) : undefined}
                  />
                ) : field.kind === 'textarea' ? (
                  <textarea id={`entity-profile-${field.key}`} rows={2} value={field.value} onChange={(event) => onChange(field.key, event.target.value)} className={inputClass} />
                ) : (
                  <input id={`entity-profile-${field.key}`} value={field.value} list={field.kind === 'legalForm' ? 'entity-profile-legal-forms' : undefined} onChange={(event) => onChange(field.key, event.target.value)} className={inputClass} />
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
