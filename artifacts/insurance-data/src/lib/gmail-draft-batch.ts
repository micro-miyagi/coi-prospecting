import { serverErrorMessage } from './server-error-message';

export function isValidRecipientEmail(value: string | null): value is string {
  return Boolean(
    value &&
      value.length <= 320 &&
      !/[\r\n]/.test(value) &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
  );
}

export type GmailDraftApprovalCandidate = {
  stage: string;
  status: string;
  recipientEmail: string | null;
  gmailDraftId: string | null;
  dateSent: string | null;
  gmailSentMessageId: string | null;
  gmailSentAt: string | null;
};

export function gmailDraftApprovalIneligibilityReason(
  request: GmailDraftApprovalCandidate,
): string | null {
  if (request.dateSent || request.gmailSentMessageId || request.gmailSentAt || request.status === 'Sent') {
    return 'Already sent';
  }
  if (request.stage !== 'Stage 1') return 'Not eligible';
  if (!isValidRecipientEmail(request.recipientEmail)) return 'Invalid recipient email';
  if (request.status === 'Ready to send') return 'Already approved';
  if (request.status !== 'Draft') return 'Not eligible';
  if (!request.gmailDraftId) return 'Create draft first';
  return null;
}

export function gmailDraftQueueIneligibilityReason(
  request: GmailDraftApprovalCandidate,
): string | null {
  if (request.dateSent || request.gmailSentMessageId || request.gmailSentAt || request.status === 'Sent') {
    return 'Already sent';
  }
  if (request.stage !== 'Stage 1') return 'Not eligible';
  if (!isValidRecipientEmail(request.recipientEmail)) return 'Invalid recipient email';
  if (request.status !== 'Ready to send') return 'Not Ready to send';
  if (!request.gmailDraftId) return 'Draft required';
  return null;
}

export function retainEligibleSelection(
  selectedIds: ReadonlySet<string>,
  eligibleIds: ReadonlySet<string>,
): Set<string> {
  return new Set([...selectedIds].filter((id) => eligibleIds.has(id)));
}

export function getEligibleSelectedRequests<T extends { id: string }>(
  eligibleRequests: T[],
  selectedIds: ReadonlySet<string>,
): T[] {
  return eligibleRequests.filter((request) => selectedIds.has(request.id));
}

export function hasGmailDraftBatchItems<T>(
  requests: T[],
): boolean {
  return requests.length > 0;
}

export type GmailDraftBatchFailure<T> = {
  request: T;
  error: string;
};

export type GmailDraftBatchSnapshot<T> = {
  completed: number;
  total: number;
  successes: T[];
  failures: Array<GmailDraftBatchFailure<T>>;
};

export async function runGmailDraftBatch<T>(
  requests: T[],
  createDraft: (request: T) => Promise<unknown>,
  onProgress?: (snapshot: GmailDraftBatchSnapshot<T>) => void,
): Promise<GmailDraftBatchSnapshot<T>> {
  const successes: T[] = [];
  const failures: Array<GmailDraftBatchFailure<T>> = [];

  for (const request of requests) {
    try {
      await createDraft(request);
      successes.push(request);
    } catch (error) {
      failures.push({
        request,
        error: serverErrorMessage(error) || 'Failed to create draft',
      });
    }
    onProgress?.({
      completed: successes.length + failures.length,
      total: requests.length,
      successes: [...successes],
      failures: [...failures],
    });
  }

  return {
    completed: requests.length,
    total: requests.length,
    successes,
    failures,
  };
}

export async function runGmailDraftApprovalBatch<T>(
  requests: T[],
  approveDraft: (request: T) => Promise<unknown>,
  onProgress?: (snapshot: GmailDraftBatchSnapshot<T>) => void,
): Promise<GmailDraftBatchSnapshot<T>> {
  const successes: T[] = [];
  const failures: Array<GmailDraftBatchFailure<T>> = [];

  for (const request of requests) {
    try {
      await approveDraft(request);
      successes.push(request);
    } catch (error) {
      failures.push({
        request,
        error: serverErrorMessage(error) || 'Failed to approve draft',
      });
    }
    onProgress?.({
      completed: successes.length + failures.length,
      total: requests.length,
      successes: [...successes],
      failures: [...failures],
    });
  }

  return {
    completed: requests.length,
    total: requests.length,
    successes,
    failures,
  };
}