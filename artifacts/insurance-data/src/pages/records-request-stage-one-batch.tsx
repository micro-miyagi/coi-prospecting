import { useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ClipboardList,
  LoaderCircle,
  Search,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getListRecordsRequestsQueryKey,
  useCreateStage1RecordsRequestBatch,
  useListPublicEntities,
  usePreviewStage1RecordsRequestBatch,
} from '@workspace/api-client-react';
import type {
  PublicEntity,
  Stage1RecordsRequestBatchPreview,
  Stage1RecordsRequestBatchResult,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { serverErrorMessage } from '@/lib/server-error-message';
import {
  formatPublicEntityLocation,
  isEligibleOhioBatchEntity,
  publicEntityBatchChannel,
} from './stage-one-records-request-helpers';

function localDateError(startDate: string, endDate: string) {
  if (!startDate || !endDate) return 'Choose both records dates.';
  if (startDate > endDate) {
    return 'Records start date must be on or before the records end date.';
  }
  return null;
}

function ResultView({ result }: { result: Stage1RecordsRequestBatchResult }) {
  return (
    <section className="mt-8 rounded-lg border border-chart-3/30 bg-card p-6 shadow-xs sm:p-8" data-testid="stage-one-batch-result">
      <CheckCircle2 size={25} className="text-chart-3" />
      <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.16em] text-chart-3">Batch complete</p>
      <h2 className="mt-2 font-serif text-[30px] tracking-[-0.04em]">Stage 1 request records are ready</h2>
      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        <div className="rounded-md border border-border bg-muted/25 p-4"><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Created</p><p className="mt-2 font-serif text-3xl" data-testid="text-stage-one-created-count">{result.createdCount}</p></div>
        <div className="rounded-md border border-border bg-muted/25 p-4"><p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Skipped existing</p><p className="mt-2 font-serif text-3xl" data-testid="text-stage-one-skipped-count">{result.skippedCount}</p></div>
      </div>
      <p className="mt-5 text-sm text-muted-foreground">No Gmail drafts or messages were created.</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link href="/records-requests/gmail-drafts" data-testid="link-stage-one-result-drafts">
          <Button>Continue to Gmail drafts</Button>
        </Link>
        <Link href="/records-requests" data-testid="link-stage-one-result-requests">
          <Button variant="outline">View records requests</Button>
        </Link>
      </div>
    </section>
  );
}

