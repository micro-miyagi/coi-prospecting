import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'wouter';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  FileSpreadsheet,
  Info,
  LoaderCircle,
  Upload,
  X,
} from 'lucide-react';
import {
  getListPublicEntitiesQueryKey,
  useImportPublicEntities,
  usePreviewPublicEntityImport,
} from '@workspace/api-client-react';
import type {
  PublicEntityImportReport,
  PublicEntityImportResult,
  PublicEntityImportRow,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const requiredColumns = ['officialName', 'entityType', 'state'];
const maxFileBytes = 2 * 1024 * 1024;
const maxDataRows = 2_000;
const statusCopy: Record<PublicEntityImportRow['status'], { label: string; className: string }> = {
  ready: { label: 'Ready', className: 'border-chart-3/25 bg-chart-3/10 text-chart-3' },
  already_exists: { label: 'Already exists', className: 'border-border bg-muted text-muted-foreground' },
  duplicate_in_csv: { label: 'Duplicate in CSV', className: 'border-accent/45 bg-accent/15 text-primary' },
  invalid: { label: 'Invalid', className: 'border-destructive/25 bg-destructive/10 text-destructive' },
};

function countCsvRecords(csv: string) {
  let records = 0;
  let field = '';
  let row: string[] = [];
  let inQuotes = false;

  const finishRecord = () => {
    row.push(field);
    if (row.some((value) => value.trim() !== '')) records += 1;
    field = '';
    row = [];
  };

  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index];
    if (inQuotes) {
      if (character === '"') {
        if (csv[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"' && field.length === 0) {
      inQuotes = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && csv[index + 1] === '\n') index += 1;
      finishRecord();
    } else {
      field += character;
    }
  }

  if (field.length > 0 || row.length > 0) finishRecord();
  return records;
}

function CountCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: 'ready' | 'neutral' | 'duplicate' | 'invalid';
}) {
  const toneClass = {
    ready: 'border-chart-3/30 bg-chart-3/8',
    neutral: 'border-border/80 bg-card/70',
    duplicate: 'border-accent/35 bg-accent/8',
    invalid: 'border-destructive/25 bg-destructive/6',
  }[tone];

  const valueClass = {
    ready: 'text-chart-3',
    neutral: 'text-foreground',
    duplicate: 'text-primary',
    invalid: 'text-destructive',
  }[tone];

  return (
    <div className={`rounded-lg border p-4 ${toneClass}`} data-testid={`card-import-count-${tone}`}>
      <p className="font-mono text-[10px] uppercase tracking-[0.13em] text-muted-foreground">{label}</p>
      <p className={`mt-2 font-serif text-[30px] leading-none tracking-[-0.04em] ${valueClass}`} data-testid={`text-import-count-${tone}`}>{value}</p>
    </div>
  );
}

