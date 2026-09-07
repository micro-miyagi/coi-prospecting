import { ReplitConnectors } from "@replit/connectors-sdk";

const CONNECTOR_NAME = "google-mail";
const DEFAULT_GMAIL_TIMEOUT_MS = 30_000;

export class GmailDraftError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "GmailDraftError";
  }
}

type GmailDraftResponse = {
  id?: string;
  message?: {
    threadId?: string;
    payload?: {
      headers?: Array<{ name?: string; value?: string }>;
    };
  };
};

type GmailDraftListResponse = {
  drafts?: Array<{ id?: string }>;
  nextPageToken?: string;
};

type GmailMessageResponse = {
  id?: string;
  threadId?: string;
  labelIds?: string[];
  internalDate?: string;
  payload?: {
    headers?: Array<{ name?: string; value?: string }>;
  };
};

type GmailThreadResponse = {
  messages?: GmailMessageResponse[];
};

const connectorFetch = new ReplitConnectors().createProxyFetch(CONNECTOR_NAME);

export const gmailDraftDependencies: {
  fetch: typeof fetch;
  timeoutMs: number;
} = {
  fetch: connectorFetch,
  timeoutMs: DEFAULT_GMAIL_TIMEOUT_MS,
};

export type ConfirmedSentGmailMessage = {
  messageId: string;
  threadId: string;
  sentAt: Date;
};

function encodedHeader(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function rawDraftMessage(to: string, subject: string, body: string): string {
  const mime = [
    `To: ${to}`,
    `Subject: ${encodedHeader(subject)}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
    "MIME-Version: 1.0",
    "",
    body,
  ].join("\r\n");
  return Buffer.from(mime, "utf8").toString("base64url");
}

async function gmailRequest<T>(
  path: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  body?: unknown,
): Promise<T | null> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    gmailDraftDependencies.timeoutMs,
  );
  let response: Response;
  try {
    response = await gmailDraftDependencies.fetch(path, {
      method,
      signal: controller.signal,
      headers:
        body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      throw new GmailDraftError(
        `Gmail draft request failed with status ${response.status}`,
        response.status,
      );
    }
    if (response.status === 204) return null;
    return (await response.json()) as T;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new GmailDraftError("Gmail request timed out", 504);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function createGmailDraft(input: {
  to: string;
  subject: string;
  body: string;
}): Promise<{ draftId: string; threadId: string }> {
  const response = await gmailRequest<GmailDraftResponse>("/gmail/v1/users/me/drafts", "POST", {
    message: {
      raw: rawDraftMessage(input.to, input.subject, input.body),
    },
  });
  if (!response?.id || !response.message?.threadId) {
    throw new GmailDraftError("Gmail did not return draft identifiers", 502);
  }
  return { draftId: response.id, threadId: response.message.threadId };
}

export async function updateGmailDraft(
  draftId: string,
  input: {
    to: string;
    subject: string;
    body: string;
  },
): Promise<{ draftId: string; threadId: string }> {
  const response = await gmailRequest<GmailDraftResponse>(
    `/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}`,
    "PUT",
    {
      message: {
        raw: rawDraftMessage(input.to, input.subject, input.body),
      },
    },
  );
  if (!response?.id || response.id !== draftId || !response.message?.threadId) {
    throw new GmailDraftError("Gmail returned unexpected draft identifiers", 502);
  }
  return { draftId: response.id, threadId: response.message.threadId };
}

export async function deleteGmailDraft(draftId: string): Promise<void> {
  await gmailRequest<never>(
    `/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}`,
    "DELETE",
  );
}

export async function findGmailDraftsByCorrelation(input: {
  to: string;
  subject: string;
}): Promise<Array<{ draftId: string; threadId: string }>> {
  const maximumPages = 5;
  const matches: Array<{ draftId: string; threadId: string }> = [];
  let pageToken: string | undefined;
  for (let pageNumber = 0; pageNumber < maximumPages; pageNumber += 1) {
    const page = await gmailRequest<GmailDraftListResponse>(
      `/gmail/v1/users/me/drafts?maxResults=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
      "GET",
    );
    for (const candidate of page?.drafts ?? []) {
      if (!candidate.id) continue;
      const draft = await gmailRequest<GmailDraftResponse>(
        `/gmail/v1/users/me/drafts/${encodeURIComponent(candidate.id)}?format=full`,
        "GET",
      );
      const message = draft?.message;
      const subject = message?.payload?.headers
        ?.find((header) => header.name?.toLowerCase() === "subject")
        ?.value?.trim();
      const recipient = message?.payload?.headers
        ?.find((header) => header.name?.toLowerCase() === "to")
        ?.value?.trim() ?? null;
      if (
        draft?.id &&
        message?.threadId &&
        subject === input.subject &&
        isExactRecipient(recipient, input.to)
      ) {
        matches.push({ draftId: draft.id, threadId: message.threadId });
      }
    }
    pageToken = page?.nextPageToken;
    if (!pageToken) return matches;
  }
  if (pageToken) {
    throw new GmailDraftError(
      "Gmail draft reconciliation exceeded the bounded scan.",
      409,
    );
  }
  return matches;
}

