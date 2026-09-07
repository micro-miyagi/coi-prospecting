import { ReplitConnectors } from "@replit/connectors-sdk";

const CONNECTOR_NAME = "google-mail";
const EXCLUDED_LABELS = new Set(["SENT", "DRAFT", "SPAM", "TRASH"]);

type Header = { name?: string; value?: string };
type Part = {
  filename?: string;
  mimeType?: string;
  body?: { attachmentId?: string; size?: number; data?: string };
  parts?: Part[];
  headers?: Header[];
};
export type GmailMessage = {
  id?: string;
  threadId?: string;
  labelIds?: string[];
  internalDate?: string;
  snippet?: string;
  payload?: Part;
};
export type GmailAttachment = {
  attachmentId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
};
export type ParsedGmailMessage = {
  id: string;
  threadId: string | null;
  receivedAt: Date;
  senderName: string | null;
  senderEmail: string;
  subject: string | null;
  snippet: string;
  bodyText: string;
  labelIds: string[];
  attachments: GmailAttachment[];
};

/** Matches an identifier as a complete correlation token, never as a substring. */
export function hasExactCorrelationToken(content: string, identifier: string | null): boolean {
  if (!identifier) return false;
  const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9_-])${escaped}(?=$|[^A-Za-z0-9_-])`).test(content);
}

export class GmailReplyError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "GmailReplyError";
  }
}

async function gmailGet<T>(path: string): Promise<T> {
  const response = await new ReplitConnectors().proxy(CONNECTOR_NAME, path, {
    method: "GET",
  });
  if (!response.ok) {
    throw new GmailReplyError("Gmail read failed", response.status);
  }
  return (await response.json()) as T;
}

function header(headers: Header[] | undefined, name: string): string | null {
  return headers?.find((item) => item.name?.toLowerCase() === name)?.value?.trim() ?? null;
}

function decode(value: string | undefined): string {
  if (!value) return "";
  return Buffer.from(value, "base64url").toString("utf8");
}

function parseFrom(value: string | null): { name: string | null; email: string } | null {
  if (!value) return null;
  const matched = value.match(/^(?:(.*?)\s*)?<([^>]+)>$/);
  const email = (matched?.[2] ?? value).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return null;
  const name = matched?.[1]?.trim().replace(/^"|"$/g, "") || null;
  return { name, email };
}

function collectParts(part: Part | undefined, attachments: GmailAttachment[], text: string[]): void {
  if (!part) return;
  if (part.parts) part.parts.forEach((child) => collectParts(child, attachments, text));
  if (
    part.filename &&
    part.body?.attachmentId &&
    !/^inline(?:;|$)/i.test(header(part.headers, "content-disposition") ?? "")
  ) {
    attachments.push({
      attachmentId: part.body.attachmentId,
      filename: part.filename,
      contentType: part.mimeType || "application/octet-stream",
      sizeBytes: part.body.size || 0,
    });
  } else if (part.mimeType?.toLowerCase().startsWith("text/") && part.body?.data) {
    text.push(decode(part.body.data));
  }
}

export function parseGmailMessage(message: GmailMessage): ParsedGmailMessage | null {
  if (!message.id) return null;
  const from = parseFrom(header(message.payload?.headers, "from"));
  const internalDate = Number(message.internalDate);
  if (!from || !Number.isFinite(internalDate)) return null;
  const attachments: GmailAttachment[] = [];
  const body: string[] = [];
  collectParts(message.payload, attachments, body);
  return {
    id: message.id,
    threadId: message.threadId ?? null,
    receivedAt: new Date(internalDate),
    senderName: from.name,
    senderEmail: from.email,
    subject: header(message.payload?.headers, "subject"),
    snippet: (message.snippet ?? "").replace(/\s+/g, " ").slice(0, 500),
    bodyText: body.join("\n"),
    labelIds: message.labelIds ?? [],
    attachments,
  };
}

export async function getConnectedGmailAddress(): Promise<string> {
  const profile = await gmailGet<{ emailAddress?: string }>("/gmail/v1/users/me/profile");
  if (!profile.emailAddress) throw new GmailReplyError("Gmail profile lacks an email address", 502);
  return profile.emailAddress.toLowerCase();
}

export async function getGmailLabels(): Promise<Map<string, string>> {
  const labels = await gmailGet<{ labels?: { id?: string; name?: string }[] }>("/gmail/v1/users/me/labels");
  return new Map(labels.labels?.flatMap((label) => label.id && label.name ? [[label.id, label.name]] : []) ?? []);
}

export async function getGmailMessage(id: string): Promise<ParsedGmailMessage | null> {
  const message = await gmailGet<GmailMessage>(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`);
  return parseGmailMessage(message);
}

export type GmailMessagePage = {
  ids: string[];
  nextPageToken: string | null;
};

export async function listGmailMessagesPage(
  query: string,
  labelId?: string,
  pageToken?: string | null,
): Promise<GmailMessagePage> {
  const params = new URLSearchParams({ q: query, maxResults: "25" });
  if (labelId) params.append("labelIds", labelId);
  if (pageToken) params.append("pageToken", pageToken);
  const result = await gmailGet<{
    messages?: { id?: string }[];
    nextPageToken?: string;
  }>(
    `/gmail/v1/users/me/messages?${params}`,
  );
  return {
    ids: result.messages?.flatMap((message) => message.id ? [message.id] : []) ?? [],
    nextPageToken: result.nextPageToken ?? null,
  };
}

export async function listGmailMessages(query: string, labelId?: string): Promise<string[]> {
  return (await listGmailMessagesPage(query, labelId)).ids;
}

export function selectThreadMessageIds(
  messages: { id?: string }[] | undefined,
  limit = 50,
  offset = 0,
): string[] {
  const ids = messages?.flatMap((message) => (message.id ? [message.id] : [])) ?? [];
  return ids.slice().reverse().slice(offset, offset + limit);
}

export type GmailThreadMessageChunk = {
  ids: string[];
  nextOffset: number | null;
};

export async function getGmailThreadMessageIdsChunk(
  threadId: string,
  offset = 0,
  limit = 50,
): Promise<GmailThreadMessageChunk> {
  const thread = await gmailGet<{ messages?: { id?: string }[] }>(
    `/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}?format=minimal`,
  );
  const total = thread.messages?.filter((message) => message.id).length ?? 0;
  return {
    ids: selectThreadMessageIds(thread.messages, limit, offset),
    nextOffset: offset + limit < total ? offset + limit : null,
  };
}

export async function getGmailThreadMessageIds(threadId: string): Promise<string[]> {
  return (await getGmailThreadMessageIdsChunk(threadId)).ids;
}

export async function downloadGmailAttachment(messageId: string, attachmentId: string): Promise<Buffer> {
  const attachment = await gmailGet<{ data?: string }>(
    `/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
  );
  if (!attachment.data) throw new GmailReplyError("Gmail attachment has no data", 502);
  return Buffer.from(attachment.data, "base64url");
}

export function isInboundEligible(message: ParsedGmailMessage, connectedEmail: string): boolean {
  return (
    message.senderEmail !== connectedEmail.toLowerCase() &&
    !message.labelIds.some((label) => EXCLUDED_LABELS.has(label))
  );
}