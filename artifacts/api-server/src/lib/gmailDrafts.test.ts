import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  findSentGmailMessage,
  GmailDraftError,
  gmailDraftDependencies,
  sendGmailDraft,
} from "./gmailDrafts";

const originalFetch = gmailDraftDependencies.fetch;
const originalTimeoutMs = gmailDraftDependencies.timeoutMs;

afterEach(() => {
  gmailDraftDependencies.fetch = originalFetch;
  gmailDraftDependencies.timeoutMs = originalTimeoutMs;
});

test("sends the exact existing draft through users.drafts.send", async () => {
  let capturedInput: string | URL | Request = "";
  let capturedInit: RequestInit | undefined;
  gmailDraftDependencies.fetch = async (input, init) => {
    capturedInput = input;
    capturedInit = init;
    return new Response(
      JSON.stringify({
        id: "sent-message-1",
        threadId: "thread-1",
        internalDate: "1788458400000",
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );
  };

  const sent = await sendGmailDraft("existing-draft-1");

  assert.equal(capturedInput, "/gmail/v1/users/me/drafts/send");
  assert.equal(capturedInit?.method, "POST");
  assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
    id: "existing-draft-1",
  });
  assert.equal(sent.messageId, "sent-message-1");
  assert.equal(sent.threadId, "thread-1");
  assert.deepEqual(sent.sentAt, new Date(1788458400000));
});

test("reconciles only a SENT message with the matching recipient and subject", async () => {
  gmailDraftDependencies.fetch = async () =>
    new Response(
      JSON.stringify({
        messages: [
          {
            id: "wrong-recipient",
            threadId: "thread-1",
            labelIds: ["SENT"],
            internalDate: "1788458400000",
            payload: {
              headers: [
                { name: "To", value: "other@example.gov" },
                { name: "Subject", value: "Approved subject" },
              ],
            },
          },
          {
            id: "wrong-subject",
            threadId: "thread-1",
            labelIds: ["SENT"],
            internalDate: "1788458400000",
            payload: {
              headers: [
                { name: "To", value: "Records <records@example.gov>" },
                { name: "Subject", value: "Different subject" },
              ],
            },
          },
          {
            id: "matching-message",
            threadId: "thread-1",
            labelIds: ["SENT"],
            internalDate: "1788458400000",
            payload: {
              headers: [
                { name: "To", value: "Records <records@example.gov>" },
                { name: "Subject", value: "Approved subject" },
              ],
            },
          },
        ],
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );

  const sent = await findSentGmailMessage("thread-1", {
    to: "records@example.gov",
    subject: "Approved subject",
  });

  assert.deepEqual(sent, {
    messageId: "matching-message",
    threadId: "thread-1",
    sentAt: new Date(1788458400000),
  });
});

test("aborts a Gmail request that exceeds the bounded timeout", async () => {
  gmailDraftDependencies.timeoutMs = 5;
  gmailDraftDependencies.fetch = async (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"));
      });
    });

  await assert.rejects(
    () => sendGmailDraft("slow-draft"),
    (error: unknown) =>
      error instanceof GmailDraftError &&
      error.status === 504 &&
      error.message === "Gmail request timed out",
  );
});

test("keeps the timeout active while consuming the Gmail response body", async () => {
  gmailDraftDependencies.timeoutMs = 5;
  gmailDraftDependencies.fetch = async (_input, init) =>
    ({
      ok: true,
      status: 200,
      json: async () =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    }) as Response;

  await assert.rejects(
    () => sendGmailDraft("slow-body-draft"),
    (error: unknown) =>
      error instanceof GmailDraftError &&
      error.status === 504 &&
      error.message === "Gmail request timed out",
  );
});