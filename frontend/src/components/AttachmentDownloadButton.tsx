import { Download, LoaderCircle } from 'lucide-react';
import { useRef, useState } from 'react';
import { useToast } from './ToastProvider';
import { getApiErrorMessage } from '../services/api';

export function AttachmentDownloadButton({ onDownload, disabled, label = 'Download', iconOnly = false, zip = false }: {
  onDownload: () => Promise<void>; disabled?: boolean; label?: string; iconOnly?: boolean; zip?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const active = useRef(false);
  const { showToast } = useToast();
  const progress = zip ? 'Preparing ZIP...' : 'Downloading...';
  async function start() {
    if (active.current || disabled) return;
    active.current = true;
    setPending(true);
    try {
      await onDownload();
      showToast('Download started. Check your browser downloads.', 'success');
    } catch (error) {
      showToast(getApiErrorMessage(error, 'Unable to download. Please try again.'), 'error');
    } finally {
      active.current = false;
      setPending(false);
    }
  }
  return <span className="inline-flex shrink-0 flex-wrap items-center justify-end gap-1.5">
    <button type="button" onClick={start} disabled={disabled || pending} aria-busy={pending} aria-label={pending ? `${progress} ${label}` : label}
      title={pending ? progress : label}
      className={iconOnly
        ? 'inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60'
        : 'inline-flex min-w-24 items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60'}>
      {pending ? <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 animate-spin" /> : <Download aria-hidden="true" className="h-3.5 w-3.5" />}
      {!iconOnly ? (pending ? progress : zip ? 'Download ZIP' : 'Download') : null}
    </button>
    <span role="status" className={iconOnly && pending ? 'text-xs text-slate-600' : 'sr-only'}>{pending ? progress : ''}</span>
  </span>;
}
