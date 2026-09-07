import assert from "node:assert/strict";
import test from "node:test";
import {
  runInboundReplySupervisor,
  type InboundReplySupervisorOptions,
} from "./reserved-vm";

function pausedSettings() {
  return { paused: true } as Awaited<ReturnType<NonNullable<InboundReplySupervisorOptions["readSettings"]>>>;
}

test("supervisor refuses absent or unpaused settings before any pass", async () => {
  for (const settings of [null, { paused: false }]) {
    let passCount = 0;
    await assert.rejects(
      runInboundReplySupervisor({
        readSettings: async () => settings as never,
        runPass: async () => ({ processed: ++passCount }),
      }),
      /settings row with paused=true/,
    );
    assert.equal(passCount, 0);
  }
});

test("supervisor serializes passes and waits between starts", async () => {
  let stopping = false;
  let active = 0;
  let maxActive = 0;
  let passes = 0;
  const waits: number[] = [];
  const events: object[] = [];
  const clock = [
    new Date("2026-01-01T00:00:00.000Z"),
    new Date("2026-01-01T00:00:02.000Z"),
    new Date("2026-01-01T00:10:00.000Z"),
    new Date("2026-01-01T00:10:01.000Z"),
  ];
  await runInboundReplySupervisor({
    readSettings: async () => pausedSettings(),
    now: () => clock.shift()!,
    runPass: async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      active -= 1;
      passes += 1;
      return { processed: passes };
    },
    wait: async (milliseconds) => {
      waits.push(milliseconds);
      if (passes === 2) stopping = true;
    },
    isStopping: () => stopping,
    logger: {
      info: (data) => events.push(data),
      error: (data) => events.push(data),
    },
  });
  assert.equal(passes, 2);
  assert.equal(maxActive, 1);
  assert.deepEqual(waits, [598_000, 599_000]);
  assert.deepEqual(
    events.map((event) => (event as { event: string }).event),
    ["pass-start", "pass-complete", "pass-start", "pass-complete"],
  );
});

test("supervisor logs failed passes and continues scheduling", async () => {
  let stopping = false;
  let attempts = 0;
  const events: object[] = [];
  await runInboundReplySupervisor({
    readSettings: async () => pausedSettings(),
    now: () => new Date("2026-01-01T00:00:00.000Z"),
    runPass: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("isolated failure");
      return { processed: 0 };
    },
    wait: async () => {
      if (attempts === 2) stopping = true;
    },
    isStopping: () => stopping,
    logger: {
      info: (data) => events.push(data),
      error: (data) => events.push(data),
    },
  });
  assert.equal(attempts, 2);
  assert.ok(events.some((event) => (event as { event: string }).event === "pass-failed"));
  assert.ok(events.some((event) => (event as { event: string }).event === "pass-complete"));
});