function PreviewView({
  preview,
  isCreating,
  onConfirm,
}: {
  preview: Stage1RecordsRequestBatchPreview;
  isCreating: boolean;
  onConfirm: () => void;
}) {
  return (
    <section className="mt-8 rounded-lg border border-primary/20 bg-card p-5 shadow-xs sm:p-7" data-testid="stage-one-batch-preview">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-primary/70">Preview</p>
          <h2 className="mt-2 font-serif text-[28px] tracking-[-0.04em]">Confirm these request records</h2>
          <p className="mt-2 text-sm text-muted-foreground">{preview.recordsStartDate} through {preview.recordsEndDate}</p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-md border border-border px-3 py-2"><p className="font-mono text-[9px] uppercase text-muted-foreground">Selected</p><p className="mt-1 font-serif text-xl">{preview.selectedCount}</p></div>
          <div className="rounded-md border border-chart-3/30 px-3 py-2"><p className="font-mono text-[9px] uppercase text-muted-foreground">Create</p><p className="mt-1 font-serif text-xl text-chart-3">{preview.readyCount}</p></div>
          <div className="rounded-md border border-border px-3 py-2"><p className="font-mono text-[9px] uppercase text-muted-foreground">Skip</p><p className="mt-1 font-serif text-xl">{preview.skippedCount}</p></div>
        </div>
      </div>

      <div className="mt-6 divide-y divide-border overflow-hidden rounded-md border border-border">
        {preview.entities.map((entity) => (
          <div className="grid gap-2 px-4 py-3 sm:grid-cols-[1fr_1fr_auto] sm:items-center" key={entity.publicEntityId}>
            <p className="text-sm font-semibold">{entity.officialName}</p>
            <p className="text-xs text-muted-foreground">{entity.recipientEmail}</p>
            <span className={`w-fit rounded-full border px-2 py-1 font-mono text-[9px] uppercase ${entity.status === 'ready' ? 'border-chart-3/30 bg-chart-3/10 text-chart-3' : 'border-border bg-muted text-muted-foreground'}`}>
              {entity.status === 'ready' ? 'Ready' : `Skip · ${entity.existingRequestId}`}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-6 rounded-md border border-border bg-muted/25 p-4">
        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Completed request-text example</p>
        <pre className="mt-3 whitespace-pre-wrap font-sans text-xs leading-6 text-foreground" data-testid="text-stage-one-request-example">{preview.exampleRequestText}</pre>
      </div>

      <div className="mt-6 flex flex-col items-start justify-between gap-3 border-t border-border pt-5 sm:flex-row sm:items-center">
        <p className="max-w-[600px] text-xs leading-5 text-muted-foreground">Confirmation creates only the ready records in one transaction. Existing matching requests remain unchanged.</p>
        <Button onClick={onConfirm} disabled={isCreating} className="gap-2" data-testid="button-confirm-stage-one-batch">
          {isCreating ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />}
          {isCreating ? 'Creating requests…' : 'Confirm and create'}
        </Button>
      </div>
    </section>
  );
}

export default function RecordsRequestStageOneBatch() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { data: entities, isLoading, isError, refetch } = useListPublicEntities();
  const previewMutation = usePreviewStage1RecordsRequestBatch();
  const createMutation = useCreateStage1RecordsRequestBatch();
  const [query, setQuery] = useState('');
  const [recordsStartDate, setRecordsStartDate] = useState('');
  const [recordsEndDate, setRecordsEndDate] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<Stage1RecordsRequestBatchPreview | null>(null);
  const [result, setResult] = useState<Stage1RecordsRequestBatchResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const ohioEntities = useMemo(
    () => (entities ?? []).filter((entity) => entity.state.trim().toUpperCase() === 'OH'),
    [entities],
  );
  const filteredEntities = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return ohioEntities.filter((entity) =>
      `${entity.officialName} ${entity.city ?? ''} ${entity.publicRecordsEmail ?? ''}`
        .toLowerCase()
        .includes(needle),
    );
  }, [ohioEntities, query]);
  const shownEligibleIds = filteredEntities
    .filter(isEligibleOhioBatchEntity)
    .map((entity) => entity.id);

  const invalidatePreview = () => {
    setPreview(null);
    setResult(null);
    setFormError(null);
  };

  const toggleEntity = (entity: PublicEntity) => {
    if (!isEligibleOhioBatchEntity(entity)) return;
    invalidatePreview();
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(entity.id)) next.delete(entity.id);
      else next.add(entity.id);
      return next;
    });
  };

  const selectAllShown = () => {
    invalidatePreview();
    setSelectedIds((current) => new Set([...current, ...shownEligibleIds]));
  };

  const clearSelection = () => {
    invalidatePreview();
    setSelectedIds(new Set());
  };

  const previewBatch = () => {
    const error = localDateError(recordsStartDate, recordsEndDate);
    if (error) {
      setFormError(error);
      return;
    }
    if (selectedIds.size === 0) {
      setFormError('Select at least one eligible Ohio public entity.');
      return;
    }
    setFormError(null);
    previewMutation.mutate(
      {
        data: {
          publicEntityIds: [...selectedIds],
          recordsStartDate,
          recordsEndDate,
        },
      },
      {
        onSuccess: setPreview,
      },
    );
  };

  const createBatch = () => {
    createMutation.mutate(
      {
        data: {
          publicEntityIds: [...selectedIds],
          recordsStartDate,
          recordsEndDate,
          confirmed: true,
        },
      },
      {
        onSuccess: (created) => {
          queryClient.invalidateQueries({ queryKey: getListRecordsRequestsQueryKey() });
          setResult(created);
          setPreview(null);
        },
      },
    );
  };

  const batchError = createMutation.isError
    ? createMutation.error
    : previewMutation.isError
      ? previewMutation.error
      : null;

  if (result) {
    return (
      <div className="app-grid min-h-[100dvh]">
        <div className="mx-auto max-w-[920px] px-5 py-8 sm:px-8 lg:py-11">
          <Link href="/records-requests" className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft size={14} /> Back to requests</Link>
          <ResultView result={result} />
        </div>
      </div>
    );
  }

  return (
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[1180px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
        <Link href="/records-requests" className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-stage-one-batch"><ArrowLeft size={14} /> Back to requests</Link>
        <div className="mt-8">
          <div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg border border-accent/55 bg-accent/20 text-primary"><ClipboardList size={18} /></span><p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">Stage 1 batch</p></div>
          <h1 className="mt-3 font-serif text-[clamp(2.2rem,5vw,3.5rem)] leading-none tracking-[-0.05em]" data-testid="heading-stage-one-batch">Create Stage 1 requests</h1>
          <p className="mt-3 max-w-[680px] text-sm leading-6 text-muted-foreground">Choose one records date range and the Ohio public entities that should receive the fixed vendor/payee request.</p>
        </div>

        <section className="mt-8 rounded-lg border border-border bg-card p-5 shadow-xs sm:p-7">
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="text-xs font-semibold">Records start date<Input type="date" value={recordsStartDate} onChange={(event) => { setRecordsStartDate(event.target.value); invalidatePreview(); }} className="mt-2 h-11" data-testid="input-stage-one-start-date" /></label>
            <label className="text-xs font-semibold">Records end date<Input type="date" value={recordsEndDate} onChange={(event) => { setRecordsEndDate(event.target.value); invalidatePreview(); }} className="mt-2 h-11" data-testid="input-stage-one-end-date" /></label>
          </div>
          {formError && <p className="mt-3 flex items-center gap-2 text-xs text-destructive" data-testid="error-stage-one-batch-form"><AlertCircle size={14} />{formError}</p>}
        </section>

        <section className="mt-5 rounded-lg border border-border bg-card p-5 shadow-xs sm:p-7">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="relative w-full sm:max-w-[390px]"><Search size={15} className="pointer-events-none absolute left-3.5 top-3.5 text-muted-foreground" /><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search Ohio public entities" className="h-11 pl-10" data-testid="input-search-stage-one-entities" /></div>
            <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={selectAllShown} disabled={shownEligibleIds.length === 0} data-testid="button-select-all-stage-one">Select all shown</Button><Button type="button" variant="ghost" onClick={clearSelection} disabled={selectedIds.size === 0} data-testid="button-clear-stage-one">Clear selection</Button></div>
          </div>
          <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground"><span data-testid="text-stage-one-selection-count">{selectedIds.size}</span> selected</p>

          <div className="mt-4 overflow-hidden rounded-md border border-border">
            {isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading Ohio public entities…</p> : isError ? (
              <div className="p-6"><p className="text-sm text-destructive">The Public Entity directory could not be loaded.</p><Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()}>Try again</Button></div>
            ) : filteredEntities.length === 0 ? <p className="p-6 text-sm text-muted-foreground">No Ohio public entities match this search.</p> : (
              <div className="divide-y divide-border">
                {filteredEntities.map((entity) => {
                  const eligible = isEligibleOhioBatchEntity(entity);
                  return (
                    <label key={entity.id} className={`grid gap-2 px-4 py-4 sm:grid-cols-[24px_1fr_1fr] sm:items-center ${eligible ? 'cursor-pointer hover:bg-accent/8' : 'cursor-not-allowed bg-muted/20'}`} data-testid={`row-stage-one-entity-${entity.id}`}>
                      <input type="checkbox" checked={selectedIds.has(entity.id)} onChange={() => toggleEntity(entity)} disabled={!eligible} className="h-4 w-4 accent-primary" aria-label={`Select ${entity.officialName}`} />
                      <div><p className="text-sm font-semibold">{entity.officialName}</p><p className="mt-1 text-xs text-muted-foreground">{formatPublicEntityLocation(entity)}</p></div>
                      <p className={`text-xs ${eligible ? 'text-foreground/75' : 'italic text-muted-foreground'}`}>{publicEntityBatchChannel(entity)}</p>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {batchError && <p className="mt-4 flex items-center gap-2 text-sm text-destructive" data-testid="error-stage-one-batch-api"><AlertCircle size={15} />{serverErrorMessage(batchError) ?? 'The batch could not be processed. Review the selection and try again.'}</p>}
          <div className="mt-5 flex justify-end"><Button onClick={previewBatch} disabled={previewMutation.isPending} className="gap-2" data-testid="button-preview-stage-one-batch">{previewMutation.isPending ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />}{previewMutation.isPending ? 'Preparing preview…' : 'Preview requests'}</Button></div>
        </section>

        {preview && <PreviewView preview={preview} isCreating={createMutation.isPending} onConfirm={createBatch} />}
        <div className="mt-6 flex justify-end"><Button variant="ghost" onClick={() => setLocation('/records-requests')}>Cancel</Button></div>
      </div>
    </div>
  );
}