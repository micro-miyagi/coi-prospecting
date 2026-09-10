import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, LoaderCircle, MailPlus, RefreshCw, Send, ShieldCheck, ListPlus } from 'lucide-react';
import {
  getGetRecordsRequestQueryKey,
  getListRecordsRequestsQueryKey,
  useApproveRecordsRequestGmailDraft,
  useCreateOrUpdateRecordsRequestGmailDraft,
  useQueueStageOneGmailSends,
} from '@workspace/api-client-react';
import type { GmailDraftResultAction, RecordsRequest } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { isValidRecipientEmail } from '@/lib/gmail-draft-batch';
import { serverErrorMessage } from '@/lib/server-error-message';
import {
  approvedGmailDraftFeedback,
  gmailDraftSuccessMessages,
  queuedGmailDraftFeedback,
} from './gmail-draft-section-helpers';
import { HelpTooltip } from "@/components/help-tooltip";

function dateTimeLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function GmailDraftSection({ request }: { request: RecordsRequest }) {
  const queryClient = useQueryClient();
  const draftMutation = useCreateOrUpdateRecordsRequestGmailDraft();
  const approveMutation = useApproveRecordsRequestGmailDraft();
  const queueMutation = useQueueStageOneGmailSends();
  const [confirmation, setConfirmation] = useState<GmailDraftResultAction | null>(null);
  const [approved, setApproved] = useState(false);
  const [queued, setQueued] = useState(false);

  const hasEmail = isValidRecipientEmail(request.recipientEmail);
  const draftEligible = request.stage === 'Stage 1'
    && ['Draft', 'Ready to send'].includes(request.status)
    && !request.dateSent
    && hasEmail;
  const existingDraft = Boolean(request.gmailDraftId);
  const canApprove = request.stage === 'Stage 1'
    && request.status === 'Draft'
    && existingDraft
    && !request.dateSent
    && hasEmail;
  const canQueue = request.stage === 'Stage 1'
    && request.status === 'Ready to send'
    && existingDraft
    && !request.dateSent
    && hasEmail;
  const sent = request.status === 'Sent'
    && Boolean(request.gmailSentMessageId)
    && Boolean(request.gmailSentAt);

  const successMessages = gmailDraftSuccessMessages(
    { canSend: canQueue, sent },
    { confirmation, approved, queued },
  );

  const subject = `${request.id} — ${request.shortTitle}`;

  const cacheRequest = (updated: RecordsRequest) => {
    queryClient.setQueryData(getGetRecordsRequestQueryKey(request.id), updated);
    queryClient.invalidateQueries({ queryKey: getListRecordsRequestsQueryKey() });
  };

  const handleDraft = () => {
    setConfirmation(null);
    setApproved(false);
    setQueued(false);
    draftMutation.mutate(
      { id: request.id, data: { createOnly: false } },
      {
        onSuccess: (result) => {
          cacheRequest(result.request);
          setConfirmation(result.action);
        },
      },
    );
  };

  const handleApprove = () => {
    setConfirmation(null);
    setApproved(false);
    setQueued(false);
    approveMutation.mutate(
      { id: request.id },
      {
        onSuccess: (result) => {
          cacheRequest(result.request);
          const feedback = approvedGmailDraftFeedback();
          setConfirmation(feedback.confirmation);
          setApproved(feedback.approved);
        },
        onError: () => {
          queryClient.invalidateQueries({
            queryKey: getGetRecordsRequestQueryKey(request.id),
          });
        },
      },
    );
  };

  const handleQueue = () => {
    queueMutation.mutate(
      { data: { requestIds: [request.id], confirmed: true } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getGetRecordsRequestQueryKey(request.id) });
          queryClient.invalidateQueries({ queryKey: getListRecordsRequestsQueryKey() });

          const feedback = queuedGmailDraftFeedback();
          setConfirmation(feedback.confirmation);
          setApproved(feedback.approved);
          setQueued(feedback.queued || false);
        },
        onError: () => {
          queryClient.invalidateQueries({
            queryKey: getGetRecordsRequestQueryKey(request.id),
          });
        },
      },
    );
  };

  return (
    <section className="rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6 shadow-none sm:p-7" data-testid="card-gmail-draft">
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
        <div>
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Outgoing email</p>
          <div className="mt-2 flex items-center gap-2 flex-wrap min-w-0">
<h2 className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Gmail draft</h2>
<HelpTooltip ariaLabel="More info about gmail draft">Review the complete email, approve the saved Gmail draft, and send one Stage 1 request at a time.
                            </HelpTooltip>
</div>

        </div>
        {!sent && (
          <div className="flex flex-wrap gap-2">
            {draftEligible && (
              <Button
                type="button"
                variant={existingDraft ? 'outline' : 'default'}
                className="gap-2 self-start"
                disabled={draftMutation.isPending || approveMutation.isPending || queueMutation.isPending}
                onClick={handleDraft}
                data-testid="button-create-update-gmail-draft"
              >
                {draftMutation.isPending ? <LoaderCircle size={15} className="animate-spin" /> : existingDraft ? <RefreshCw size={15} /> : <MailPlus size={15} />}
                {draftMutation.isPending ? 'Saving Gmail draft…' : existingDraft ? 'Update Gmail draft' : 'Create Gmail draft'}
              </Button>
            )}
            {canApprove && (
              <Button
                type="button"
                className="gap-2 self-start"
                disabled={draftMutation.isPending || approveMutation.isPending || queueMutation.isPending}
                onClick={handleApprove}
                data-testid="button-approve-gmail-draft"
              >
                {approveMutation.isPending ? <LoaderCircle size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
                {approveMutation.isPending ? 'Approving draft…' : 'Approve draft'}
              </Button>
            )}
            {canQueue && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    type="button"
                    className="gap-2 self-start"
                    disabled={draftMutation.isPending || approveMutation.isPending || queueMutation.isPending}
                    data-testid="button-open-queue-gmail-confirmation"
                  >
                    {queueMutation.isPending ? <LoaderCircle size={15} className="animate-spin" /> : <ListPlus size={15} />}
                    Add to send queue
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto" data-testid="dialog-queue-gmail-confirmation">
                  <AlertDialogHeader>
                    <AlertDialogTitle>Add to send queue?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Review every field below. The request will be added to the Stage 1 send queue. When the queue is running, it can send automatically any day at any hour, subject to the daily limit and minimum spacing.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <div className="space-y-4 rounded-md border border-[#DDDDDD] bg-muted/20 p-4 text-sm">
                    <div>
                      <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Custodian</p>
                      <p className="mt-1 font-semibold" data-testid="text-queue-confirmation-entity">{request.publicEntity.officialName}</p>
                    </div>
                    <div>
                      <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Recipient</p>
                      <p className="mt-1 break-all" data-testid="text-queue-confirmation-recipient">{request.recipientEmail}</p>
                    </div>
                    <div>
                      <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Subject</p>
                      <p className="mt-1" data-testid="text-queue-confirmation-subject">{subject}</p>
                    </div>
                    <div>
                      <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Complete email body</p>
                      <p className="mt-1 whitespace-pre-wrap leading-6" data-testid="text-queue-confirmation-body">{request.requestText}</p>
                    </div>
                  </div>
                  <p className="rounded-md border border-chart-2/30 bg-chart-2/10 px-4 py-3 text-sm font-semibold text-chart-2">
                    Queueing does not send immediately. Sending remains controlled by the queue pause, daily limit, and minimum spacing.
                  </p>
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={queueMutation.isPending}>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      disabled={queueMutation.isPending}
                      onClick={handleQueue}
                      data-testid="button-confirm-queue-gmail"
                    >
                      Add to queue
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        )}
      </div>

      <div className="mt-6 grid gap-4 border-t border-[#DDDDDD] pt-5 md:grid-cols-[0.8fr_1.2fr]">
        <div>
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">To</p>
          <p className="mt-2 break-all text-sm" data-testid="text-gmail-draft-recipient">{request.recipientEmail}</p>
        </div>
        <div>
          <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Subject</p>
          <p className="mt-2 text-sm" data-testid="text-gmail-draft-subject">{subject}</p>
        </div>
      </div>

      <div className="mt-5 border-t border-[#DDDDDD] pt-5">
        <p className="font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-[#666666]">Complete Request Text</p>
        <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-[#111111]/85" data-testid="text-gmail-draft-body">{request.requestText}</p>
      </div>

      {request.gmailDraftId && request.gmailDraftCreatedAt && (
        <div className="mt-5 rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-4 py-3" data-testid="status-existing-gmail-draft">
          <p className="flex items-center gap-2 text-sm font-semibold text-[#111111]">
            <CheckCircle2 size={16} className="text-chart-3" />
            Draft exists — not sent
          </p>
          <p className="mt-1 font-sans text-[10px] text-[#666666]">
            Created {dateTimeLabel(request.gmailDraftCreatedAt)} · Draft ID {request.gmailDraftId}
          </p>
        </div>
      )}

      {!draftEligible && !sent && (
        <p className="mt-5 rounded-md border border-[#DDDDDD] bg-muted/35 px-4 py-3 text-xs text-[#666666]" data-testid="status-gmail-draft-ineligible">
          Only unsent Stage 1 requests in Draft or Ready to send status can use Gmail drafts.
        </p>
      )}

      {successMessages.draft && confirmation && (
        <div className="mt-5 rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-4 py-3 text-sm text-[#111111]" role="status" data-testid="confirmation-gmail-draft">
          <span className="font-semibold">Draft {confirmation} — not sent.</span> Gmail saved the current recipient, subject, and current Request Text.
        </div>
      )}

      {successMessages.approval && (
        <div className="mt-5 rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-4 py-3 text-sm text-[#111111]" role="status" data-testid="confirmation-gmail-draft-approved">
          <span className="font-semibold">Draft approved — not sent.</span> Gmail saved the recipient, subject, and complete Request Text. The request is Ready to send.
        </div>
      )}

      {successMessages.queued && (
        <div className="mt-5 rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-4 py-3 text-sm text-[#111111]" role="status" data-testid="confirmation-gmail-queued">
          <span className="font-semibold">Added to send queue.</span> When the queue is running, the email can send automatically any day at any hour.
        </div>
      )}

      {successMessages.sent && (
        <div className="mt-5 rounded-md border border-[#DDDDDD] bg-[#FFFFFF] px-4 py-4" role="status" data-testid="confirmation-gmail-sent">
          <p className="flex items-center gap-2 text-sm font-semibold"><CheckCircle2 size={16} className="text-chart-3" /> Sent</p>
          <dl className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
            <div><dt className="text-[#666666]">Recipient</dt><dd className="mt-1 break-all">{request.recipientEmail}</dd></div>
            <div><dt className="text-[#666666]">Subject</dt><dd className="mt-1">{subject}</dd></div>
            <div><dt className="text-[#666666]">Sent date and time</dt><dd className="mt-1">{request.gmailSentAt ? dateTimeLabel(request.gmailSentAt) : 'Unknown date'}</dd></div>
            <div><dt className="text-[#666666]">Gmail message ID</dt><dd className="mt-1 break-all font-sans">{request.gmailSentMessageId}</dd></div>
            <div className="sm:col-span-2"><dt className="text-[#666666]">Gmail thread ID</dt><dd className="mt-1 break-all font-sans">{request.gmailThreadId}</dd></div>
          </dl>
        </div>
      )}

      {draftMutation.isError && (
        <div className="mt-5 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert" data-testid="error-gmail-draft">
          The Gmail draft could not be {existingDraft ? 'updated' : 'created'}. Nothing was sent.
        </div>
      )}
      {approveMutation.isError && (
        <div className="mt-5 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert" data-testid="error-gmail-draft-approval">
          {serverErrorMessage(approveMutation.error) ?? 'The Gmail draft could not be approved. Nothing was sent.'}
        </div>
      )}
      {queueMutation.isError && (
        <div className="mt-5 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert" data-testid="error-gmail-draft-queue">
          {serverErrorMessage(queueMutation.error) ?? 'Could not add to the send queue.'}
        </div>
      )}
    </section>
  );
}