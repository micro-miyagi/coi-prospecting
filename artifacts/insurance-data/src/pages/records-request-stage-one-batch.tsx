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
  useStartAutomaticStage1RecordsRequests,
  useListPublicEntities,
  usePreviewAutomaticStage1RecordsRequests,
} from '@workspace/api-client-react';
import type {
  PublicEntity,
  AutomaticStage1RecordsRequestBatchPreview,
  AutomaticStage1RecordsRequestBatchResult,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { serverErrorMessage } from '@/lib/server-error-message';
import {
  formatPublicEntityLocation,
  isEligibleOhioBatchEntity,
  publicEntityBatchChannel,
} from './stage-one-records-request-helpers';
import { HelpTooltip } from "@/components/help-tooltip";

function localDateError(startDate: string, endDate: string) {
  if (!startDate || !endDate) return 'Choose both records dates.';
  if (startDate > endDate) {
    return 'Records start date must be on or before the records end date.';
  }
  return null;
}

function ResultView({ result }: { result: AutomaticStage1RecordsRequestBatchResult }) {
  return (
    <section className="mt-8 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-8" data-testid="stage-one-batch-result">
      <CheckCircle2 size={25} className="text-chart-3" />
      <p className="mt-4 font-sans text-[10px] uppercase tracking-[0.16em] text-chart-3">Start scheduled</p>
      <h2 className="mt-2 font-sans text-[24px] font-semibold text-[#111111]">Automatic Stage 1 preparation is scheduled</h2>
      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        <div className="rounded-md border border-[#DDDDDD] bg-muted/25 p-4"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Created</p><p className="mt-2 font-sans text-3xl" data-testid="text-stage-one-created-count">{result.createdCount}</p></div>
        <div className="rounded-md border border-[#DDDDDD] bg-muted/25 p-4"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Scheduled</p><p className="mt-2 font-sans text-3xl">{result.scheduledCount}</p></div>
        <div className="rounded-md border border-[#DDDDDD] bg-muted/25 p-4"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Blocked / skipped</p><p className="mt-2 font-sans text-3xl" data-testid="text-stage-one-skipped-count">{result.skippedCount}</p></div>
      </div>
      <p className="mt-5 text-sm font-medium text-[#111111]">
        {result.queuePaused
          ? 'Draft preparation is scheduled durably. Sending remains paused until an operator separately resumes it; this start did not release unrelated work.'
          : 'Draft preparation is scheduled durably. Any later sending remains subject to the existing controls.'}
        {' '}Production background execution requires the Scheduled Deployment to be activated after publishing.
      </p>
      <div className="mt-5 divide-y divide-border overflow-hidden rounded-md border border-[#DDDDDD]">
        {result.items.map((item) => (
          <div className="grid gap-1 px-4 py-3 sm:grid-cols-[1fr_auto] sm:items-center" key={item.publicEntityId}>
            <div><p className="text-sm font-semibold">{item.officialName}</p>{item.reason && <p className="mt-1 text-xs text-[#666666]">{item.reason}</p>}</div>
            <span className="text-xs uppercase text-[#666666]">{item.status.replace('_', ' ')}</span>
          </div>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link href="/records-requests" data-testid="link-stage-one-result-requests">
          <Button>View requests</Button>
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
  preview: AutomaticStage1RecordsRequestBatchPreview;
  isCreating: boolean;
  onConfirm: () => void;
}) {
  return (
    <section className="mt-8 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7" data-testid="stage-one-batch-preview">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Preview</p>
          <h2 className="mt-2 font-sans text-[24px] font-semibold text-[#111111]">Confirm automatic Stage 1</h2>
          <p className="mt-2 text-sm text-[#666666]">{preview.recordsStartDate} through {preview.recordsEndDate}</p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-md border border-[#DDDDDD] px-3 py-2"><p className="font-sans text-[9px] uppercase text-[#666666]">Selected</p><p className="mt-1 font-sans text-xl font-semibold text-[#111111]">{preview.selectedCount}</p></div>
          <div className="rounded-md border border-[#DDDDDD] px-3 py-2"><p className="font-sans text-[9px] uppercase text-[#666666]">Create</p><p className="mt-1 font-sans text-xl font-semibold text-[#111111] text-chart-3">{preview.readyCount}</p></div>
          <div className="rounded-md border border-[#DDDDDD] px-3 py-2"><p className="font-sans text-[9px] uppercase text-[#666666]">Skip</p><p className="mt-1 font-sans text-xl font-semibold text-[#111111]">{preview.skippedCount}</p></div>
        </div>
      </div>

      <div className="mt-6 divide-y divide-border overflow-hidden rounded-md border border-[#DDDDDD]">
        {preview.entities.map((entity) => (
          <div className="grid gap-2 px-4 py-3 sm:grid-cols-[1fr_1fr_auto] sm:items-center" key={entity.publicEntityId}>
            <p className="text-sm font-semibold">{entity.officialName}</p>
            <p className="text-xs text-[#666666]">{entity.recipientEmail ?? entity.blockReason}</p>
            <span className={`w-fit rounded-[6px] border px-2 py-1 font-sans text-[9px] uppercase ${entity.status === 'ready' ? 'border-[#DDDDDD] bg-[#FFFFFF] text-[#111111]' : 'border-[#DDDDDD] bg-muted text-[#666666]'}`}>
              {entity.status === 'ready' ? 'Ready to queue' : entity.status === 'blocked' ? 'Blocked' : `Skip · ${entity.existingRequestId}`}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-6 rounded-md border border-[#DDDDDD] bg-muted/25 p-4">
        <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Completed request-text example</p>
        <pre className="mt-3 whitespace-pre-wrap font-sans text-xs leading-6 text-[#111111]" data-testid="text-stage-one-request-example">{preview.exampleRequestText}</pre>
      </div>

      <div className="mt-6 flex flex-col items-start justify-between gap-3 border-t border-[#DDDDDD] pt-5 sm:flex-row sm:items-center">
        <p className="max-w-[600px] text-xs leading-5 text-[#666666]">One confirmation creates requests and durably schedules draft preparation for eligible selected Custodians. It also authorizes an imported Vendor List to automatically trigger its linked Stage 2 COI request under the same pause, daily limit, and spacing controls. When running, eligible emails can send any day at any hour. A background worker never resumes the sending queue.</p>
        <Button onClick={onConfirm} disabled={isCreating} className="gap-2" data-testid="button-confirm-stage-one-batch">
          {isCreating ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />}
          {isCreating ? 'Starting Stage 1…' : 'Confirm and start Stage 1'}
        </Button>
      </div>
    </section>
  );
}

export default function RecordsRequestStageOneBatch() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { data: entities, isLoading, isError, refetch } = useListPublicEntities();
  const previewMutation = usePreviewAutomaticStage1RecordsRequests();
  const createMutation = useStartAutomaticStage1RecordsRequests();
  const [query, setQuery] = useState('');
  const [recordsStartDate, setRecordsStartDate] = useState('');
  const [recordsEndDate, setRecordsEndDate] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    try {
      const stored = JSON.parse(
        sessionStorage.getItem('stage-one-selected-custodian-ids') ?? '[]',
      );
      sessionStorage.removeItem('stage-one-selected-custodian-ids');
      return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []);
    } catch {
      return new Set();
    }
  });
  const [preview, setPreview] = useState<AutomaticStage1RecordsRequestBatchPreview | null>(null);
  const [result, setResult] = useState<AutomaticStage1RecordsRequestBatchResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const ohioEntities = entities ?? [];
  const filteredEntities = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return ohioEntities.filter((entity) =>
      `${entity.officialName} ${entity.city ?? ''} ${entity.publicRecordsEmail ?? ''}`
        .toLowerCase()
        .includes(needle),
    );
  }, [ohioEntities, query]);
  const shownEligibleIds = filteredEntities.map((entity) => entity.id);

  const invalidatePreview = () => {
    setPreview(null);
    setResult(null);
    setFormError(null);
  };

  const toggleEntity = (entity: PublicEntity) => {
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
      setFormError('Select at least one Custodian.');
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
      <div >
        <div >
          <Link href="/records-requests" className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]"><ArrowLeft size={14} /> Back to requests</Link>
          <ResultView result={result} />
        </div>
      </div>
    );
  }

  return (
    <div >
      <div >
        <Link href="/records-requests" className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-back-stage-one-batch"><ArrowLeft size={14} /> Back to requests</Link>
        <div className="mt-8">
          <div className="flex items-center gap-3"><p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Stage 1 batch</p></div>
          <div className="mt-3 flex items-center gap-2 flex-wrap min-w-0">
<h1 className="font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-stage-one-batch">Start automatic Stage 1</h1>
<HelpTooltip ariaLabel="More info about automatic stage 1">Choose one records date range and selected Ohio Custodians. One confirmed start durably schedules eligible items; the background worker later prepares, refreshes, and queues Gmail drafts.</HelpTooltip>
</div>

        </div>

        <section className="mt-8 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="text-xs font-semibold">Records start date<Input type="date" value={recordsStartDate} onChange={(event) => { setRecordsStartDate(event.target.value); invalidatePreview(); }} className="mt-2 h-11" data-testid="input-stage-one-start-date" /></label>
            <label className="text-xs font-semibold">Records end date<Input type="date" value={recordsEndDate} onChange={(event) => { setRecordsEndDate(event.target.value); invalidatePreview(); }} className="mt-2 h-11" data-testid="input-stage-one-end-date" /></label>
          </div>
          {formError && <p className="mt-3 flex items-center gap-2 text-xs text-destructive" data-testid="error-stage-one-batch-form"><AlertCircle size={14} />{formError}</p>}
        </section>

        <section className="mt-5 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-7">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="relative w-full sm:max-w-[390px]"><Search size={15} className="pointer-events-none absolute left-3.5 top-3.5 text-[#666666]" /><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search selected custodians" className="h-11 pl-10" data-testid="input-search-stage-one-entities" /></div>
            <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={selectAllShown} disabled={shownEligibleIds.length === 0} data-testid="button-select-all-stage-one">Select all shown</Button><Button type="button" variant="ghost" onClick={clearSelection} disabled={selectedIds.size === 0} data-testid="button-clear-stage-one">Clear selection</Button></div>
          </div>
          <p className="mt-4 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]"><span data-testid="text-stage-one-selection-count">{selectedIds.size}</span> selected</p>

          <div className="mt-4 overflow-hidden rounded-md border border-[#DDDDDD]">
            {isLoading ? <p className="p-6 text-sm text-[#666666]">Loading custodians…</p> : isError ? (
              <div className="p-6"><p className="text-sm text-destructive">The Custodian directory could not be loaded.</p><Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()}>Try again</Button></div>
            ) : filteredEntities.length === 0 ? <p className="p-6 text-sm text-[#666666]">No custodians match this search.</p> : (
              <div className="divide-y divide-border">
                {filteredEntities.map((entity) => {
                  const eligible = isEligibleOhioBatchEntity(entity);
                  return (
                    <label key={entity.id} className="grid cursor-pointer gap-2 px-4 py-4 hover:bg-[#F5F5F5] sm:grid-cols-[24px_1fr_1fr] sm:items-center" data-testid={`row-stage-one-entity-${entity.id}`}>
                      <input type="checkbox" checked={selectedIds.has(entity.id)} onChange={() => toggleEntity(entity)} className="h-4 w-4 accent-primary" aria-label={`Select ${entity.officialName}`} />
                      <div><p className="text-sm font-semibold">{entity.officialName}</p><p className="mt-1 text-xs text-[#666666]">{formatPublicEntityLocation(entity)}</p></div>
                      <p className={`text-xs ${eligible ? 'text-[#111111]/75' : 'italic text-[#666666]'}`}>{publicEntityBatchChannel(entity)}</p>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {batchError && <p className="mt-4 flex items-center gap-2 text-sm text-destructive" data-testid="error-stage-one-batch-api"><AlertCircle size={15} />{serverErrorMessage(batchError) ?? 'The batch could not be processed. Review the selection and try again.'}</p>}
          <div className="mt-5 flex justify-end"><Button onClick={previewBatch} disabled={previewMutation.isPending} className="gap-2" data-testid="button-preview-stage-one-batch">{previewMutation.isPending ? <LoaderCircle size={15} className="animate-spin" /> : <Check size={15} />}{previewMutation.isPending ? 'Preparing preview…' : 'Review selected start'}</Button></div>
        </section>

        {preview && <PreviewView preview={preview} isCreating={createMutation.isPending} onConfirm={createBatch} />}
        <div className="mt-6 flex justify-end"><Button variant="ghost" onClick={() => setLocation('/records-requests')}>Cancel</Button></div>
      </div>
    </div>
  );
}