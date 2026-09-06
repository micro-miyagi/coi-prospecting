import { useState, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import {
  Search,
  Mail,
  Paperclip,
  AlertCircle,
  Inbox,
  LoaderCircle,
  Clock,
  User
} from 'lucide-react';
import {
  useSearchRecordsRequestGmailReplies,
  useImportRecordsRequestGmailReply,
  getListDeliveriesQueryKey,
  getSearchRecordsRequestGmailRepliesQueryKey
} from '@workspace/api-client-react';
import type { RecordsRequest, DeliveryType } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { formatGmailReplyPreview } from '@/lib/gmail-reply-preview';
import { HelpTooltip } from "@/components/help-tooltip";

const deliveryTypeOptions = [
  'Acknowledgment', 'Records produced', 'Partial production',
  'No responsive records', 'Clarification requested', 'Fee notice',
  'Extension', 'Denial', 'Portal notice', 'Other'
] as const;

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown time';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit'
  }).format(date);
}

export function GmailReplyImportSection({ request }: { request: RecordsRequest }) {
  const [hasSearched, setHasSearched] = useState(false);
  const { data: candidates, isFetching, isError, refetch } = useSearchRecordsRequestGmailReplies(request.id, {
    query: {
      enabled: false,
      queryKey: getSearchRecordsRequestGmailRepliesQueryKey(request.id),
    }
  });

  const handleSearch = () => {
    setHasSearched(true);
    refetch();
  };

  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null);
  const selectedCandidate = candidates?.find((c) => c.messageId === selectedMessageId);

  const [deliveryType, setDeliveryType] = useState<string>('Acknowledgment');
  const [shortSummary, setShortSummary] = useState('');
  const [explicitRequestId, setExplicitRequestId] = useState<string | null>(null);

  useEffect(() => {
    if (selectedCandidate) {
      setShortSummary(
        selectedCandidate.subject
        || formatGmailReplyPreview(selectedCandidate.snippet).slice(0, 100),
      );
      setExplicitRequestId(null);
    }
  }, [selectedCandidate]);

  const importMutation = useImportRecordsRequestGmailReply();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();

  const handleImport = () => {
    if (!selectedCandidate) return;
    if (!shortSummary.trim()) return;

    if (selectedCandidate.requiresExplicitRequestSelection && explicitRequestId !== request.id) {
      return;
    }

    importMutation.mutate({
      id: request.id,
      data: {
        gmailMessageId: selectedCandidate.messageId,
        recordsRequestId: request.id,
        deliveryType: deliveryType as DeliveryType,
        shortSummary: shortSummary.trim(),
        confirmRequestSelection: selectedCandidate.requiresExplicitRequestSelection
          ? explicitRequestId === request.id
          : false,
      }
    }, {
      onSuccess: (delivery) => {
        queryClient.invalidateQueries({ queryKey: getListDeliveriesQueryKey(request.id) });
        setLocation(`/deliveries/${delivery.id}`);
      }
    });
  };

  const isExplicitValid = !selectedCandidate?.requiresExplicitRequestSelection || explicitRequestId === request.id;
  const isFormValid = Boolean(selectedCandidate) && shortSummary.trim().length > 0 && isExplicitValid;

  const getErrorMessage = () => {
    const status = (importMutation.error as any)?.status || (importMutation.error as any)?.response?.status;
    if (status === 409) return 'This email has already been imported for this request.';
    return 'Failed to import delivery. Please try again.';
  };

  return (
    <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-gmail-reply-import">
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
        <div>
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Inbound mail</p>
          <div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Gmail replies</h2>
<HelpTooltip ariaLabel="More info about gmail replies">Search for incoming messages related to this request.
                            </HelpTooltip>
</div>

        </div>
        <Button
          type="button"
          variant="outline"
          className="gap-2 self-start bg-background"
          disabled={isFetching}
          onClick={handleSearch}
          data-testid="button-search-gmail-replies"
        >
          {isFetching ? <LoaderCircle size={15} className="animate-spin" /> : <Search size={15} />}
          {isFetching ? 'Searching Gmail…' : hasSearched ? 'Check again' : 'Check Gmail for replies'}
        </Button>
      </div>

      {hasSearched && isError && (
        <div className="mt-6 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-gmail-search">
          Could not search Gmail. Please try again.
        </div>
      )}

      {hasSearched && candidates && candidates.length === 0 && !isFetching && (
        <div className="mt-6 rounded-md border border-dashed border-[#DDDDDD] bg-muted/15 px-5 py-9 text-center" data-testid="empty-gmail-candidates">
          <Inbox size={20} className="mx-auto text-[#666666]" />
          <p className="mt-3 text-sm font-semibold">No replies found</p>
          <p className="mt-1 text-xs text-[#666666]">We didn’t find any inbound emails matching this request.</p>
        </div>
      )}

      {hasSearched && candidates && candidates.length > 0 && (
        <div className="mt-6 border-t border-[#DDDDDD] pt-6">
          <p className="mb-4 text-xs font-semibold uppercase tracking-wider text-[#666666]">Select a message to import</p>
          <div className="grid gap-4">
            {candidates.map((candidate) => (
              <label
                key={candidate.messageId}
                className={`relative block cursor-pointer rounded-[6px] border p-4 transition-colors ${selectedMessageId === candidate.messageId ? 'border-primary bg-primary/5 shadow-none' : 'border-[#DDDDDD] bg-[#FFFFFF] hover:bg-[#FFFFFF]'}`}
                data-testid={`candidate-card-${candidate.messageId}`}
              >
                <div className="flex items-start gap-4">
                  <div className="pt-1 shrink-0">
                    <input
                      type="radio"
                      name="gmail-candidate"
                      value={candidate.messageId}
                      checked={selectedMessageId === candidate.messageId}
                      onChange={() => setSelectedMessageId(candidate.messageId)}
                      className="h-4 w-4 border-primary text-[#111111] focus:ring-primary"
                      data-testid={`radio-candidate-${candidate.messageId}`}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-medium">
                        <User size={14} className="text-[#666666]" />
                        {candidate.senderName ? `${candidate.senderName} <${candidate.senderEmail}>` : candidate.senderEmail}
                      </div>
                      <div className="flex items-center gap-1.5 font-sans text-[10px] text-[#666666]">
                        <Clock size={12} />
                        {formatDateTime(candidate.receivedAt)}
                      </div>
                    </div>

                    <div>
                      <p className="text-sm font-semibold text-[#111111] line-clamp-1">{candidate.subject || '(No subject)'}</p>
                      <p className="mt-1 text-xs text-[#666666] line-clamp-2">
                        {formatGmailReplyPreview(candidate.snippet)}
                      </p>
                    </div>

                    {candidate.attachments && candidate.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {candidate.attachments.map((att) => (
                          <div key={att.attachmentId} className="flex items-center gap-1.5 rounded bg-muted/60 border border-[#DDDDDD] px-2 py-1 text-[10px] text-[#666666]">
                            <Paperclip size={10} />
                            <span className="truncate max-w-[150px]">{att.filename}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {candidate.reasons.map((reason, idx) => (
                        <span key={idx} className="rounded-[6px] border border-[#DDDDDD] bg-primary/10 px-2 py-0.5 font-sans text-[9px] uppercase tracking-wider text-[#111111]">
                          Matched: {reason}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </label>
            ))}
          </div>

          {selectedCandidate && (
            <div className="mt-8 animate-in slide-in-from-top-4 fade-in duration-300 rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-5 shadow-none sm:p-6" data-testid="form-gmail-import">
              <h3 className="font-sans text-[20px] tracking-[-0.02em]">Import settings</h3>
              <p className="mt-1 text-xs text-[#666666] mb-6">
                This creates one Email Delivery and preserves attachments. It will not change the request status or modify Gmail.
              </p>

              <div className="grid gap-5">
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-[#111111]">Delivery type <span className="text-destructive">*</span></label>
                  <select
                    value={deliveryType}
                    onChange={(e) => setDeliveryType(e.target.value)}
                    className="h-10 w-full rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent/30"
                    data-testid="select-import-delivery-type"
                  >
                    {deliveryTypeOptions.map((type) => (
                      <option key={type} value={type}>{type}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-semibold text-[#111111]">Short summary <span className="text-destructive">*</span></label>
                  <Textarea
                    value={shortSummary}
                    onChange={(e) => setShortSummary(e.target.value)}
                    className="min-h-[80px] resize-y border-[#DDDDDD] bg-[#FFFFFF] shadow-none focus-visible:ring-0 focus-visible:border-[#111111] focus-visible:ring-transparent"
                    placeholder="Briefly summarize the response..."
                    data-testid="textarea-import-summary"
                  />
                </div>

                {selectedCandidate.requiresExplicitRequestSelection && (
                  <div className="space-y-3 rounded-md border border-destructive/25 bg-destructive/5 p-4">
                    <div className="flex items-start gap-2 text-destructive">
                      <AlertCircle size={16} className="mt-0.5 shrink-0" />
                      <div>
                        <p className="text-sm font-semibold">
                          {selectedCandidate.reasons.includes('Public Records label fallback')
                            ? 'Confirm request selection'
                            : 'Multiple request matches'}
                        </p>
                        <p className="mt-1 text-xs text-destructive/80">
                          {selectedCandidate.reasons.includes('Public Records label fallback')
                            ? 'This fallback result needs confirmation before it is imported to this request.'
                            : 'This email matches multiple requests. Please confirm which request it belongs to.'}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 space-y-2 pl-6">
                      {Array.from(new Set([...selectedCandidate.matchedRequestIds, request.id])).map((id) => (
                        <label key={id} className="flex items-center gap-2 text-sm text-[#111111] cursor-pointer">
                          <input
                            type="radio"
                            name="explicit-request"
                            value={id}
                            checked={explicitRequestId === id}
                            onChange={() => setExplicitRequestId(id)}
                            className="h-4 w-4 border-primary text-[#111111] focus:ring-primary"
                        data-testid={`radio-explicit-request-${id}`}
                          />
                          <span className={id === request.id ? "font-semibold" : ""}>
                            Request {id} {id === request.id ? "(Current)" : ""}
                          </span>
                        </label>
                      ))}
                    </div>

                    {explicitRequestId && explicitRequestId !== request.id && (
                      <p className="mt-2 pl-6 text-xs font-medium text-destructive" data-testid="error-explicit-request-mismatch">
                        To import this to a different request, you must open that request's page directly.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {importMutation.isError && (
                <div className="mt-5 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" data-testid="error-import-mutation">
                  {getErrorMessage()}
                </div>
              )}

              <div className="mt-6 flex items-center justify-end border-t border-[#DDDDDD] pt-5">
                <Button
                  disabled={!isFormValid || importMutation.isPending}
                  onClick={handleImport}
                  className="gap-2"
                  data-testid="button-submit-import"
                >
                  {importMutation.isPending ? <LoaderCircle size={15} className="animate-spin" /> : <Mail size={15} />}
                  {importMutation.isPending ? 'Importing…' : 'Import email delivery'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