function ImportStatus({ row }: { row: PublicEntityImportRow }) {
  const status = statusCopy[row.status];
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.08em] ${status.className}`} data-testid={`status-import-row-${row.rowNumber}`}>
      {status.label}
    </span>
  );
}

function RowDetails({ row }: { row: PublicEntityImportRow }) {
  const [open, setOpen] = useState(row.status === 'invalid');
  const location = [row.city, row.state].filter(Boolean).join(', ');
  const channel = row.publicRecordsEmail || row.publicRecordsPortalUrl || '—';

  return (
    <div className="border-b border-border/70 last:border-b-0" data-testid={`row-import-preview-${row.rowNumber}`}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="grid w-full gap-3 px-4 py-4 text-left hover:bg-accent/8 md:grid-cols-[48px_minmax(220px,1.45fr)_minmax(150px,0.8fr)_minmax(150px,0.9fr)_minmax(170px,1fr)_auto] md:items-center md:px-5"
        data-testid={`button-toggle-import-row-${row.rowNumber}`}
        aria-expanded={open}
      >
        <span className="font-mono text-[11px] text-muted-foreground">#{row.rowNumber}</span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-foreground">{row.officialName || 'Unnamed entity'}</span>
          <span className="mt-1 block truncate text-xs text-muted-foreground">{row.entityType || 'Type not supplied'}</span>
        </span>
        <span className="flex items-center gap-2 text-xs text-foreground/75"><span className="text-[9px] uppercase tracking-wider text-muted-foreground md:hidden">Location</span>{location || '—'}</span>
        <span className="truncate text-xs text-foreground/75">{channel}</span>
        <span className="md:justify-self-start"><ImportStatus row={row} /></span>
        <ChevronDown size={15} className={`justify-self-end text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="grid gap-4 bg-muted/20 px-4 pb-5 pt-1 md:grid-cols-[48px_minmax(0,1fr)] md:px-5">
          <span />
          <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-muted-foreground">Row values</p>
              <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-xs">
                <dt className="text-muted-foreground">Website</dt><dd className="truncate text-foreground/80">{row.website || '—'}</dd>
                <dt className="text-muted-foreground">Contact</dt><dd className="truncate text-foreground/80">{row.publicRecordsContactName || '—'}</dd>
                <dt className="text-muted-foreground">Records email</dt><dd className="truncate text-foreground/80">{row.publicRecordsEmail || '—'}</dd>
                <dt className="text-muted-foreground">Portal URL</dt><dd className="truncate text-foreground/80">{row.publicRecordsPortalUrl || '—'}</dd>
              </dl>
            </div>
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-muted-foreground">Validation notes</p>
              {row.errors.length > 0 ? (
                <ul className="mt-2 space-y-1.5 text-xs text-destructive" data-testid={`list-import-errors-${row.rowNumber}`}>
                  {row.errors.map((error) => <li key={error} className="flex gap-2"><CircleAlert size={13} className="mt-0.5 shrink-0" />{error}</li>)}
                </ul>
              ) : <p className="mt-2 text-xs text-muted-foreground">No validation errors.</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ConfirmDialog({
  fileName,
  report,
  isPending,
  onCancel,
  onConfirm,
}: {
  fileName: string;
  report: PublicEntityImportReport;
  isPending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/35 p-5 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-labelledby="import-confirm-title" data-testid="dialog-confirm-import">
      <div className="w-full max-w-[480px] rounded-xl border border-border bg-card p-6 shadow-xl sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-accent/45 bg-accent/15 text-primary"><Info size={18} /></span>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Final check</p>
              <h2 id="import-confirm-title" className="mt-1 font-serif text-[25px] tracking-[-0.03em]">Import these records?</h2>
            </div>
          </div>
          <button type="button" onClick={onCancel} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Close confirmation" data-testid="button-close-confirm-import"><X size={17} /></button>
        </div>
        <p className="mt-5 text-sm leading-6 text-muted-foreground">The server will revalidate <span className="font-semibold text-foreground">{report.counts.readyToImport} ready rows</span> from <span className="font-semibold text-foreground">{fileName}</span>. Existing and duplicate rows are skipped. Invalid rows block the entire import.</p>
        <div className="mt-5 grid grid-cols-2 gap-3 rounded-lg border border-border/80 bg-muted/25 p-4 text-xs">
          <div><span className="text-muted-foreground">Will create</span><strong className="mt-1 block text-base text-chart-3">{report.counts.readyToImport}</strong></div>
          <div><span className="text-muted-foreground">Will skip</span><strong className="mt-1 block text-base text-foreground">{report.rows.length - report.counts.readyToImport}</strong></div>
        </div>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="ghost" onClick={onCancel} data-testid="button-cancel-confirm-import">Go back</Button>
          <Button type="button" onClick={onConfirm} disabled={isPending} className="gap-2" data-testid="button-confirm-import">
            {isPending ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />}
            {isPending ? 'Importing…' : 'Confirm import'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ImportSuccess({ result, onBack }: { result: PublicEntityImportResult; onBack: () => void }) {
  return (
    <div className="mx-auto mt-10 max-w-[620px] animate-rise-in rounded-xl border border-chart-3/25 bg-card p-7 text-center shadow-xs sm:p-10" data-testid="success-public-entity-import">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-chart-3/30 bg-chart-3/10 text-chart-3"><CheckCircle2 size={27} /></span>
      <p className="mt-6 font-mono text-[10px] uppercase tracking-[0.17em] text-chart-3">Directory updated</p>
      <h1 className="mt-2 font-serif text-[32px] tracking-[-0.04em]">Import complete</h1>
      <p className="mx-auto mt-3 max-w-[460px] text-sm leading-6 text-muted-foreground">New entities were added. Existing entities were skipped, and invalid rows would have blocked the import. Only portal-only entities were sent to the Review Queue.</p>
      <div className="mt-8 grid grid-cols-3 divide-x divide-border rounded-lg border border-border/80 bg-muted/20 py-4">
        <div><strong className="block font-serif text-2xl text-chart-3" data-testid="text-created-count">{result.createdCount}</strong><span className="mt-1 block font-mono text-[9px] uppercase tracking-wider text-muted-foreground">Created</span></div>
        <div><strong className="block font-serif text-2xl" data-testid="text-skipped-count">{result.skippedCount}</strong><span className="mt-1 block font-mono text-[9px] uppercase tracking-wider text-muted-foreground">Skipped</span></div>
        <div><strong className="block font-serif text-2xl text-primary" data-testid="text-review-count">{result.reviewItemCount}</strong><span className="mt-1 block font-mono text-[9px] uppercase tracking-wider text-muted-foreground">Review items</span></div>
      </div>
      <Button type="button" onClick={onBack} className="mt-8 gap-2" data-testid="button-back-to-directory-after-import"><ArrowLeft size={15} /> Back to directory</Button>
    </div>
  );
}

export default function PublicEntitiesImport() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [csvText, setCsvText] = useState('');
  const [report, setReport] = useState<PublicEntityImportReport | null>(null);
  const [result, setResult] = useState<PublicEntityImportResult | null>(null);
  const [fileError, setFileError] = useState('');
  const [showConfirm, setShowConfirm] = useState(false);
  const previewImport = usePreviewPublicEntityImport();
  const importEntities = useImportPublicEntities();

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    setReport(null);
    setResult(null);
    setFileError('');
    if (!file.name.toLowerCase().endsWith('.csv') && file.type !== 'text/csv') {
      setFileName('');
      setCsvText('');
      setFileError('Choose a CSV file to continue.');
      return;
    }
    if (file.size > maxFileBytes) {
      setFileName('');
      setCsvText('');
      setFileError('Choose a CSV file that is 2 MB or smaller.');
      return;
    }
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (!text.trim()) {
        setCsvText('');
        setFileError('This CSV is empty. Choose a file with a header row and at least one data row.');
        return;
      }
      const dataRows = Math.max(0, countCsvRecords(text) - 1);
      if (dataRows > maxDataRows) {
        setCsvText('');
        setFileError('Choose a CSV with 2,000 data rows or fewer.');
        return;
      }
      setCsvText(text);
    };
    reader.onerror = () => {
      setCsvText('');
      setFileError('The file could not be read as UTF-8. Choose another CSV and try again.');
    };
    reader.readAsText(file, 'UTF-8');
  };

  const handlePreview = () => {
    if (!csvText) return;
    setFileError('');
    previewImport.mutate({ data: { csv: csvText } }, {
      onSuccess: (nextReport) => setReport(nextReport),
      onError: () => setFileError('The preview could not be generated. Check the CSV and try again.'),
    });
  };

  const handleConfirm = () => {
    if (!report || !report.canImport || !csvText) return;
    importEntities.mutate({ data: { csv: csvText, confirmed: true } }, {
      onSuccess: (nextResult) => {
        queryClient.invalidateQueries({ queryKey: getListPublicEntitiesQueryKey() });
        setResult(nextResult);
        setShowConfirm(false);
      },
      onError: () => setFileError('The import was not completed. No directory records were changed.'),
    });
  };

  if (result) {
    return (
      <div className="app-grid min-h-[100dvh]">
        <div className="mx-auto max-w-[1120px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
          <Link href="/public-entities" className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-directory-import-success"><ArrowLeft size={14} /> Back to directory</Link>
          <ImportSuccess result={result} onBack={() => setLocation('/public-entities')} />
        </div>
      </div>
    );
  }

  return (
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[1260px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
        <Link href="/public-entities" className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-directory-import"><ArrowLeft size={14} /> Back to directory</Link>
        <div className="mt-8 animate-rise-in">
          <div className="flex items-start justify-between gap-6">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">Directory intake</p>
              <h1 className="mt-2 font-serif text-[clamp(2.2rem,5vw,3.65rem)] leading-none tracking-[-0.05em]" data-testid="heading-import-public-entities">Import public entities</h1>
              <p className="mt-3 max-w-[650px] text-sm leading-6 text-muted-foreground">Preview a source file before it touches the directory. Every row is classified so import risk is visible before confirmation.</p>
            </div>
            <span className="hidden rounded-full border border-accent/45 bg-accent/15 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-primary sm:inline-flex">No changes during preview</span>
          </div>
        </div>

        <section className="mt-8 grid gap-5 lg:grid-cols-[0.8fr_1.2fr] animate-rise-in delay-1">
          <div className="rounded-lg border border-border bg-card p-5 shadow-xs sm:p-7">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-accent/45 bg-accent/15 text-primary"><Upload size={17} /></span>
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Step 01</p>
                <h2 className="mt-1 font-serif text-[24px] tracking-[-0.03em]">Choose a CSV</h2>
              </div>
            </div>
            <button type="button" onClick={() => inputRef.current?.click()} className="mt-6 flex min-h-[150px] w-full flex-col items-center justify-center rounded-lg border border-dashed border-primary/30 bg-accent/7 px-5 text-center hover:border-primary/55 hover:bg-accent/12" data-testid="button-choose-import-file">
              <FileSpreadsheet size={25} className="text-primary/75" />
              <span className="mt-3 text-sm font-semibold text-foreground">{fileName || 'Select a CSV file'}</span>
              <span className="mt-1 text-xs text-muted-foreground">{fileName ? 'Choose a different file' : 'UTF-8 CSV · 2 MB maximum · 2,000 data rows maximum'}</span>
            </button>
            <Input ref={inputRef} type="file" accept=".csv,text/csv" className="sr-only" onChange={(event) => handleFile(event.target.files?.[0])} data-testid="input-import-file" />
            {fileError && <p className="mt-3 flex items-start gap-2 text-xs text-destructive" data-testid="error-import-file"><AlertCircle size={14} className="mt-0.5 shrink-0" />{fileError}</p>}
            {previewImport.isError && !fileError && <p className="mt-3 text-xs text-destructive" data-testid="error-import-preview">Preview unavailable. Try again.</p>}
            <Button type="button" onClick={handlePreview} disabled={!csvText || previewImport.isPending} className="mt-5 w-full gap-2" data-testid="button-preview-import">
              {previewImport.isPending ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />}
              {previewImport.isPending ? 'Validating CSV…' : 'Preview and validate'}
            </Button>
          </div>

          <div className="rounded-lg border border-border bg-card p-5 shadow-xs sm:p-7">
            <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Schema reference</p>
            <h2 className="mt-1 font-serif text-[24px] tracking-[-0.03em]">Columns we understand</h2>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">Headers are matched by name. Each row requires an official name, entity type, two-letter state, and at least one valid public-records email address or portal URL.</p>
            <div className="mt-5 grid gap-2 sm:grid-cols-2">
              {requiredColumns.map((column) => <div key={column} className="flex items-center gap-2 rounded-md border border-primary/15 bg-accent/8 px-3 py-2.5 text-xs"><Check size={13} className="text-chart-3" /><code className="text-foreground">{column}</code><span className="ml-auto font-mono text-[9px] uppercase text-primary/65">Required</span></div>)}
              {['city', 'website', 'publicRecordsContactName'].map((column) => <div key={column} className="flex items-center gap-2 rounded-md border border-border/75 bg-muted/20 px-3 py-2.5 text-xs"><span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/45" /><code className="truncate text-muted-foreground">{column}</code><span className="ml-auto font-mono text-[9px] uppercase text-muted-foreground/75">Optional</span></div>)}
              {['publicRecordsEmail', 'publicRecordsPortalUrl'].map((column) => <div key={column} className="flex items-center gap-2 rounded-md border border-primary/15 bg-accent/8 px-3 py-2.5 text-xs"><Check size={13} className="text-chart-3" /><code className="truncate text-foreground">{column}</code><span className="ml-auto font-mono text-[9px] uppercase text-primary/65">One required</span></div>)}
            </div>
            <p className="mt-5 flex items-start gap-2 border-t border-border/70 pt-4 text-[11px] leading-5 text-muted-foreground"><Info size={14} className="mt-0.5 shrink-0 text-primary/65" />Extra columns are ignored, never written to a public entity record.</p>
          </div>
        </section>

        {report && (
          <section className="mt-8 animate-rise-in delay-2" data-testid="section-import-report">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Step 02 · Review</p>
                <h2 className="mt-1 font-serif text-[29px] tracking-[-0.04em]">Import readiness</h2>
              </div>
              <p className={`text-xs font-semibold ${report.canImport ? 'text-chart-3' : 'text-destructive'}`} data-testid="status-import-readiness">{report.canImport ? 'Ready for confirmation' : 'Resolve CSV errors before importing'}</p>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <CountCard label="Ready to import" value={report.counts.readyToImport} tone="ready" />
              <CountCard label="Already exists" value={report.counts.alreadyExists} tone="neutral" />
              <CountCard label="Duplicate in CSV" value={report.counts.duplicateInCsv} tone="duplicate" />
              <CountCard label="Invalid" value={report.counts.invalid} tone="invalid" />
            </div>
            {report.csvErrors.length > 0 && (
              <div className="mt-4 rounded-lg border border-destructive/25 bg-destructive/6 p-4" data-testid="list-import-csv-errors">
                <p className="flex items-center gap-2 text-xs font-semibold text-destructive"><CircleAlert size={15} /> File-level issues</p>
                <ul className="mt-2 space-y-1 text-xs text-destructive/90">{report.csvErrors.map((error) => <li key={error}>• {error}</li>)}</ul>
              </div>
            )}
            {report.ignoredColumns.length > 0 && (
              <div className="mt-4 rounded-lg border border-border/80 bg-card px-4 py-3 text-xs text-muted-foreground" data-testid="text-ignored-columns">
                <span className="font-semibold text-foreground">Ignored columns:</span> {report.ignoredColumns.join(', ')}
              </div>
            )}
            <div className="mt-4 overflow-hidden rounded-lg border border-border/90 bg-card shadow-xs">
              <div className="hidden grid-cols-[48px_minmax(220px,1.45fr)_minmax(150px,0.8fr)_minmax(150px,0.9fr)_minmax(170px,1fr)_auto] gap-3 border-b border-border bg-muted/35 px-5 py-3 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground md:grid">
                <span>Row</span><span>Entity</span><span>Location</span><span>Records channel</span><span>Status</span><span />
              </div>
              <div className="quiet-scrollbar max-h-[620px] overflow-y-auto" data-testid="list-import-preview-rows">
                {report.rows.length === 0 ? <div className="px-5 py-12 text-center text-sm text-muted-foreground">No data rows were found in this CSV.</div> : report.rows.map((row) => <RowDetails key={row.rowNumber} row={row} />)}
              </div>
            </div>
            <div className="mt-5 flex flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-center sm:px-5">
              <p className="text-xs text-muted-foreground"><span className="font-semibold text-foreground">{report.counts.readyToImport}</span> rows will create new directory records. Preview does not change stored data.</p>
              <Button type="button" onClick={() => setShowConfirm(true)} disabled={!report.canImport || report.counts.readyToImport === 0 || importEntities.isPending} className="gap-2 sm:min-w-[180px]" data-testid="button-open-confirm-import">
                <Check size={15} /> Confirm and import
              </Button>
            </div>
          </section>
        )}
      </div>
      {showConfirm && report && <ConfirmDialog fileName={fileName} report={report} isPending={importEntities.isPending} onCancel={() => setShowConfirm(false)} onConfirm={handleConfirm} />}
    </div>
  );
}