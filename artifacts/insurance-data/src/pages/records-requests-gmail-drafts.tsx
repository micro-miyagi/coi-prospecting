import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { AlertCircle, ArrowLeft, CheckCircle2, LoaderCircle, MailPlus, RefreshCw, Search, ShieldCheck, ListPlus } from 'lucide-react';
import { StageOneGmailSendQueueStatus } from '@/components/gmail-send-queue-status';
import { useQueryClient } from '@tanstack/react-query';
import {
  getListRecordsRequestsQueryKey,
  useApproveRecordsRequestGmailDraft,
  useCreateOrUpdateRecordsRequestGmailDraft,
  useListRecordsRequests,
  usePreviewStageOneGmailSends,
  useQueueStageOneGmailSends,
  useGetStageOneGmailReplyScan,
  useQueueStageOneGmailReplyScan,
  getGetStageOneGmailReplyScanQueryKey,
} from '@workspace/api-client-react';
import type { RecordsRequest } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { HelpTooltip } from '@/components/help-tooltip';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  gmailDraftApprovalIneligibilityReason,
  gmailDraftQueueIneligibilityReason,
  getEligibleSelectedRequests,
  hasGmailDraftBatchItems,
  isValidRecipientEmail,
  retainEligibleSelection,
  runGmailDraftApprovalBatch,
  runGmailDraftBatch,
} from '@/lib/gmail-draft-batch';

type WorkflowMode = 'create' | 'approve' | 'queue';

function isEligibleForBatchDraft(request: RecordsRequest) {
  if (request.stage !== 'Stage 1') return false;
  if (request.status !== 'Draft' && request.status !== 'Ready to send') return false;
  if (!isValidRecipientEmail(request.recipientEmail)) return false;
  if (request.dateSent) return false;
  if (request.gmailDraftId) return false;
  return true;
}

