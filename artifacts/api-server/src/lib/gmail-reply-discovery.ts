import {
  getGmailLabels,
  getGmailMessage,
  getGmailThreadMessageIds,
  hasExactCorrelationToken,
  isInboundEligible,
  listGmailMessages,
  type ParsedGmailMessage,
} from "./gmailReplies";

export type GmailReplyRequestMatch = {
  id: string;
  externalCaseNumber: string | null;
  gmailThreadId: string | null;
  dateSent: string | null;
};

export function messageMatches(
  message: ParsedGmailMessage,
  requests: GmailReplyRequestMatch[],
) {
  const content = `${message.subject ?? ""}\n${message.bodyText}`;
  return requests.flatMap((request) => {
    const reasons: string[] = [];
    if (request.gmailThreadId && request.gmailThreadId === message.threadId) {
      reasons.push("Gmail thread");
    }
    if (hasExactCorrelationToken(content, request.id)) reasons.push("Request ID");
    if (hasExactCorrelationToken(content, request.externalCaseNumber)) {
      reasons.push("External case number");
    }
    return reasons.length ? [{ recordsRequestId: request.id, reasons }] : [];
  });
}

export function toGmailReplyCandidate(
  message: ParsedGmailMessage,
  matches: ReturnType<typeof messageMatches>,
  fallback: boolean,
) {
  return {
    messageId: message.id,
    threadId: message.threadId,
    receivedAt: message.receivedAt,
    senderName: message.senderName,
    senderEmail: message.senderEmail,
    subject: message.subject,
    snippet: message.snippet,
    attachments: message.attachments,
    reasons: fallback
      ? ["Public Records label fallback"]
      : [...new Set(matches.flatMap((match) => match.reasons))],
    matchedRequestIds: matches.map((match) => match.recordsRequestId),
    requiresExplicitRequestSelection: fallback || matches.length > 1,
  };
}

export async function readStrongGmailReplyCandidates(
  target: GmailReplyRequestMatch,
  connectedEmail: string,
) {
  const ids = new Set<string>();
  const queryBase = `-label:SENT -label:DRAFT -label:SPAM -label:TRASH -from:${connectedEmail}`;
  for (const identifier of [target.id, target.externalCaseNumber].filter(Boolean)) {
    (await listGmailMessages(`${queryBase} "${identifier}"`)).forEach((id) =>
      ids.add(id),
    );
  }
  if (target.gmailThreadId) {
    (await getGmailThreadMessageIds(target.gmailThreadId)).forEach((id) =>
      ids.add(id),
    );
  }
  const messages = await Promise.all([...ids].slice(0, 50).map(getGmailMessage));
  return messages.filter(
    (message): message is ParsedGmailMessage =>
      Boolean(message && isInboundEligible(message, connectedEmail)),
  );
}

export async function findPublicRecordsGmailLabel(): Promise<string | null> {
  const labels = await getGmailLabels();
  return (
    [...labels.entries()].find(([, name]) => name === "Public Records")?.[0] ??
    null
  );
}

export async function readFallbackGmailReplyCandidates(
  request: GmailReplyRequestMatch,
  connectedEmail: string,
  requests: GmailReplyRequestMatch[],
) {
  if (!request.dateSent) return [];
  const labelId = await findPublicRecordsGmailLabel();
  if (!labelId) return [];
  const after = request.dateSent.replaceAll("-", "/");
  const ids = await listGmailMessages(
    `after:${after} -label:SENT -label:DRAFT -label:SPAM -label:TRASH -from:${connectedEmail}`,
    labelId,
  );
  const messages = await Promise.all(ids.slice(0, 50).map(getGmailMessage));
  return messages
    .filter(
      (message): message is ParsedGmailMessage =>
        Boolean(message && isInboundEligible(message, connectedEmail)),
    )
    .map((message) =>
      toGmailReplyCandidate(message, messageMatches(message, requests), true),
    );
}