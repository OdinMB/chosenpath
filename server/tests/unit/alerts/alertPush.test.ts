import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { TestPushResult } from "core/types/api.js";
import type { NtfyPush, PublishOptions } from "../../../src/alerts/ntfy.js";
import type { PushClaim } from "../../../src/alerts/alertStore.js";
import type { PushSetting } from "../../../src/alerts/alertKinds.js";

/*
 * The push decision, in order: no topic, nothing; the kind's setting; the
 * claim on the alert's row (the noise rule); a slot under the daily cap, else
 * the claim is given back and the first alert the full cap turns away sends
 * the pause message instead. A failed publish releases nothing. A database
 * that can't answer falls back on the setting last read and an unclaimed push;
 * a crash's decision has a deadline.
 */

const claimAlertPush = jest.fn<(id: string, hours: number) => Promise<PushClaim | null>>();
const releaseAlertPush = jest.fn<(claim: PushClaim) => Promise<void>>();
const takePushSlot = jest.fn<(now: Date, request: { critical: boolean; kind: string }) => Promise<boolean>>();
const claimPushPause = jest.fn<(now: Date) => Promise<boolean>>();
const recordPushFailure = jest.fn<(reason: string, now: Date) => Promise<void>>();
const pushSettingFor = jest.fn<(kind: string) => Promise<PushSetting>>();
const cachedPushSettingFor = jest.fn<(kind: string) => PushSetting>();
const publishNtfy = jest.fn<(push: NtfyPush, options?: PublishOptions) => Promise<TestPushResult>>();
const pushConfigured = jest.fn<() => boolean>();

jest.unstable_mockModule("../../../src/alerts/alertStore.js", () => ({
  claimAlertPush,
  releaseAlertPush,
  truncateAlertMessage: (message: string) => message,
}));
jest.unstable_mockModule("../../../src/alerts/pushDays.js", () => ({
  DAILY_PUSH_CAP: 50,
  takePushSlot,
  claimPushPause,
  recordPushFailure,
  readPushDay: jest.fn(),
}));
jest.unstable_mockModule("../../../src/alerts/pushSettings.js", () => ({
  pushSettingFor,
  cachedPushSettingFor,
  listPushSettings: jest.fn(),
}));
jest.unstable_mockModule("../../../src/alerts/ntfy.js", () => ({ publishNtfy, pushConfigured }));

const { pushAlert, pushDeadline, REPUSH_AFTER_HOURS, sendTestPush, CRASH_DECISION_MS } = await import(
  "../../../src/alerts/alertPush.js"
);

const NOW = new Date("2026-12-08T15:00:00Z");
const TURN = { kind: "story_turn_failed" as const, title: "Story turns failing", message: "A turn failed.", link: "/admin/stories" };
const CRASH = { kind: "process_crash" as const, title: "Server crashed", message: "uncaughtException: TypeError.", link: null };
const CLAIM: PushClaim = { id: "alert-1", claimed: "2026-12-08 15:00:00+00", previous: null };

const pushed = () => publishNtfy.mock.calls.map(([push]) => push);

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  pushConfigured.mockReturnValue(true);
  pushSettingFor.mockResolvedValue({ enabled: true, priority: 4 });
  cachedPushSettingFor.mockReturnValue({ enabled: true, priority: 4 });
  claimAlertPush.mockResolvedValue(CLAIM);
  releaseAlertPush.mockResolvedValue(undefined);
  takePushSlot.mockResolvedValue(true);
  claimPushPause.mockResolvedValue(false);
  recordPushFailure.mockResolvedValue(undefined);
  publishNtfy.mockResolvedValue({ ok: true });
});

afterEach(() => {
  jest.restoreAllMocks();
  for (const mock of [claimAlertPush, releaseAlertPush, takePushSlot, claimPushPause, recordPushFailure, pushSettingFor, cachedPushSettingFor, publishNtfy, pushConfigured]) {
    mock.mockReset();
  }
});

