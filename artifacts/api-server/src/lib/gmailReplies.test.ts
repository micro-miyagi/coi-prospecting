import assert from "node:assert/strict";
import test from "node:test";
import {
  hasExactCorrelationToken,
  selectThreadMessageIds,
} from "./gmailReplies";

test("keeps a saved-thread reply beyond the first 25 mailbox messages", () => {
  const messages = Array.from({ length: 30 }, (_, index) => ({
    id: `message-${index + 1}`,
  }));

  assert.equal(selectThreadMessageIds(messages).includes("message-30"), true);
  assert.equal(selectThreadMessageIds(messages).length, 30);
});

test("matches a complete correlation token but not a longer identifier", () => {
  assert.equal(
    hasExactCorrelationToken("Re: NY-PRR-000123 records response", "NY-PRR-000123"),
    true,
  );
  assert.equal(
    hasExactCorrelationToken("Re: NY-PRR-0001234 records response", "NY-PRR-000123"),
    false,
  );
  assert.equal(
    hasExactCorrelationToken("Re: NY-PRR-000123-4 records response", "NY-PRR-000123"),
    false,
  );
  assert.equal(
    hasExactCorrelationToken("Re: NY-PRR-000123_extra records response", "NY-PRR-000123"),
    false,
  );
  assert.equal(
    hasExactCorrelationToken("Re: (NY-PRR-000123), records response", "NY-PRR-000123"),
    true,
  );
});

test("thread replies do not need a correlation token", () => {
  const messages = [{ id: "plain-reply-without-request-id" }];
  assert.deepEqual(selectThreadMessageIds(messages), [
    "plain-reply-without-request-id",
  ]);
});