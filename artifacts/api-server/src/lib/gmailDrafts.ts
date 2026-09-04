import { ReplitConnectors } from "@replit/connectors-sdk";

const CONNECTOR_NAME = "google-mail";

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
  message?: { threadId?: string };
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

async function gmailRequest(
  path: string,
  method: "POST" | "PUT" | "DELETE",
  body?: unknown,
): Promise<GmailDraftResponse | null> {
  const connectors = new ReplitConnectors();
  const response = await connectors.proxy(CONNECTOR_NAME, path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (!response.ok) {
    throw new GmailDraftError(
      `Gmail draft request failed with status ${response.status}`,
      response.status,
    );
  }
  if (response.status === 204) return null;
  return (await response.json()) as GmailDraftResponse;
}

export async function createGmailDraft(input: {
  to: string;
  subject: string;
  body: string;
}): Promise<{ draftId: string; threadId: string }> {
  const response = await gmailRequest("/gmail/v1/users/me/drafts", "POST", {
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
  const response = await gmailRequest(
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
  await gmailRequest(
    `/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}`,
    "DELETE",
  );
}

export interface GmailDraftOperations {
  create: typeof createGmailDraft;
  update: typeof updateGmailDraft;
  delete: typeof deleteGmailDraft;
}

export const gmailDraftOperations: GmailDraftOperations = {
  create: createGmailDraft,
  update: updateGmailDraft,
  delete: deleteGmailDraft,
};