describe("pushAlert", () => {
  it("does nothing without a topic", async () => {
    pushConfigured.mockReturnValue(false);

    await pushAlert(TURN, "alert-1", { now: NOW });

    expect(pushSettingFor).not.toHaveBeenCalled();
    expect(claimAlertPush).not.toHaveBeenCalled();
    expect(publishNtfy).not.toHaveBeenCalled();
  });

  it("pushes a new alert at its kind's priority, with its severity, after claiming it and taking a slot", async () => {
    pushSettingFor.mockResolvedValue({ enabled: true, priority: 5 });

    await pushAlert(TURN, "alert-1", { now: NOW });

    expect(claimAlertPush).toHaveBeenCalledWith("alert-1", REPUSH_AFTER_HOURS);
    expect(takePushSlot).toHaveBeenCalledWith(NOW, { critical: false, kind: "story_turn_failed" });
    expect(pushed()).toEqual([
      { title: TURN.title, message: TURN.message, severity: "warning", priority: 5, link: "/admin/stories" },
    ]);
    expect(publishNtfy.mock.calls[0]?.[1]).toBeUndefined();
  });

  it("pushes nothing for a kind switched off, and claims nothing", async () => {
    pushSettingFor.mockResolvedValue({ enabled: false, priority: 4 });

    await pushAlert(TURN, "alert-1", { now: NOW });

    expect(claimAlertPush).not.toHaveBeenCalled();
    expect(publishNtfy).not.toHaveBeenCalled();
  });

  it("pushes nothing for a repeat within the window (the claim is refused), and takes no slot", async () => {
    claimAlertPush.mockResolvedValue(null);

    await pushAlert(TURN, "alert-1", { now: NOW });

    expect(takePushSlot).not.toHaveBeenCalled();
    expect(publishNtfy).not.toHaveBeenCalled();
  });

  it("asks a critical alert's slot as critical, so the cap never turns it away", async () => {
    await pushAlert(CRASH, "alert-2", { now: NOW });

    expect(takePushSlot).toHaveBeenCalledWith(NOW, { critical: true, kind: "process_crash" });
    expect(pushed()[0]?.severity).toBe("critical");
  });

  it("gives the claim back when the cap turns the push away, and sends the pause message once claimed", async () => {
    takePushSlot.mockResolvedValue(false);
    claimPushPause.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await pushAlert(TURN, "alert-1", { now: NOW });
    await pushAlert(TURN, "alert-3", { now: NOW });

    expect(releaseAlertPush).toHaveBeenCalledTimes(2);
    expect(releaseAlertPush).toHaveBeenCalledWith(CLAIM);
    expect(pushed()).toHaveLength(1);
    expect(pushed()[0]?.title).toBe("Push paused until tomorrow (UTC)");
  });

  it("releases nothing when the publish fails, and records the short reason", async () => {
    publishNtfy.mockResolvedValue({ ok: false, reason: "HTTP 401" });

    await pushAlert(TURN, "alert-1", { now: NOW });

    expect(releaseAlertPush).not.toHaveBeenCalled();
    expect(recordPushFailure).toHaveBeenCalledWith("HTTP 401", NOW);
  });

  it("pushes an alert whose recording failed unclaimed", async () => {
    await pushAlert(TURN, null, { now: NOW });

    expect(claimAlertPush).not.toHaveBeenCalled();
    expect(pushed()).toHaveLength(1);
  });

  it("pushes unclaimed when the claim itself fails", async () => {
    claimAlertPush.mockRejectedValue(new Error("connection terminated"));

    await pushAlert(TURN, "alert-1", { now: NOW });

    expect(pushed()).toHaveLength(1);
  });

  it("falls back on the setting last read when the settings can't be read, so a kind switched off stays off", async () => {
    pushSettingFor.mockRejectedValue(new Error("connection refused"));
    cachedPushSettingFor.mockReturnValue({ enabled: false, priority: 4 });

    await pushAlert(TURN, "alert-1", { now: NOW });

    expect(cachedPushSettingFor).toHaveBeenCalledWith("story_turn_failed");
    expect(publishNtfy).not.toHaveBeenCalled();
  });

  it("never throws, whatever fails", async () => {
    takePushSlot.mockRejectedValue(new Error("boom"));
    publishNtfy.mockRejectedValue(new Error("boom"));

    await expect(pushAlert(TURN, "alert-1", { now: NOW })).resolves.toBeUndefined();
  });
});

describe("a crash's deadline", () => {
  it("gives only a crash a deadline", () => {
    expect(pushDeadline("process_crash", 1000)).toBe(1000 + CRASH_DECISION_MS);
    expect(pushDeadline("story_turn_failed", 1000)).toBeNull();
  });

  it("publishes by the setting last read, unclaimed and with one short attempt, once the database misses the deadline", async () => {
    pushSettingFor.mockImplementation(() => new Promise(() => undefined));
    cachedPushSettingFor.mockReturnValue({ enabled: true, priority: 5 });

    const started = Date.now();
    await pushAlert(CRASH, "alert-2", { now: NOW, deadline: Date.now() + 30 });

    expect(Date.now() - started).toBeLessThan(1000);
    expect(pushed()).toEqual([expect.objectContaining({ title: "Server crashed", priority: 5, severity: "critical" })]);
    expect(publishNtfy.mock.calls[0]?.[1]).toEqual({ timeoutMs: 2000, retry: false });
    expect(takePushSlot).not.toHaveBeenCalled();
  });

  it("goes through the claim and the cap while the database answers in time", async () => {
    await pushAlert(CRASH, "alert-2", { now: NOW, deadline: Date.now() + 500 });

    expect(claimAlertPush).toHaveBeenCalled();
    expect(takePushSlot).toHaveBeenCalled();
    expect(pushed()).toHaveLength(1);
  });

  it("pushes nothing past the deadline for a kind last read as off", async () => {
    pushSettingFor.mockImplementation(() => new Promise(() => undefined));
    cachedPushSettingFor.mockReturnValue({ enabled: false, priority: 4 });

    await pushAlert(CRASH, "alert-2", { now: NOW, deadline: Date.now() + 10 });

    expect(publishNtfy).not.toHaveBeenCalled();
  });
});

describe("sendTestPush", () => {
  it("publishes past the settings, the claim and the cap", async () => {
    pushSettingFor.mockResolvedValue({ enabled: false, priority: 1 });
    takePushSlot.mockResolvedValue(false);

    expect(await sendTestPush(NOW)).toEqual({ ok: true });
    expect(pushed()[0]?.title).toBe("Test notification");
    expect(takePushSlot).not.toHaveBeenCalled();
    expect(claimAlertPush).not.toHaveBeenCalled();
  });

  it("records a failed test push like any other", async () => {
    publishNtfy.mockResolvedValue({ ok: false, reason: "timed out" });

    expect(await sendTestPush(NOW)).toEqual({ ok: false, reason: "timed out" });
    expect(recordPushFailure).toHaveBeenCalledWith("timed out", NOW);
  });
});
