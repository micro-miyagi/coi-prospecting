import assert from "node:assert/strict";
import test from "node:test";
import {
  runStageOneSupervisor,
  type StageOneSupervisorOptions,
} from "./reserved-vm";

function pausedSettings() {
  return {
    id: "stage-1-gmail",
    paused: true,
    dailyLimit: 25,
    sendingDays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    windowStart: "09:00",
    windowEnd: "16:00",
    timeZone: "America/New_York",
    minimumSpacingMinutes: 10,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  } as Awaited<ReturnType<NonNullable<StageOneSupervisorOptions["readSettings"]>>>;
}

test("supervisor initializes only absent settings and runs when resumed", async () => {
  let stopping = false;
  let initializes = 0;
  let passes = 0;
  await runStageOneSupervisor({
    readSettings: async () => null,
    initializeSettings: async () => {
      initializes += 1;
      return pausedSettings()!;
    },
    runPass: async () => ({ processed: ++passes }),
    wait: async () => { stopping = true; },
    isStopping: () => stopping,
  });
  assert.equal(initializes, 1);
  assert.equal(passes, 1);

  stopping = false;
  await runStageOneSupervisor({
    readSettings: async () => ({ paused: false }) as never,
    initializeSettings: async () => {
      initializes += 1;
      return pausedSettings()!;
    },
    runPass: async () => ({ processed: ++passes }),
    wait: async () => { stopping = true; },
    isStopping: () => stopping,
  });
  assert.equal(initializes, 1);
  assert.equal(passes, 2);
});

test("activation force-pause uses supported pause operation and confirms persisted settings", async () => {
  let stopping = false;
  let paused = false;
  let pauseCalls = 0;
  let passes = 0;
  const events: object[] = [];

  await runStageOneSupervisor({
    forceActivationPause: true,
    readSettings: async () => ({ ...pausedSettings()!, paused }),
    pauseSettings: async () => {
      pauseCalls += 1;
      paused = true;
      return pausedSettings()!;
    },
    runPass: async () => {
      passes += 1;
      // Simulate a resume racing in after the previous confirmation.
      paused = false;
      return { processed: passes };
    },
    wait: async () => {
      if (passes === 2) stopping = true;
    },
    isStopping: () => stopping,
    logger: {
      info: (data) => events.push(data),
      error: (data) => events.push(data),
    },
  });

  assert.equal(pauseCalls, 2);
  assert.equal(passes, 2);
  const confirmations = events.filter((event) =>
    (event as { event?: string }).event === "activation-pause-confirmed",
  ) as Array<Record<string, unknown>>;
  assert.equal(confirmations.length, 2);
  const confirmation = confirmations[1]!;
  assert.equal(confirmation.paused, true);
  assert.equal(confirmation.dailyLimit, 25);
  assert.deepEqual(confirmation.sendingDays, [
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday",
  ]);
  assert.equal(typeof confirmation.databaseFingerprint, "string");
});

test("disabled activation force-pause preserves resumed settings", async () => {
  let stopping = false;
  let pauseCalls = 0;

  await runStageOneSupervisor({
    forceActivationPause: false,
    readSettings: async () => ({ ...pausedSettings()!, paused: false }),
    pauseSettings: async () => {
      pauseCalls += 1;
      return pausedSettings()!;
    },
    runPass: async () => ({ processed: 0 }),
    wait: async () => { stopping = true; },
    isStopping: () => stopping,
  });

  assert.equal(pauseCalls, 0);
});

test("timed-out settings preflight skips a pass and retries successfully", async () => {
  let stopping = false;
  let reads = 0;
  let passes = 0;
  let waits = 0;
  const events: object[] = [];

  await runStageOneSupervisor({
    readSettings: async () => {
      reads += 1;
      if (reads === 1) return await new Promise<never>(() => {});
      return pausedSettings();
    },
    runPass: async () => ({ processed: ++passes }),
    settingsPreflightTimeoutMs: 1,
    intervalMs: 10,
    wait: async () => {
      waits += 1;
      if (waits === 2) stopping = true;
    },
    isStopping: () => stopping,
    logger: {
      info: (data) => events.push(data),
      error: (data) => events.push(data),
    },
  });

  assert.equal(reads, 2);
  assert.equal(passes, 1);
  assert.equal(waits, 2);
  assert.deepEqual(
    events.filter((event) =>
      (event as { event: string }).event === "settings-preflight-failed",
    ).length,
    1,
  );
});

test("timed-out absent-settings initialization retries before running", async () => {
  let stopping = false;
  let initializations = 0;
  let passes = 0;
  let waits = 0;
  const events: object[] = [];

  await runStageOneSupervisor({
    readSettings: async () => null,
    initializeSettings: async () => {
      initializations += 1;
      if (initializations === 1) return await new Promise<never>(() => {});
      return pausedSettings()!;
    },
    runPass: async () => ({ processed: ++passes }),
    settingsPreflightTimeoutMs: 1,
    intervalMs: 10,
    wait: async () => {
      waits += 1;
      if (waits === 2) stopping = true;
    },
    isStopping: () => stopping,
    logger: {
      info: (data) => events.push(data),
      error: (data) => events.push(data),
    },
  });

  assert.equal(initializations, 2);
  assert.equal(passes, 1);
  assert.equal(waits, 2);
  assert.equal(
    events.filter((event) =>
      (event as { event: string }).event === "settings-preflight-failed",
    ).length,
    1,
  );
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
  await runStageOneSupervisor({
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
  await runStageOneSupervisor({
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