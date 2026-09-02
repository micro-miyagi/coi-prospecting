export function serverErrorMessage(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('data' in error)) {
    return null;
  }

  const data = (error as { data?: unknown }).data;
  if (typeof data !== 'object' || data === null || !('error' in data)) {
    return null;
  }

  const message = (data as { error?: unknown }).error;
  return typeof message === 'string' && message.trim() ? message : null;
}