import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  findSentGmailMessage,
  findSentGmailMessageByCorrelation,
  findGmailDraftsByCorrelation,
  GmailDraftError,
  gmailDraftDependencies,
  sendGmailDraft,
  createGmailDraft,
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

test("builds a MIME draft with the exact supplied CSV attachment", async () => {
  let raw = "";
  gmailDraftDependencies.fetch = async (_input, init) => {
    raw = (JSON.parse(String(init?.body)) as { message: { raw: string } }).message.raw;
    return new Response(JSON.stringify({
      id: "draft-with-csv", message: { threadId: "thread-with-csv" },
    }), { status: 200 });
  };
  const bytes = Buffer.from('vendorName,vendorNumber\r\n"Hidden","9"\r\n');
  await createGmailDraft({
    to: "records@example.gov",
    subject: "REQ-2 — Certificates",
    body: "Please see attached.",
    attachment: { filename: "complete-list.csv", contentType: "text/csv", bytes },
  });
  const mime = Buffer.from(raw, "base64url").toString("utf8");
  assert.match(mime, /Content-Type: multipart\/mixed/);
  assert.match(mime, /filename="complete-list\.csv"/);
  assert.match(mime, /Content-Type: text\/csv; name="complete-list\.csv"/);
  assert.match(mime, new RegExp(bytes.toString("base64")));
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

test("broad Sent reconciliation paginates and verifies exact headers locally", async () => {
  const listUrls: string[] = [];
  const methods: string[] = [];
  gmailDraftDependencies.fetch = async (input, init) => {
    const url = String(input);
    methods.push(init?.method ?? "GET");
    if (url.includes("/messages?")) {
      listUrls.push(url);
      return new Response(JSON.stringify(
        url.includes("pageToken=next")
          ? { messages: [{ id: "exact" }] }
          : { messages: [{ id: "wrong-subject" }], nextPageToken: "next" },
      ), { status: 200 });
    }
    const id = url.match(/\/messages\/([^?]+)/)?.[1];
    return new Response(JSON.stringify({
      id,
      threadId: `thread-${id}`,
      labelIds: ["SENT"],
      internalDate: "1788458400000",
      payload: { headers: [
        {
          name: "To",
          value: "Records <records@example.gov>",
        },
        {
          name: "Subject",
          value: id === "exact"
            ? `=?UTF-8?B?${Buffer.from("Approved bro").toString("base64")}?=\r\n\t=?UTF-8?B?${Buffer.from("ad subject").toString("base64")}?=`
            : "Different subject",
        },
      ] },
    }), { status: 200 });
  };

  const sent = await findSentGmailMessageByCorrelation({
    to: "records@example.gov",
    subject: "Approved broad subject",
  });
  assert.equal(sent.kind, "confirmed");
  assert.equal(sent.kind === "confirmed" ? sent.message.messageId : null, "exact");
  assert.equal(listUrls.length, 2);
  const query = new URL(listUrls[0]!, "https://local").searchParams.get("q");
  assert.equal(query, "in:sent to:records@example.gov");
  assert.equal(
    new URL(listUrls[0]!, "https://local").searchParams.get("includeSpamTrash"),
    "true",
  );
  assert.ok(methods.every((method) => method === "GET"), "confirmed Sent evidence causes no draft creation or resend");
});

test("broad Sent reconciliation marks plausible extra-recipient evidence uncertain", async () => {
  gmailDraftDependencies.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/messages?")) {
      return new Response(JSON.stringify({ messages: [{ id: "plausible" }] }), { status: 200 });
    }
    return new Response(JSON.stringify({
      id: "plausible",
      threadId: "thread-plausible",
      labelIds: ["SENT"],
      internalDate: "1788458400000",
      payload: { headers: [
        { name: "To", value: "records@example.gov, copy@example.gov" },
        { name: "Subject", value: "Plausible subject" },
      ] },
    }), { status: 200 });
  };
  assert.deepEqual(await findSentGmailMessageByCorrelation({
    to: "records@example.gov",
    subject: "Plausible subject",
  }), {
    kind: "uncertain",
    reason: "A plausible sent message has the expected recipient and subject plus additional recipients.",
  });
});

