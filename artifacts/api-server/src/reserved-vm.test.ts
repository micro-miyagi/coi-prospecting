import assert from "node:assert/strict";
import type { Server } from "node:http";
import test from "node:test";
import {
  startApiAndCheckCoiRenderer,
  runStageOneSupervisor,
  type StageOneSupervisorOptions,
} from "./reserved-vm";

type SupervisorSettings = NonNullable<
  Awaited<ReturnType<NonNullable<StageOneSupervisorOptions["readSettings"]>>>
>;

function pausedSettings(): SupervisorSettings {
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
  };
}

function runningSettings(): SupervisorSettings {
  return { ...pausedSettings(), paused: false };
}

test("renderer startup failure logs an actionable error after API health is available", async () => {
  let healthEndpointAvailable = false;
  const server = {} as Server;
  const events: Array<{ data: object; message: string }> = [];

  const started = await startApiAndCheckCoiRenderer({
    startApiServer: () => {
      healthEndpointAvailable = true;
      return server;
    },
    ensureRendererReady: async () => {
      assert.equal(healthEndpointAvailable, true, "API must start before renderer check");
      return false;
    },
    getRendererReadiness: () => ({
      ready: false,
      checkedAt: new Date("2026-01-01T00:00:00.000Z"),
      retryAfter: new Date("2026-01-01T00:01:00.000Z"),
      error: "native canvas binding is missing",
      buildId: "test-renderer-build",
    }),
    logger: {
      info: (data, message) => events.push({ data, message }),
      error: (data, message) => events.push({ data, message }),
    },
  });

  assert.equal(started, server);
  assert.equal(healthEndpointAvailable, true);
  assert.deepEqual(events, [{
    data: {
      event: "coi-renderer-check",
      buildId: "test-renderer-build",
      result: "unavailable",
      retryAfter: "2026-01-01T00:01:00.000Z",
      error: "native canvas binding is missing",
    },
    message: "Reserved VM COI renderer startup check failed; API remains available and COI work must be deferred",
  }]);
});

test("supervisor persists pause, starts once after resume, and pauses before the next pass", async () => {
  let stopping = false;
  let initializes = 0;
  let passes = 0;
  let waits = 0;
  let persisted: SupervisorSettings | null = null;
  const admissions: boolean[] = [];
  const events: object[] = [];
  await runStageOneSupervisor({
    readSettings: async () => persisted,
    initializeSettings: async () => {
      initializes += 1;
      persisted = pausedSettings();
      return persisted;
    },
    runPass: async (admittedSettings) => {
      admissions.push(admittedSettings.paused);
      persisted = pausedSettings();
      return { processed: ++passes };
    },
    wait: async () => {
      waits += 1;
      if (waits === 1) persisted = runningSettings();
      else if (waits === 3) stopping = true;
    },
    isStopping: () => stopping,
    logger: {
      info: (data) => events.push(data),
      error: (data) => events.push(data),
    },
  });

  assert.equal(initializes, 1);
  assert.equal(passes, 1);
  assert.deepEqual(admissions, [false]);
  assert.equal(waits, 3);
  assert.deepEqual(
    events.map((event) => (event as { event: string }).event),
    ["engine-paused", "pass-start", "pass-complete", "engine-paused"],
  );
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
      return runningSettings();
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
      return runningSettings();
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
    readSettings: async () => runningSettings(),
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
    readSettings: async () => runningSettings(),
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