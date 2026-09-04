import { serverErrorMessage } from './server-error-message';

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