test("broad Sent reconciliation fails closed on multiple exact matches", async () => {
  gmailDraftDependencies.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/messages?")) {
      return new Response(JSON.stringify({
        messages: [{ id: "one" }, { id: "two" }],
      }), { status: 200 });
    }
    const id = url.match(/\/messages\/([^?]+)/)?.[1];
    return new Response(JSON.stringify({
      id,
      threadId: `thread-${id}`,
      labelIds: ["SENT"],
      internalDate: "1788458400000",
      payload: { headers: [
        { name: "To", value: "records@example.gov" },
        { name: "Subject", value: "Duplicate subject" },
      ] },
    }), { status: 200 });
  };
  assert.equal((await findSentGmailMessageByCorrelation({
    to: "records@example.gov",
    subject: "Duplicate subject",
  })).kind, "uncertain");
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

test("scans paginated drafts without q and confirms exact headers locally", async () => {
  const listUrls: string[] = [];
  gmailDraftDependencies.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/drafts?")) {
      listUrls.push(url);
      return new Response(JSON.stringify(
        url.includes("pageToken=next-page")
          ? { drafts: [{ id: "exact" }] }
          : { drafts: [{ id: "wrong-to" }, { id: "wrong-subject" }], nextPageToken: "next-page" },
      ), { status: 200 });
    }
    const id = url.match(/\/drafts\/([^?]+)/)?.[1];
    const headers = id === "wrong-to"
      ? [{ name: "To", value: "other@example.gov" }, { name: "Subject", value: "Request REQ-1" }]
      : id === "wrong-subject"
        ? [{ name: "To", value: "records@example.gov" }, { name: "Subject", value: "Request REQ-2" }]
        : [{ name: "To", value: "Records <records@example.gov>" }, { name: "Subject", value: "Request REQ-1" }];
    return new Response(JSON.stringify({
      id, message: { threadId: `thread-${id}`, payload: { headers } },
    }), { status: 200 });
  };

  const matches = await findGmailDraftsByCorrelation({
    to: "records@example.gov",
    subject: "Request REQ-1",
  });
  assert.deepEqual(matches, [{ draftId: "exact", threadId: "thread-exact" }]);
  assert.equal(listUrls.length, 2);
  assert.ok(listUrls.every((url) => !new URL(url, "https://local").searchParams.has("q")));
  assert.equal(new URL(listUrls[0]!, "https://local").searchParams.get("maxResults"), "100");
  assert.equal(new URL(listUrls[1]!, "https://local").searchParams.get("pageToken"), "next-page");
});

test("returns every locally confirmed exact draft match", async () => {
  gmailDraftDependencies.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/drafts?")) {
      return new Response(JSON.stringify({ drafts: [{ id: "one" }, { id: "two" }] }), { status: 200 });
    }
    const id = url.match(/\/drafts\/([^?]+)/)?.[1];
    return new Response(JSON.stringify({
      id,
      message: {
        threadId: `thread-${id}`,
        payload: { headers: [
          { name: "To", value: "records@example.gov" },
          { name: "Subject", value: "Request REQ-MULTIPLE" },
        ] },
      },
    }), { status: 200 });
  };
  assert.equal((await findGmailDraftsByCorrelation({
    to: "records@example.gov",
    subject: "Request REQ-MULTIPLE",
  })).length, 2);
});

test("scans beyond 500 drafts and follows pagination to completion", async () => {
  let listCalls = 0;
  let inFlightDetails = 0;
  let maximumInFlightDetails = 0;
  gmailDraftDependencies.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/drafts?")) {
      listCalls += 1;
      return new Response(JSON.stringify({
        drafts: Array.from({ length: 100 }, (_, index) => ({
          id: `draft-${listCalls}-${index}`,
        })),
        ...(listCalls < 6 ? { nextPageToken: `page-${listCalls}` } : {}),
      }), { status: 200 });
    }
    inFlightDetails += 1;
    maximumInFlightDetails = Math.max(maximumInFlightDetails, inFlightDetails);
    await new Promise((resolve) => setTimeout(resolve, 2));
    inFlightDetails -= 1;
    const id = url.match(/\/drafts\/([^?]+)/)?.[1];
    return new Response(JSON.stringify({
      id,
      message: {
        threadId: `thread-${id}`,
        payload: { headers: [
          { name: "To", value: "other@example.gov" },
          { name: "Subject", value: "Unrelated" },
        ] },
      },
    }), { status: 200 });
  };
  assert.deepEqual(await findGmailDraftsByCorrelation({
    to: "records@example.gov",
    subject: "Request REQ-BOUND",
  }), []);
  assert.equal(listCalls, 6);
  assert.ok(maximumInFlightDetails > 1);
  assert.ok(maximumInFlightDetails <= 15);
});