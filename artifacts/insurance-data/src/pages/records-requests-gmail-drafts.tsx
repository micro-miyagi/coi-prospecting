import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { AlertCircle, ArrowLeft, CheckCircle2, LoaderCircle, MailPlus, RefreshCw, Search } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getListRecordsRequestsQueryKey,
  useCreateOrUpdateRecordsRequestGmailDraft,
  useListRecordsRequests,
} from '@workspace/api-client-react';
import type { RecordsRequest } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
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
  getEligibleSelectedRequests,
  hasGmailDraftBatchItems,
  isValidRecipientEmail,
  retainEligibleSelection,
  runGmailDraftBatch,
} from '@/lib/gmail-draft-batch';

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

  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showConfirmation, setShowConfirmation] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<{
    total: number;
    current: number;
    successes: number;
    failures: Array<{ request: RecordsRequest; error: string }>;
    isComplete: boolean;
  } | null>(null);

  const eligibleRequests = useMemo(() => {
    return (requests ?? []).filter(isEligibleForBatchDraft);
  }, [requests]);
  const eligibleRequestIds = useMemo(
    () => new Set(eligibleRequests.map((request) => request.id)),
    [eligibleRequests],
  );

  useEffect(() => {
    setSelectedIds((current) => retainEligibleSelection(current, eligibleRequestIds));
  }, [eligibleRequestIds]);

  const filteredRequests = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return eligibleRequests.filter(req =>
      `${req.shortTitle} ${req.publicEntity.officialName} ${req.recipientEmail}`.toLowerCase().includes(needle)
    );
  }, [eligibleRequests, query]);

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
      filteredRequests.forEach(r => next.add(r.id));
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

  const exampleRequest = selectedRequests.length > 0 ? selectedRequests[0] : (filteredRequests.length > 0 ? filteredRequests[0] : null);

  const processBatch = async (requestsToProcess: RecordsRequest[]) => {
    if (!hasGmailDraftBatchItems(requestsToProcess)) {
      setSelectedIds(new Set());
      setShowConfirmation(false);
      setProgress(null);
      return;
    }
    setIsProcessing(true);
    setProgress({
      total: requestsToProcess.length,
      current: 0,
      successes: 0,
      failures: [],
      isComplete: false,
    });

    const result = await runGmailDraftBatch(
      requestsToProcess,
      async (request) => {
        await mutation.mutateAsync({
          id: request.id,
          data: { createOnly: true },
        });
      },
      (snapshot) => {
        setSelectedIds(curr => {
          const next = new Set(curr);
          snapshot.successes.forEach((request) => next.delete(request.id));
          return next;
        });
        setProgress({
          total: snapshot.total,
          current: snapshot.completed,
          successes: snapshot.successes.length,
          failures: snapshot.failures,
          isComplete: false,
        });
      },
    );

    await queryClient.invalidateQueries({ queryKey: getListRecordsRequestsQueryKey() });
    setIsProcessing(false);
    setProgress({
      total: result.total,
      current: result.completed,
      successes: result.successes.length,
      failures: result.failures,
      isComplete: true,
    });
  };

  const startBatch = () => {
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
    void processBatch(currentSelectedRequests);
  };
  const retryFailed = () => {
    if (progress && progress.failures.length > 0) {
      void processBatch(progress.failures.map(f => f.request));
    }
  };

  return (
    <div className="app-grid min-h-[100dvh]">
      <div className="mx-auto max-w-[1180px] px-5 py-8 sm:px-8 lg:px-12 lg:py-11">
        <Link href="/records-requests" className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground" data-testid="link-back-gmail-drafts"><ArrowLeft size={14} /> Back to requests</Link>
        <div className="mt-8">
          <div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg border border-accent/55 bg-accent/20 text-primary"><MailPlus size={18} /></span><p className="font-mono text-[10px] uppercase tracking-[0.17em] text-primary/70">Outgoing email</p></div>
          <h1 className="mt-3 font-serif text-[clamp(2.2rem,5vw,3.5rem)] leading-none tracking-[-0.05em]" data-testid="heading-gmail-drafts">Create Gmail drafts</h1>
          <p className="mt-3 max-w-[680px] text-sm leading-6 text-muted-foreground">Select eligible Stage 1 requests to generate unsent Gmail drafts. No emails will be sent during this process.</p>
        </div>

        <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_420px]">
          <section className="flex flex-col gap-5 rounded-lg border border-border bg-card p-5 shadow-xs sm:p-7">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div className="relative w-full sm:max-w-[320px]"><Search size={16} className="pointer-events-none absolute left-3.5 top-3 text-muted-foreground" /><Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search requests" className="h-10 pl-10" data-testid="input-search-draft-requests" disabled={isProcessing} /></div>
              <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={selectAll} disabled={filteredRequests.length === 0 || isProcessing} data-testid="button-select-all-drafts">Select all shown</Button><Button type="button" variant="ghost" onClick={clearSelection} disabled={selectedCount === 0 || isProcessing} data-testid="button-clear-drafts">Clear selection</Button></div>
            </div>
            <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground"><span data-testid="text-drafts-selection-count">{selectedCount}</span> selected</p>

            <div className="overflow-hidden rounded-md border border-border">
              {isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading eligible requests…</p> : isError ? (
                <div className="p-6"><p className="text-sm text-destructive">Could not load requests.</p><Button variant="outline" size="sm" className="mt-3" onClick={() => refetch()}>Try again</Button></div>
              ) : filteredRequests.length === 0 ? <p className="p-6 text-sm text-muted-foreground">No eligible requests match this search.</p> : (
                <div className="max-h-[500px] overflow-y-auto divide-y divide-border quiet-scrollbar">
                  {filteredRequests.map((request) => (
                    <label key={request.id} className="group grid cursor-pointer gap-2 px-4 py-4 hover:bg-accent/8 sm:grid-cols-[24px_1fr_1fr] sm:items-center" data-testid={`row-draft-request-${request.id}`}>
                      <input type="checkbox" checked={selectedIds.has(request.id)} onChange={() => toggleSelection(request.id)} disabled={isProcessing} className="h-4 w-4 accent-primary" aria-label={`Select ${request.shortTitle}`} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">Subject: {request.id} — {request.shortTitle}</p>
                        <p className="mt-1 truncate text-xs text-muted-foreground">{request.publicEntity.officialName}</p>
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-xs text-foreground/80">To: {request.recipientEmail}</p>
                        <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{request.status}</p>
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </section>

          <div className="flex flex-col gap-6">
            <section className="rounded-lg border border-primary/20 bg-card p-5 shadow-xs sm:p-7">
              <div className="rounded-md border border-chart-2/40 bg-chart-2/10 px-4 py-3 text-sm text-foreground">
                <span className="font-semibold text-chart-2">Important:</span> Drafts will be saved in your Gmail account. <span className="font-semibold underline underline-offset-2">Nothing will be sent.</span>
              </div>

              <div className="mt-6">
                <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Email Preview</p>
                {exampleRequest ? (
                  <div className="mt-3 space-y-4 rounded-md border border-border bg-muted/25 p-4 text-sm">
                    <div>
                      <span className="font-mono text-[10px] uppercase text-muted-foreground">To: </span>
                      <span className="text-foreground">{exampleRequest.recipientEmail}</span>
                    </div>
                    <div>
                      <span className="font-mono text-[10px] uppercase text-muted-foreground">Subject: </span>
                      <span className="text-foreground">{exampleRequest.id} — {exampleRequest.shortTitle}</span>
                    </div>
                    <div className="border-t border-border/50 pt-3">
                      <pre className="whitespace-pre-wrap font-sans text-xs leading-5 text-foreground/80" data-testid="text-drafts-request-example">{exampleRequest.requestText}</pre>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
                    Select a request to preview the draft.
                  </div>
                )}
              </div>

              <div className="mt-6 border-t border-border pt-5">
                {!progress ? (
                  <Button
                    className="w-full gap-2"
                    disabled={selectedCount === 0 || isProcessing}
                    onClick={() => setShowConfirmation(true)}
                    data-testid="button-create-drafts-batch"
                  >
                    <MailPlus size={16} />
                    Create {selectedCount} {selectedCount === 1 ? 'draft' : 'drafts'}
                  </Button>
                ) : (
                  <div className="space-y-4" data-testid="drafts-batch-progress">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-semibold">
                        {progress.isComplete ? 'Processing complete' : 'Creating drafts…'}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {progress.current} / {progress.total}
                      </span>
                    </div>
                    <Progress value={(progress.current / progress.total) * 100} className="h-2" />

                    {progress.isComplete && (
                      <div className="grid gap-2">
                        <div className="flex items-center gap-2 text-sm text-chart-3">
                          <CheckCircle2 size={16} />
                          {progress.successes} created successfully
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
                                  <span className="font-mono">{f.request.id}:</span> {f.error}
                                </div>
                              ))}
                            </div>
                            <Button
                              variant="outline"
                              size="sm"
                              className="mt-2 w-full gap-2 border-destructive/30 text-destructive hover:bg-destructive/10"
                              onClick={retryFailed}
                              disabled={isProcessing}
                              data-testid="button-retry-failed-drafts"
                            >
                              {isProcessing ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                              Retry Failed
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
        <AlertDialogContent data-testid="dialog-confirm-gmail-drafts">
          <AlertDialogHeader>
            <AlertDialogTitle>Create {selectedCount} unsent Gmail {selectedCount === 1 ? 'draft' : 'drafts'}?</AlertDialogTitle>
            <AlertDialogDescription>
              Each request will be processed one at a time. Drafts will be saved in Gmail, but no email will be sent and no request will be marked sent.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-48 overflow-y-auto rounded-md border border-border bg-muted/25 p-3" data-testid="list-confirm-gmail-drafts">
            <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Selected requests</p>
            <div className="space-y-2">
              {selectedRequests.map((request) => (
                <div key={request.id} className="text-xs leading-5" data-testid={`item-confirm-gmail-draft-${request.id}`}>
                  <p className="font-medium">To: {request.recipientEmail}</p>
                  <p className="break-words text-muted-foreground">Subject: {request.id} — {request.shortTitle}</p>
                </div>
              ))}
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-gmail-drafts">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={startBatch} data-testid="button-confirm-gmail-drafts">
              Create drafts — do not send
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