export default function RecordsRequestsGmailDrafts() {
  const queryClient = useQueryClient();
  const { data: requests, isLoading, isError, refetch } = useListRecordsRequests();
  const mutation = useCreateOrUpdateRecordsRequestGmailDraft();
  const approveMutation = useApproveRecordsRequestGmailDraft();
  const previewMutation = usePreviewStageOneGmailSends();
  const queueMutation = useQueueStageOneGmailSends();
  const replyScan = useGetStageOneGmailReplyScan({
    query: {
      queryKey: getGetStageOneGmailReplyScanQueryKey(),
      refetchInterval: 10_000,
    },
  });
  const replyScanMutation = useQueueStageOneGmailReplyScan();
  const [queuePreviewData, setQueuePreviewData] = useState<import('@workspace/api-client-react').StageOneGmailSendPreview | null>(null);

  const [workflowMode, setWorkflowMode] = useState<WorkflowMode>('create');
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [showReplyScanConfirmation, setShowReplyScanConfirmation] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const processingGuard = useRef(false);
  const [progress, setProgress] = useState<{
    mode: WorkflowMode;
    total: number;
    current: number;
    successes: number;
    failures: Array<{ request: RecordsRequest; error: string }>;
    isComplete: boolean;
  } | null>(null);

  const eligibleRequests = useMemo(() => {
    return (requests ?? []).filter((request) => {
      if (workflowMode === 'create') return isEligibleForBatchDraft(request);
      if (workflowMode === 'approve') return gmailDraftApprovalIneligibilityReason(request) === null;
      if (workflowMode === 'queue') return gmailDraftQueueIneligibilityReason(request) === null;
      return false;
    });
  }, [requests, workflowMode]);
  const eligibleRequestIds = useMemo(
    () => new Set(eligibleRequests.map((request) => request.id)),
    [eligibleRequests],
  );

  useEffect(() => {
    setSelectedIds((current) => retainEligibleSelection(current, eligibleRequestIds));
  }, [eligibleRequestIds]);

  const filteredRequests = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const candidates = workflowMode === 'create' ? eligibleRequests : (requests ?? []);
    return candidates.filter(req =>
      `${req.shortTitle} ${req.publicEntity.officialName} ${req.recipientEmail}`.toLowerCase().includes(needle)
    );
  }, [eligibleRequests, query, requests, workflowMode]);

  const switchWorkflow = (mode: WorkflowMode) => {
    if (isProcessing || mode === workflowMode) return;
    setWorkflowMode(mode);
    setSelectedIds(new Set());
    setProgress(null);
    setShowConfirmation(false);
  };

  const toggleSelection = (id: string) => {
    setSelectedIds(curr => {
      const next = new Set(curr);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setProgress(null);
    setShowConfirmation(false);
  };

  const selectAll = () => {
    setSelectedIds(curr => {
      const next = new Set(curr);
      filteredRequests.forEach((request) => {
        if (workflowMode === 'create') {
          if (isEligibleForBatchDraft(request)) next.add(request.id);
        } else if (workflowMode === 'approve') {
          if (gmailDraftApprovalIneligibilityReason(request) === null) next.add(request.id);
        } else if (workflowMode === 'queue') {
          if (gmailDraftQueueIneligibilityReason(request) === null) next.add(request.id);
        }
      });
      return next;
    });
    setProgress(null);
    setShowConfirmation(false);
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
    setProgress(null);
    setShowConfirmation(false);
  };

  const selectedRequests = useMemo(() => {
    return getEligibleSelectedRequests(eligibleRequests, selectedIds);
  }, [eligibleRequests, selectedIds]);
  const selectedCount = selectedRequests.length;

  const exampleRequest = selectedRequests.length > 0
    ? selectedRequests[0]
    : workflowMode === 'create' && filteredRequests.length > 0
      ? filteredRequests[0]
      : null;
  const workflowDetails = {
    create: {
      name: 'Create drafts',
      summary: 'Choose Requests and create unsent Gmail drafts.',
      help: 'Only unsent Stage 1 Requests with a valid recipient and no existing Gmail draft can be selected.',
      notice: 'Drafts are saved in Gmail. Nothing is sent.',
      empty: query.trim() ? 'No Requests match this search.' : 'No Requests are ready for a new draft.',
      action: 'Create',
    },
    approve: {
      name: 'Approve drafts',
      summary: 'Review saved drafts and mark them ready to send.',
      help: 'A Request can be selected after its Gmail draft exists and while it still needs approval. The reason appears on any unavailable Request.',
      notice: 'Approval updates the saved drafts and marks the Requests Ready to send. Nothing is sent.',
      empty: 'No Requests match this search.',
      action: 'Approve',
    },
    queue: {
      name: 'Send queue',
      summary: 'Add approved drafts to controlled sending.',
      help: 'Only approved, unsent Stage 1 Requests with an existing Gmail draft can be selected. Sending follows the visible queue status and limits.',
      notice: 'Queued drafts can send any day at any hour when the queue is running, subject to the daily limit.',
      empty: 'No Requests match this search.',
      action: 'Queue',
    },
  }[workflowMode];

  const processBatch = async (requestsToProcess: RecordsRequest[], mode: WorkflowMode) => {
    if (processingGuard.current) return;
    if (!hasGmailDraftBatchItems(requestsToProcess)) {
      setSelectedIds(new Set());
      setShowConfirmation(false);
      setProgress(null);
      return;
    }
    processingGuard.current = true;
    setIsProcessing(true);
    setProgress({
      mode,
      total: requestsToProcess.length,
      current: 0,
      successes: 0,
      failures: [],
      isComplete: false,
    });

    const runBatch = mode === 'create' ? runGmailDraftBatch : runGmailDraftApprovalBatch;
    const result = await runBatch(
      requestsToProcess,
      mode === 'create'
        ? async (request) => {
            await mutation.mutateAsync({
              id: request.id,
              data: { createOnly: true },
            });
          }
        : async (request) => {
            await approveMutation.mutateAsync({ id: request.id });
          },
      (snapshot) => {
        setSelectedIds(curr => {
          const next = new Set(curr);
          snapshot.successes.forEach((request) => next.delete(request.id));
          return next;
        });
        setProgress({
          mode,
          total: snapshot.total,
          current: snapshot.completed,
          successes: snapshot.successes.length,
          failures: snapshot.failures,
          isComplete: false,
        });
      },
    );

    try {
      await queryClient.invalidateQueries({ queryKey: getListRecordsRequestsQueryKey() });
      setProgress({
        mode,
        total: result.total,
        current: result.completed,
        successes: result.successes.length,
        failures: result.failures,
        isComplete: true,
      });
    } finally {
      processingGuard.current = false;
      setIsProcessing(false);
    }
  };

  const startBatch = () => {
    if (processingGuard.current) return;
    const currentSelectedRequests = getEligibleSelectedRequests(
      eligibleRequests,
      selectedIds,
    );
    if (!hasGmailDraftBatchItems(currentSelectedRequests)) {
      setSelectedIds(new Set());
      setShowConfirmation(false);
      setProgress(null);
      return;
    }
    setShowConfirmation(false);
    
    if (workflowMode === 'queue') {
      processingGuard.current = true;
      setIsProcessing(true);
      queueMutation.mutate({ data: { requestIds: Array.from(selectedIds), confirmed: true } }, {
        onSuccess: (data) => {
          setSelectedIds(new Set());
          queryClient.invalidateQueries({ queryKey: getListRecordsRequestsQueryKey() });
          setProgress({
            mode: 'queue',
            total: currentSelectedRequests.length,
            current: currentSelectedRequests.length,
            successes: data.createdCount,
            failures: [],
            isComplete: true,
          });
        },
        onError: (error) => {
          setProgress({
            mode: 'queue',
            total: currentSelectedRequests.length,
            current: currentSelectedRequests.length,
            successes: 0,
            failures: [{ request: currentSelectedRequests[0], error: "Failed to add to queue" }],
            isComplete: true,
          });
        },
        onSettled: () => {
          processingGuard.current = false;
          setIsProcessing(false);
        }
      });
    } else {
      void processBatch(currentSelectedRequests, workflowMode);
    }
  };
  const retryFailed = () => {
    if (progress && progress.failures.length > 0) {
      if (progress.mode === 'queue') {
        const requests = progress.failures.map(f => f.request);
        processingGuard.current = true;
        setIsProcessing(true);
        queueMutation.mutate({ data: { requestIds: requests.map(r => r.id), confirmed: true } }, {
          onSuccess: (data) => {
            setSelectedIds(new Set());
            queryClient.invalidateQueries({ queryKey: getListRecordsRequestsQueryKey() });
            setProgress({
              mode: 'queue',
              total: requests.length,
              current: requests.length,
              successes: data.createdCount,
              failures: [],
              isComplete: true,
            });
          },
          onError: () => {
            setProgress({
              mode: 'queue',
              total: requests.length,
              current: requests.length,
              successes: 0,
              failures: [{ request: requests[0], error: "Failed to add to queue" }],
              isComplete: true,
            });
          },
          onSettled: () => {
            processingGuard.current = false;
            setIsProcessing(false);
          }
        });
      } else {
        void processBatch(progress.failures.map(f => f.request), progress.mode);
      }
    }
  };

  return (
    <div>
      <div>
        <Link href="/records-requests" className="inline-flex items-center gap-2 text-xs text-[#666666] hover:text-[#111111]" data-testid="link-back-gmail-drafts"><ArrowLeft size={14} /> Back to requests</Link>
        <div className="mt-7">
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Outgoing email</p>
          <h1 className="mt-3 font-sans text-[24px] font-semibold text-[#111111]" data-testid="heading-gmail-drafts">Stage 1 Gmail drafts</h1>
          <p className="mt-2 max-w-[680px] text-[14px] text-[#666666]">Create, approve, and queue email for Stage 1 Requests.</p>
          <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 border-y border-[#DDDDDD] py-3">
            <Button
              type="button"
              variant="outline"
              className="gap-2"
              disabled={Boolean(replyScan.data?.activeJob) || replyScanMutation.isPending}
              onClick={() => setShowReplyScanConfirmation(true)}
              data-testid="button-check-stage-one-replies"
            >
              {replyScan.data?.activeJob || replyScanMutation.isPending
                ? <LoaderCircle size={15} className="animate-spin" />
                : <RefreshCw size={15} />}
              {replyScan.data?.activeJob ? 'Checking replies…' : 'Check replies'}
            </Button>
            <p className="text-xs text-[#666666]" data-testid="text-last-successful-reply-scan">
              Last checked: {replyScan.data?.lastSuccessfulScanAt
                ? new Intl.DateTimeFormat('en-US', {
                    month: 'short', day: 'numeric', year: 'numeric',
                    hour: 'numeric', minute: '2-digit',
                  }).format(new Date(replyScan.data.lastSuccessfulScanAt))
                : 'Never'}
            </p>
            <HelpTooltip ariaLabel="More info about checking replies">
              Check Gmail for new Stage 1 replies. Exact matches are imported automatically; ambiguous replies and intake problems go to the Review Queue. No email is sent.
            </HelpTooltip>
            {replyScanMutation.isError && (
              <p className="w-full text-xs text-destructive" data-testid="error-queue-reply-scan">
                A reply scan is already active or could not be queued. Refresh and try again.
              </p>
            )}
          </div>
          <div className="mt-6 inline-grid w-full grid-cols-3 rounded-md border border-[#DDDDDD] bg-muted/25 p-1 sm:w-auto" aria-label="Gmail draft workflow">
            <Button
              type="button"
              size="sm"
              variant={workflowMode === 'create' ? 'default' : 'ghost'}
              onClick={() => switchWorkflow('create')}
              disabled={isProcessing}
              data-testid="button-workflow-create-drafts"
            >
              Create drafts
            </Button>
            <Button
              type="button"
              size="sm"
              variant={workflowMode === 'approve' ? 'default' : 'ghost'}
              onClick={() => switchWorkflow('approve')}
              disabled={isProcessing}
              data-testid="button-workflow-approve-drafts"
            >
              Approve drafts
            </Button>
            <Button
              type="button"
              size="sm"
              variant={workflowMode === 'queue' ? 'default' : 'ghost'}
              onClick={() => switchWorkflow('queue')}
              disabled={isProcessing}
              data-testid="button-workflow-queue-drafts"
            >
              Send queue
            </Button>
          </div>
        </div>

        {workflowMode === 'queue' && (
          <div className="mt-6">
            <StageOneGmailSendQueueStatus />
          </div>
        )}

        <div className={`${workflowMode === 'queue' ? 'mt-0' : 'mt-6'} grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]`}>
          <section className="flex flex-col gap-4 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-1">
                  <h2 className="text-[18px] font-semibold text-[#111111]" data-testid="heading-gmail-workflow">{workflowDetails.name}</h2>
                  <HelpTooltip ariaLabel={`More info about ${workflowDetails.name}`}>
                    {workflowDetails.help}
                  </HelpTooltip>
                </div>
                <p className="text-sm text-[#666666]" data-testid="text-gmail-workflow-summary">{workflowDetails.summary}</p>
              </div>
              <p className="shrink-0 pt-3 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]"><span data-testid="text-drafts-selection-count">{selectedCount}</span> selected</p>
            </div>
            <div className="flex flex-col justify-between gap-3 border-t border-[#DDDDDD] pt-4 sm:flex-row sm:items-center">
              <div className="relative w-full sm:max-w-[320px]"><Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-[#666666]" /><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search Requests" className="h-10 pl-10" data-testid="input-search-draft-requests" disabled={isProcessing} /></div>
              <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={selectAll} disabled={filteredRequests.length === 0 || isProcessing} data-testid="button-select-all-drafts">Select shown</Button><Button type="button" variant="ghost" onClick={clearSelection} disabled={selectedCount === 0 || isProcessing} data-testid="button-clear-drafts">Clear</Button></div>
            </div>

            <div className="overflow-hidden rounded-md border border-[#DDDDDD]">
              {isLoading ? <p className="p-6 text-sm text-[#666666]">Loading eligible requests…</p> : isError ? (
                <div className="p-6"><p className="text-sm text-destructive">Could not load requests.</p><Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()}>Try again</Button></div>
               ) : filteredRequests.length === 0 ? <p className="p-6 text-sm text-[#666666]">{workflowDetails.empty}</p> : (
                <div className="max-h-[500px] overflow-y-auto divide-y divide-border quiet-scrollbar">
                  {filteredRequests.map((request) => {
                    let rowReason = null;
                    if (workflowMode === 'approve') rowReason = gmailDraftApprovalIneligibilityReason(request);
                    else if (workflowMode === 'queue') rowReason = gmailDraftQueueIneligibilityReason(request);
                    const disabled = isProcessing || rowReason !== null;
                    return (
                    <label key={request.id} className={`group grid gap-2 px-4 py-3.5 sm:grid-cols-[24px_1fr_1fr] sm:items-center ${disabled ? 'cursor-not-allowed bg-muted/20 opacity-65' : 'cursor-pointer hover:bg-[#F5F5F5]'}`} data-testid={`row-draft-request-${request.id}`}>
                      <input type="checkbox" checked={selectedIds.has(request.id)} onChange={() => toggleSelection(request.id)} disabled={disabled} className="h-4 w-4 accent-primary" aria-label={`Select ${request.shortTitle}`} data-testid={`checkbox-draft-request-${request.id}`} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">Subject: {request.id} — {request.shortTitle}</p>
                        <p className="mt-1 truncate text-xs text-[#666666]">{request.publicEntity.officialName}</p>
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-xs text-[#111111]/80">To: {request.recipientEmail}</p>
                        <p className="mt-1 truncate font-sans text-[10px] text-[#666666]" data-testid={`status-draft-request-${request.id}`}>{rowReason ?? request.status}</p>
                      </div>
                    </label>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          <div className="flex flex-col gap-6">
            <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-6">
              <h2 className="text-[18px] font-semibold text-[#111111]">Next action</h2>
              <div className="mt-3 rounded-md border border-[#DDDDDD] bg-muted/20 px-4 py-3 text-sm text-[#111111]" data-testid="text-gmail-workflow-notice">
                {workflowDetails.notice}
              </div>

              <div className="mt-5">
                <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Email preview</p>
                {exampleRequest ? (
                  <div className="mt-3 space-y-4 rounded-md border border-[#DDDDDD] bg-muted/25 p-4 text-sm">
                    <div>
                      <span className="font-sans text-[10px] uppercase text-[#666666]">To: </span>
                      <span className="text-[#111111]">{exampleRequest.recipientEmail}</span>
                    </div>
                    <div>
                      <span className="font-sans text-[10px] uppercase text-[#666666]">Subject: </span>
                      <span className="text-[#111111]">{exampleRequest.id} — {exampleRequest.shortTitle}</span>
                    </div>
                    <div className="border-t border-[#DDDDDD]/50 pt-3">
                      <pre className="whitespace-pre-wrap font-sans text-xs leading-5 text-[#111111]/80" data-testid="text-drafts-request-example">{exampleRequest.requestText}</pre>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 rounded-md border border-dashed border-[#DDDDDD] p-4 text-center text-sm text-[#666666]">
                    Select a request to preview the complete email.
                  </div>
                )}
              </div>

              <div className="mt-6 border-t border-[#DDDDDD] pt-5">
                {!progress ? (
                    <Button
                    className="w-full gap-2"
                    disabled={selectedCount === 0 || isProcessing}
                    onClick={() => {
                      if (workflowMode === 'queue') {
                        previewMutation.mutate({ data: { requestIds: Array.from(selectedIds) } }, {
                          onSuccess: (data) => {
                            setQueuePreviewData(data);
                            setShowConfirmation(true);
                          }
                        });
                      } else {
                        setShowConfirmation(true);
                      }
                    }}
                    data-testid={workflowMode === 'create' ? 'button-create-drafts-batch' : workflowMode === 'approve' ? 'button-approve-drafts-batch' : 'button-queue-drafts-batch'}
                  >
                    {workflowMode === 'create' ? <MailPlus size={16} /> : workflowMode === 'approve' ? <ShieldCheck size={16} /> : <ListPlus size={16} />}
                    {previewMutation.isPending ? 'Loading preview…' : workflowDetails.action} {selectedCount} {selectedCount === 1 ? 'draft' : 'drafts'}
                  </Button>
                ) : (
                  <div className="space-y-4" data-testid="drafts-batch-progress">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-semibold">
                        {progress.isComplete ? 'Processing complete' : progress.mode === 'create' ? 'Creating drafts…' : progress.mode === 'approve' ? 'Approving drafts…' : 'Queueing drafts…'}
                      </span>
                      <span className="font-sans text-xs text-[#666666]">
                        {progress.current} / {progress.total}
                      </span>
                    </div>
                    <Progress value={(progress.current / progress.total) * 100} className="h-2" />

                    {progress.isComplete && (
                      <div className="grid gap-2">
                        <div className="flex items-center gap-2 text-sm text-chart-3">
                          <CheckCircle2 size={16} />
                          {progress.successes} {progress.mode === 'create' ? 'created' : progress.mode === 'approve' ? 'approved' : 'queued'} successfully
                        </div>
                        {progress.failures.length > 0 && (
                          <div className="flex flex-col gap-3 rounded-md border border-destructive/20 bg-destructive/5 p-3">
                            <div className="flex items-center gap-2 text-sm font-semibold text-destructive">
                              <AlertCircle size={16} />
                              {progress.failures.length} failed
                            </div>
                            <div className="max-h-32 overflow-y-auto text-xs text-destructive quiet-scrollbar">
                              {progress.failures.map((f, i) => (
                                <div key={i} className="mt-1">
                                  <span className="font-sans">{f.request.id}:</span> {f.error}
                                </div>
                              ))}
                            </div>
                            <Button
                              variant="outline"
                              size="sm"
                              className="mt-2 w-full gap-2 border-destructive/30 text-destructive hover:bg-destructive/10"
                              onClick={retryFailed}
                              disabled={isProcessing}
                              data-testid={progress.mode === 'create' ? 'button-retry-failed-drafts' : progress.mode === 'approve' ? 'button-retry-failed-approvals' : 'button-retry-failed-queue'}
                            >
                              {isProcessing ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                              Retry failed
                            </Button>
                          </div>
                        )}

                        {progress.failures.length === 0 && (
                          <Button
                            variant="outline"
                            className="mt-3 w-full"
                            onClick={() => setProgress(null)}
                          >
                            Dismiss
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      </div>
      <AlertDialog open={showConfirmation && selectedCount > 0} onOpenChange={setShowConfirmation}>
        <AlertDialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto" data-testid="dialog-confirm-gmail-drafts">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {workflowMode === 'create'
                ? `Create ${selectedCount} unsent Gmail ${selectedCount === 1 ? 'draft' : 'drafts'}?`
                : workflowMode === 'approve' 
                  ? 'Approve these drafts?' 
                  : `Add ${selectedCount} ${selectedCount === 1 ? 'draft' : 'drafts'} to send queue?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {workflowMode === 'create'
                ? 'Each request will be processed one at a time. Drafts will be saved in Gmail, but no email will be sent and no request will be marked sent.'
                : workflowMode === 'approve'
                  ? 'This will update the saved Gmail drafts and mark the requests Ready to send. No emails will be sent.'
                  : 'This adds the requests to the send queue. When the queue is running, eligible emails can send any day at any hour while respecting daily limits and minimum spacing.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-48 overflow-y-auto rounded-md border border-[#DDDDDD] bg-muted/25 p-3" data-testid="list-confirm-gmail-drafts">
            <p className="mb-2 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]" data-testid="text-confirm-selection-count">{selectedCount} selected</p>
            <div className="space-y-2">
              {workflowMode === 'queue' && queuePreviewData ? (
                queuePreviewData.items.map((item) => (
                  <div key={item.requestId} className="rounded border border-[#DDDDDD] bg-background/60 p-3 text-xs leading-5" data-testid={`item-confirm-gmail-queue-${item.requestId}`}>
                    <p className="font-semibold">{item.publicEntityName}</p>
                    <p className="font-sans text-[10px] text-[#666666]">Request ID: {item.requestId}</p>
                    <p className="mt-2 font-medium">To: {item.to}</p>
                    <p className="break-words text-[#666666]">Subject: {item.subject}</p>
                    <pre className="mt-2 whitespace-pre-wrap border-t border-[#DDDDDD]/60 pt-2 font-sans text-xs text-[#111111]/80">{item.body}</pre>
                  </div>
                ))
              ) : (
                selectedRequests.map((request) => (
                  <div key={request.id} className="rounded border border-[#DDDDDD] bg-background/60 p-3 text-xs leading-5" data-testid={`item-confirm-gmail-draft-${request.id}`}>
                    <p className="font-semibold">{request.publicEntity.officialName}</p>
                    <p className="font-sans text-[10px] text-[#666666]">Request ID: {request.id}</p>
                    <p className="mt-2 font-medium">To: {request.recipientEmail}</p>
                    <p className="break-words text-[#666666]">Subject: {request.id} — {request.shortTitle}</p>
                    <pre className="mt-2 whitespace-pre-wrap border-t border-[#DDDDDD]/60 pt-2 font-sans text-xs text-[#111111]/80">{request.requestText}</pre>
                  </div>
                ))
              )}
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isProcessing} data-testid="button-cancel-gmail-drafts">Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={isProcessing} onClick={startBatch} data-testid="button-confirm-gmail-drafts">
              {workflowMode === 'create' ? 'Create drafts — do not send' : workflowMode === 'approve' ? 'Approve drafts — do not send' : 'Queue drafts'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={showReplyScanConfirmation} onOpenChange={setShowReplyScanConfirmation}>
        <AlertDialogContent data-testid="dialog-confirm-reply-scan">
          <AlertDialogHeader>
            <AlertDialogTitle>Check Gmail for new Stage 1 replies?</AlertDialogTitle>
            <AlertDialogDescription>
              This queues one recovery scan. Exact matches are imported automatically; ambiguous replies and intake problems are added to the Review Queue. No email is sent.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={replyScanMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={replyScanMutation.isPending}
              onClick={() => {
                replyScanMutation.mutate({ data: { confirmed: true } }, {
                  onSuccess: () => {
                    setShowReplyScanConfirmation(false);
                    queryClient.invalidateQueries({
                      queryKey: getGetStageOneGmailReplyScanQueryKey(),
                    });
                  },
                });
              }}
              data-testid="button-confirm-reply-scan"
            >
              Queue reply scan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
