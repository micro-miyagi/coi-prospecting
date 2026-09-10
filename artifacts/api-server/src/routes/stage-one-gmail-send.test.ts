import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import app from "../app";
import { stageOneGmailSendRouteOperations } from "./stage-one-gmail-send";

test("queue status exposes persisted engine state and automatic worker failures", async (context) => {
  const server = app.listen(0);
  context.after(() => server.close());

  const address = server.address() as AddressInfo;
  const response = await fetch(
    `http://127.0.0.1:${address.port}/api/stage-one-gmail-send-queue`,
  );
  assert.equal(response.status, 200);

  const body = await response.json() as {
    settings: { paused: boolean };
    counts: { automaticFailed: number };
  };
  assert.equal(typeof body.settings.paused, "boolean");
  assert.equal(typeof body.counts.automaticFailed, "number");
  assert.ok(body.counts.automaticFailed >= 0);
});

test("pause route delegates to the supported pause operation", async (context) => {
  const originalPause = stageOneGmailSendRouteOperations.pauseSettings;
  const server = app.listen(0);
  context.after(() => {
    stageOneGmailSendRouteOperations.pauseSettings = originalPause;
    server.close();
  });

  let calls = 0;
  stageOneGmailSendRouteOperations.pauseSettings = async () => {
    calls += 1;
    return {
      id: "stage-1-gmail",
      paused: true,
      dailyLimit: 19,
      sendingDays: ["Tuesday", "Thursday"],
      windowStart: "10:00",
      windowEnd: "15:00",
      timeZone: "America/New_York",
      minimumSpacingMinutes: 13,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-02T00:00:00.000Z"),
    };
  };

  const address = server.address() as AddressInfo;
  const response = await fetch(
    `http://127.0.0.1:${address.port}/api/stage-one-gmail-send-queue/pause`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmed: true }),
    },
  );

  assert.equal(response.status, 200);
  assert.equal(calls, 1);
  assert.deepEqual(await response.json(), {
    paused: true,
    dailyLimit: 19,
    sendingDays: ["Tuesday", "Thursday"],
    windowStart: "10:00",
    windowEnd: "15:00",
    timeZone: "America/New_York",
    minimumSpacingMinutes: 13,
    updatedAt: "2026-01-02T00:00:00.000Z",
  });
});

test("resume route delegates after explicit confirmation", async (context) => {
  const originalResume = stageOneGmailSendRouteOperations.resumeSettings;
  const server = app.listen(0);
  context.after(() => {
    stageOneGmailSendRouteOperations.resumeSettings = originalResume;
    server.close();
  });
  let calls = 0;
  stageOneGmailSendRouteOperations.resumeSettings = async () => {
    calls += 1;
    return {
      id: "stage-1-gmail",
      paused: false,
      dailyLimit: 19,
      sendingDays: ["Tuesday", "Thursday"],
      windowStart: "10:00",
      windowEnd: "15:00",
      timeZone: "America/New_York",
      minimumSpacingMinutes: 13,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-03T00:00:00.000Z"),
    };
  };

  const address = server.address() as AddressInfo;
  const response = await fetch(
    `http://127.0.0.1:${address.port}/api/stage-one-gmail-send-queue/resume`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmed: true }),
    },
  );

  assert.equal(response.status, 200);
  assert.equal(calls, 1);
  assert.deepEqual(await response.json(), {
    paused: false,
    dailyLimit: 19,
    sendingDays: ["Tuesday", "Thursday"],
    windowStart: "10:00",
    windowEnd: "15:00",
    timeZone: "America/New_York",
    minimumSpacingMinutes: 13,
    updatedAt: "2026-01-03T00:00:00.000Z",
  });
});