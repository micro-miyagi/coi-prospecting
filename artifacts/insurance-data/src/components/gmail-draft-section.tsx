import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, LoaderCircle, MailPlus, RefreshCw } from 'lucide-react';
import {
  getGetRecordsRequestQueryKey,
  getListRecordsRequestsQueryKey,
  useCreateOrUpdateRecordsRequestGmailDraft,
} from '@workspace/api-client-react';
import type { GmailDraftResultAction, RecordsRequest } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';

function validEmail(value: string | null): value is string {
  return Boolean(value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
}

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
  const mutation = useCreateOrUpdateRecordsRequestGmailDraft();
  const [confirmation, setConfirmation] = useState<GmailDraftResultAction | null>(null);
  const hasEmail = validEmail(request.recipientEmail);
  const eligible = request.stage === 'Stage 1'
    && ['Draft', 'Ready to send'].includes(request.status)
    && !request.dateSent
    && hasEmail;

  if (!hasEmail) return null;

  const existingDraft = Boolean(request.gmailDraftId);
  const subject = `${request.id} — ${request.shortTitle}`;

  const handleDraft = () => {
    setConfirmation(null);
    mutation.mutate(
      { id: request.id, data: { createOnly: false } },
      {
        onSuccess: (result) => {
          queryClient.setQueryData(getGetRecordsRequestQueryKey(request.id), result.request);
          queryClient.invalidateQueries({ queryKey: getListRecordsRequestsQueryKey() });
          setConfirmation(result.action);
        },
      },
    );
  };

  return (
    <section className="rounded-lg border border-primary/20 bg-card p-6 shadow-xs sm:p-7" data-testid="card-gmail-draft">
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.15em] text-primary/70">Outgoing email</p>
          <h2 className="mt-2 font-serif text-[24px] tracking-[-0.03em]">Gmail draft</h2>
          <p className="mt-1 max-w-[650px] text-xs leading-5 text-muted-foreground">
            Create an unsent draft from the approved request language. This action never sends the email or changes the request status.
          </p>
        </div>
        {eligible && (
          <Button
            type="button"
            className="gap-2 self-start"
            disabled={mutation.isPending}
            onClick={handleDraft}
            data-testid="button-create-update-gmail-draft"
          >
            {mutation.isPending ? <LoaderCircle size={15} className="animate-spin" /> : existingDraft ? <RefreshCw size={15} /> : <MailPlus size={15} />}
            {mutation.isPending ? 'Saving Gmail draft…' : existingDraft ? 'Update Gmail draft' : 'Create Gmail draft'}
          </Button>
        )}
      </div>

      <div className="mt-6 grid gap-4 border-t border-border/75 pt-5 md:grid-cols-[0.8fr_1.2fr]">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">To</p>
          <p className="mt-2 break-all text-sm" data-testid="text-gmail-draft-recipient">{request.recipientEmail}</p>
        </div>
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Subject</p>
          <p className="mt-2 text-sm" data-testid="text-gmail-draft-subject">{subject}</p>
        </div>
      </div>

      {request.gmailDraftId && request.gmailDraftCreatedAt && (
        <div className="mt-5 rounded-md border border-chart-3/25 bg-chart-3/8 px-4 py-3" data-testid="status-existing-gmail-draft">
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <CheckCircle2 size={16} className="text-chart-3" />
            Draft exists — not sent
          </p>
          <p className="mt-1 font-mono text-[10px] text-muted-foreground">
            Created {dateTimeLabel(request.gmailDraftCreatedAt)} · Draft ID {request.gmailDraftId}
          </p>
        </div>
      )}

      {!eligible && (
        <p className="mt-5 rounded-md border border-border bg-muted/35 px-4 py-3 text-xs text-muted-foreground" data-testid="status-gmail-draft-ineligible">
          Only unsent Stage 1 requests in Draft or Ready to send status can use Gmail drafts.
        </p>
      )}

      {confirmation && (
        <div className="mt-5 rounded-md border border-chart-3/30 bg-chart-3/10 px-4 py-3 text-sm text-foreground" role="status" data-testid="confirmation-gmail-draft">
          <span className="font-semibold">Draft {confirmation} — not sent.</span> Gmail saved the current recipient, subject, and approved Request Text.
        </div>
      )}

      {mutation.isError && (
        <div className="mt-5 rounded-md border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert" data-testid="error-gmail-draft">
          The Gmail draft could not be {existingDraft ? 'updated' : 'created'}. Nothing was sent.
        </div>
      )}
    </section>
  );
}