function gmailHeader(
  message: GmailMessageResponse,
  name: string,
): string | null {
  return message.payload?.headers
    ?.find((item) => item.name?.toLowerCase() === name.toLowerCase())
    ?.value?.trim() ?? null;
}

function includesRecipient(value: string | null, recipient: string): boolean {
  if (!value) return false;
  const addresses = value.match(
    /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)*/gi,
  ) ?? [];
  return addresses.some(
    (address) => address.toLowerCase() === recipient.toLowerCase(),
  );
}

function isExactRecipient(value: string | null, recipient: string): boolean {
  if (!value) return false;
  const addresses = value.match(
    /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)*/gi,
  ) ?? [];
  return addresses.length === 1 &&
    addresses[0]!.toLowerCase() === recipient.trim().toLowerCase();
}

function confirmedSentMessage(
  message: GmailMessageResponse,
  input: { to: string; subject: string },
): ConfirmedSentGmailMessage | null {
  const internalDate = Number(message.internalDate);
  if (
    !message.id ||
    !message.threadId ||
    !message.labelIds?.includes("SENT") ||
    !Number.isFinite(internalDate) ||
    gmailHeader(message, "subject") !== input.subject ||
    !includesRecipient(gmailHeader(message, "to"), input.to)
  ) {
    return null;
  }
  return {
    messageId: message.id,
    threadId: message.threadId,
    sentAt: new Date(internalDate),
  };
}

export async function findSentGmailMessage(
  threadId: string,
  input: { to: string; subject: string },
): Promise<ConfirmedSentGmailMessage | null> {
  const thread = await gmailRequest<GmailThreadResponse>(
    `/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}?format=full`,
    "GET",
  );
  for (const message of [...(thread?.messages ?? [])].reverse()) {
    const confirmed = confirmedSentMessage(message, input);
    if (confirmed) return confirmed;
  }
  return null;
}

export async function sendGmailDraft(
  draftId: string,
): Promise<ConfirmedSentGmailMessage> {
  const response = await gmailRequest<GmailMessageResponse>(
    "/gmail/v1/users/me/drafts/send",
    "POST",
    { id: draftId },
  );
  const internalDate = Number(response?.internalDate);
  if (
    !response?.id ||
    !response.threadId ||
    !Number.isFinite(internalDate)
  ) {
    throw new GmailDraftError(
      "Gmail did not return sent message identifiers and timestamp",
      502,
    );
  }
  return {
    messageId: response.id,
    threadId: response.threadId,
    sentAt: new Date(internalDate),
  };
}

export interface GmailDraftOperations {
  create: typeof createGmailDraft;
  update: typeof updateGmailDraft;
  delete: typeof deleteGmailDraft;
  findSent: typeof findSentGmailMessage;
  send: typeof sendGmailDraft;
  findDraftByCorrelation: typeof findGmailDraftsByCorrelation;
}

export const gmailDraftOperations: GmailDraftOperations = {
  create: createGmailDraft,
  update: updateGmailDraft,
  delete: deleteGmailDraft,
  findSent: findSentGmailMessage,
  send: sendGmailDraft,
  findDraftByCorrelation: findGmailDraftsByCorrelation,
};