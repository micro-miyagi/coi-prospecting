import assert from "node:assert/strict";
import test from "node:test";
import {
  getEligibleSelectedRequests,
  hasGmailDraftBatchItems,
  isValidRecipientEmail,
  retainEligibleSelection,
  runGmailDraftBatch,
} from "./lib/gmail-draft-batch";

type RequestStub = {
  id: string;
};

test("stale selections are reduced to currently eligible requests", () => {
  const selectedIds = new Set(["RR-1", "RR-2", "RR-stale"]);
  const eligibleIds = new Set(["RR-1", "RR-2"]);
  const retained = retainEligibleSelection(selectedIds, eligibleIds);

  assert.deepEqual([...retained], ["RR-1", "RR-2"]);
  assert.deepEqual(
    getEligibleSelectedRequests(
      [{ id: "RR-1" }, { id: "RR-2" }],
      retained,
    ),
    [{ id: "RR-1" }, { id: "RR-2" }],
  );
});

test("empty Gmail draft batches cannot start", async () => {
  let calls = 0;
  assert.equal(hasGmailDraftBatchItems([]), false);
  const result = await runGmailDraftBatch([], async () => {
    calls += 1;
  });

  assert.equal(calls, 0);
  assert.deepEqual(result, {
    completed: 0,
    total: 0,
    successes: [],
    failures: [],
  });
});

test("frontend email eligibility matches the server limit and newline guard", () => {
  const localPart = "a".repeat(308);
  const valid = `${localPart}@example.gov`;
  assert.equal(valid.length, 320);
  assert.equal(isValidRecipientEmail(valid), true);
  assert.equal(isValidRecipientEmail(`${"a".repeat(309)}@example.gov`), false);
  assert.equal(isValidRecipientEmail("records\n@example.gov"), false);
});

test("Gmail draft batch processing is sequential and continues after failures", async () => {
  const requests: RequestStub[] = [
    { id: "RR-1" },
    { id: "RR-2" },
    { id: "RR-3" },
  ];
  const started: string[] = [];
  let active = 0;
  let maximumActive = 0;

  const result = await runGmailDraftBatch(requests, async (request) => {
    started.push(request.id);
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    await new Promise((resolve) => setTimeout(resolve, 10));
    active -= 1;
    if (request.id === "RR-2") {
      throw { data: { error: "Mailbox temporarily unavailable" } };
    }
  });

  assert.deepEqual(started, ["RR-1", "RR-2", "RR-3"]);
  assert.equal(maximumActive, 1);
  assert.deepEqual(result.successes, [{ id: "RR-1" }, { id: "RR-3" }]);
  assert.deepEqual(result.failures, [
    {
      request: { id: "RR-2" },
      error: "Mailbox temporarily unavailable",
    },
  ]);
});

test("failed Gmail draft requests can be retried independently", async () => {
  const attempts = new Map<string, number>();
  const requests: RequestStub[] = [{ id: "RR-1" }, { id: "RR-2" }];
  const createDraft = async (request: RequestStub) => {
    const attempt = (attempts.get(request.id) ?? 0) + 1;
    attempts.set(request.id, attempt);
    if (request.id === "RR-2" && attempt === 1) {
      throw { data: { error: "Temporary Gmail error" } };
    }
  };

  const first = await runGmailDraftBatch(requests, createDraft);
  assert.equal(first.successes.length, 1);
  assert.equal(first.failures.length, 1);

  const retry = await runGmailDraftBatch(
    first.failures.map((failure) => failure.request),
    createDraft,
  );
  assert.deepEqual(retry.successes, [{ id: "RR-2" }]);
  assert.deepEqual(retry.failures, []);
  assert.deepEqual(Object.fromEntries(attempts), { "RR-1": 1, "RR-2": 2 });
});