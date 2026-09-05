import assert from "node:assert/strict";
import test from "node:test";
import {
  messageMatches,
  toGmailReplyCandidate,
  type GmailReplyRequestMatch,
} from "./gmail-reply-discovery";
import { isInboundEligible, type ParsedGmailMessage } from "./gmailReplies";

const requests: GmailReplyRequestMatch[] = [
  {
    id: "OH-PRR-000001",
    externalCaseNumber: "CASE-42",
    gmailThreadId: "thread-1",
    dateSent: "2026-01-10",
  },
];

function message(
  overrides: Partial<ParsedGmailMessage> = {},
): ParsedGmailMessage {
  return {
    id: "message-1",
    threadId: null,
    receivedAt: new Date("2026-01-11T12:00:00Z"),
    senderName: "Records Officer",
    senderEmail: "records@example.gov",
    subject: null,
    snippet: "Attached are the records.",
    bodyText: "",
    labelIds: ["INBOX"],
    attachments: [],
    ...overrides,
  };
}

test("matches fake Gmail replies by thread, request ID, and external case number", () => {
  assert.deepEqual(messageMatches(message({ threadId: "thread-1" }), requests), [
    { recordsRequestId: "OH-PRR-000001", reasons: ["Gmail thread"] },
  ]);
  assert.deepEqual(
    messageMatches(
      message({ subject: "Re: OH-PRR-000001 / CASE-42" }),
      requests,
    )[0]?.reasons,
    ["Request ID", "External case number"],
  );
});

test("rejects outbound and excluded fake Gmail messages", () => {
  const connected = "operator@example.com";
  assert.equal(
    isInboundEligible(message({ senderEmail: connected }), connected),
    false,
  );
  for (const label of ["SENT", "DRAFT", "SPAM", "TRASH"]) {
    assert.equal(
      isInboundEligible(message({ labelIds: [label] }), connected),
      false,
    );
  }
  assert.equal(isInboundEligible(message(), connected), true);
});

test("candidate metadata describes attachments without importing bytes", () => {
  const parsed = message({
    attachments: [
      {
        attachmentId: "attachment-1",
        filename: "records.pdf",
        contentType: "application/pdf",
        sizeBytes: 123,
      },
    ],
  });
  const candidate = toGmailReplyCandidate(
    parsed,
    messageMatches(parsed, requests),
    true,
  );
  assert.equal(candidate.attachments[0]?.filename, "records.pdf");
  assert.equal(candidate.requiresExplicitRequestSelection, true);
  assert.deepEqual(candidate.reasons, ["Public Records label fallback"]);
});