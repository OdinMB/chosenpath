import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { PushPriority, TestPushResult } from "core/types/api.js";
import type { NtfyPush, PublishOptions } from "../../../src/alerts/ntfy.js";
import type { PushClaim } from "../../../src/alerts/alertStore.js";
import type { PushSetting } from "../../../src/alerts/alertKinds.js";
import type { BundleRow } from "../../../src/alerts/alertBundle.js";
import type { PushableAlert } from "../../../src/alerts/alertPush.js";

/*
 * The push decision, in order: no topic, nothing; the kind's setting; a
 * bundled kind goes into the day's bundle and never pushes here; the claim on
 * the alert's row (the noise rule); a slot under the daily cap, which never
 * turns away priority 3 and above, else the claim is given back and the first
 * alert the full cap turns away sends the pause message instead. An early
 * ping or a milestone pushes now at 2, and goes into the bundle when the cap
 * turns it away. A failed publish releases nothing. A database that can't
 * answer falls back on the setting last read and an unclaimed push; a crash's
 * decision has a deadline. The hourly tick publishes a claimed bundle.
 */

const claimAlertPush = jest.fn<(id: string, hours: number) => Promise<PushClaim | null>>();
const releaseAlertPush = jest.fn<(claim: PushClaim) => Promise<void>>();
const takePushSlot = jest.fn<(now: Date, request: { exempt: boolean; kind: string }) => Promise<boolean>>();
const claimPushPause = jest.fn<(now: Date) => Promise<boolean>>();
const recordPushFailure = jest.fn<(reason: string, now: Date) => Promise<void>>();
const pushSettingFor = jest.fn<(kind: string) => Promise<PushSetting>>();
const cachedPushSettingFor = jest.fn<(kind: string) => PushSetting>();
const publishNtfy = jest.fn<(push: NtfyPush, options?: PublishOptions) => Promise<TestPushResult>>();
const pushConfigured = jest.fn<() => boolean>();
const addToBundle = jest.fn<(kind: string, name: string, priority: PushPriority, now: Date) => Promise<void>>();
const claimBundle = jest.fn<(day: string) => Promise<boolean>>();
const readBundle = jest.fn<(day: string) => Promise<BundleRow[]>>();

jest.unstable_mockModule("../../../src/alerts/alertStore.js", () => ({ claimAlertPush, releaseAlertPush }));
jest.unstable_mockModule("../../../src/alerts/pushDays.js", () => ({
  DAILY_PUSH_CAP: 50,
  takePushSlot,
  claimPushPause,
  recordPushFailure,
  readPushDay: jest.fn(),
  utcDay: (now: Date) => now.toISOString().slice(0, 10),
}));
jest.unstable_mockModule("../../../src/alerts/pushSettings.js", () => ({
  pushSettingFor,
  cachedPushSettingFor,
  listPushSettings: jest.fn(),
}));
jest.unstable_mockModule("../../../src/alerts/ntfy.js", () => ({ publishNtfy, pushConfigured }));
const bundleModule = await import("../../../src/alerts/alertBundle.js");
jest.unstable_mockModule("../../../src/alerts/alertBundle.js", () => ({
  ...bundleModule,
  addToBundle,
  claimBundle,
  readBundle,
}));

const { pushAlert, pushDeadline, publishBundles, REPUSH_AFTER_HOURS, sendTestPush, CRASH_DECISION_MS } = await import(
  "../../../src/alerts/alertPush.js"
);

const NOW = new Date("2026-12-08T15:00:00Z");
const TURN: PushableAlert = {
  kind: "story_turn_failed",
  text: { title: "Story turns failing", message: "A turn failed." },
  bundleName: "",
  link: "/admin/stories",
};
const CRASH: PushableAlert = {
  kind: "process_crash",
  text: { title: "Server crashed", message: "An unhandled error stopped the server." },
  bundleName: "",
  link: null,
};
const FEEDBACK: PushableAlert = {
  kind: "feedback_received",
  text: { title: "New feedback: issue", message: "Thumbs down" },
  bundleName: "issue",
  link: "/admin/feedback",
};
const CLAIM: PushClaim = { id: "alert-1", claimed: "2026-12-08 15:00:00+00", previous: null };
const ON_AT = (priority: PushPriority, delivery: PushSetting["delivery"] = "now"): PushSetting => ({
  enabled: true,
  priority,
  delivery,
});

const pushed = () => publishNtfy.mock.calls.map(([push]) => push);

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  pushConfigured.mockReturnValue(true);
  pushSettingFor.mockResolvedValue(ON_AT(4));
  cachedPushSettingFor.mockReturnValue(ON_AT(4));
  claimAlertPush.mockResolvedValue(CLAIM);
  releaseAlertPush.mockResolvedValue(undefined);
  takePushSlot.mockResolvedValue(true);
  claimPushPause.mockResolvedValue(false);
  recordPushFailure.mockResolvedValue(undefined);
  publishNtfy.mockResolvedValue({ ok: true });
  addToBundle.mockResolvedValue(undefined);
  claimBundle.mockResolvedValue(false);
  readBundle.mockResolvedValue([]);
});

afterEach(() => {
  jest.restoreAllMocks();
  for (const mock of [
    claimAlertPush,
    releaseAlertPush,
    takePushSlot,
    claimPushPause,
    recordPushFailure,
    pushSettingFor,
    cachedPushSettingFor,
    publishNtfy,
    pushConfigured,
    addToBundle,
    claimBundle,
    readBundle,
  ]) {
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

  it("pushes a new alert's template at its kind's priority, after claiming it and taking a slot", async () => {
    pushSettingFor.mockResolvedValue(ON_AT(2));

    await pushAlert(TURN, "alert-1", { now: NOW });

    expect(claimAlertPush).toHaveBeenCalledWith("alert-1", REPUSH_AFTER_HOURS);
    expect(takePushSlot).toHaveBeenCalledWith(NOW, { exempt: false, kind: "story_turn_failed" });
    expect(pushed()).toEqual([
      { title: "Story turns failing", message: "A turn failed.", priority: 2, goodNews: false, link: "/admin/stories" },
    ]);
    expect(publishNtfy.mock.calls[0]?.[1]).toBeUndefined();
  });

  it("pushes nothing for a kind switched off, and claims nothing", async () => {
    pushSettingFor.mockResolvedValue({ enabled: false, priority: 4, delivery: "now" });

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

  it.each([3, 4, 5] as const)("asks a slot at priority %i as exempt, so the cap never turns it away", async (priority) => {
    pushSettingFor.mockResolvedValue(ON_AT(priority));

    await pushAlert(TURN, "alert-2", { now: NOW });

    expect(takePushSlot).toHaveBeenCalledWith(NOW, { exempt: true, kind: "story_turn_failed" });
  });

  it("gives the claim back when the cap turns the push away, and sends the pause message once claimed, at 2", async () => {
    pushSettingFor.mockResolvedValue(ON_AT(2));
    takePushSlot.mockResolvedValue(false);
    claimPushPause.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await pushAlert(TURN, "alert-1", { now: NOW });
    await pushAlert(TURN, "alert-3", { now: NOW });

    expect(releaseAlertPush).toHaveBeenCalledTimes(2);
    expect(releaseAlertPush).toHaveBeenCalledWith(CLAIM);
    expect(pushed()).toHaveLength(1);
    expect(pushed()[0]).toMatchObject({ title: "Push paused until tomorrow (UTC)", priority: 2 });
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
    cachedPushSettingFor.mockReturnValue({ enabled: false, priority: 4, delivery: "now" });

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

describe("a bundled kind", () => {
  beforeEach(() => {
    pushSettingFor.mockResolvedValue(ON_AT(2, "bundled"));
    cachedPushSettingFor.mockReturnValue(ON_AT(2, "bundled"));
  });

  it("goes into the day's bundle under its name and never publishes on its own", async () => {
    await pushAlert(FEEDBACK, "alert-1", { now: NOW });

    expect(addToBundle).toHaveBeenCalledWith("feedback_received", "issue", 2, NOW);
    expect(claimAlertPush).not.toHaveBeenCalled();
    expect(takePushSlot).not.toHaveBeenCalled();
    expect(publishNtfy).not.toHaveBeenCalled();
  });

  it("is lost, not pushed, when it could not be recorded", async () => {
    await pushAlert(FEEDBACK, null, { now: NOW });

    expect(addToBundle).not.toHaveBeenCalled();
    expect(publishNtfy).not.toHaveBeenCalled();
  });

  it("never publishes while the database is down, by the setting last read", async () => {
    pushSettingFor.mockRejectedValue(new Error("connect ECONNREFUSED"));
    addToBundle.mockRejectedValue(new Error("connect ECONNREFUSED"));

    await pushAlert(FEEDBACK, null, { now: NOW });
    await pushAlert(FEEDBACK, "alert-1", { now: NOW });

    expect(publishNtfy).not.toHaveBeenCalled();
  });

  it("never publishes past a crash deadline either", async () => {
    pushSettingFor.mockImplementation(() => new Promise(() => undefined));

    await pushAlert(FEEDBACK, null, { now: NOW, deadline: Date.now() + 10 });

    expect(publishNtfy).not.toHaveBeenCalled();
  });
});

describe("an early ping or a milestone", () => {
  const PING: PushableAlert = {
    ...FEEDBACK,
    text: { title: "New feedback: issue (#3)", message: "Thumbs down" },
    highlight: { type: "ping", number: 3 },
  };

  it("pushes now at 2 as good news, even for a bundled kind set to 1", async () => {
    pushSettingFor.mockResolvedValue(ON_AT(1, "bundled"));

    await pushAlert(PING, "alert-1", { now: NOW });

    expect(addToBundle).not.toHaveBeenCalled();
    expect(takePushSlot).toHaveBeenCalledWith(NOW, { exempt: false, kind: "feedback_received" });
    expect(pushed()).toEqual([expect.objectContaining({ title: "New feedback: issue (#3)", priority: 2, goodNews: true })]);
  });

  it("follows the kind's switch", async () => {
    pushSettingFor.mockResolvedValue({ enabled: false, priority: 2, delivery: "bundled" });

    await pushAlert(PING, "alert-1", { now: NOW });

    expect(publishNtfy).not.toHaveBeenCalled();
    expect(addToBundle).not.toHaveBeenCalled();
  });

  it("goes into the day's bundle when the cap turns it away", async () => {
    takePushSlot.mockResolvedValue(false);

    await pushAlert(PING, "alert-1", { now: NOW });

    expect(releaseAlertPush).toHaveBeenCalledWith(CLAIM);
    expect(addToBundle).toHaveBeenCalledWith("feedback_received", "issue", 2, NOW);
    expect(publishNtfy).not.toHaveBeenCalled();
  });
});

describe("a crash's deadline", () => {
  it("gives only a crash a deadline", () => {
    expect(pushDeadline("process_crash", 1000)).toBe(1000 + CRASH_DECISION_MS);
    expect(pushDeadline("story_turn_failed", 1000)).toBeNull();
  });

  it("publishes by the setting last read, unclaimed and with one short attempt, once the database misses the deadline", async () => {
    pushSettingFor.mockImplementation(() => new Promise(() => undefined));
    cachedPushSettingFor.mockReturnValue(ON_AT(5));

    const started = Date.now();
    await pushAlert(CRASH, "alert-2", { now: NOW, deadline: Date.now() + 30 });

    expect(Date.now() - started).toBeLessThan(1000);
    expect(pushed()).toEqual([expect.objectContaining({ title: "Server crashed", priority: 5 })]);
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
    cachedPushSettingFor.mockReturnValue({ enabled: false, priority: 4, delivery: "now" });

    await pushAlert(CRASH, "alert-2", { now: NOW, deadline: Date.now() + 10 });

    expect(publishNtfy).not.toHaveBeenCalled();
  });
});

describe("publishBundles, the hourly tick", () => {
  const ROWS: BundleRow[] = [
    { kind: "feedback_received", name: "issue", count: 2, priority: 2 },
    { kind: "account_created", name: "", count: 5, priority: 1 },
  ];

  it("publishes a claimed day's bundle with its sequence id, taking a slot below 3", async () => {
    claimBundle.mockImplementation(async (day) => day === "2026-12-08");
    readBundle.mockResolvedValue(ROWS);

    await publishBundles(NOW);

    expect(claimBundle.mock.calls.map(([day]) => day)).toEqual(["2026-12-07", "2026-12-08"]);
    expect(takePushSlot).toHaveBeenCalledWith(NOW, { exempt: false, kind: "bundle" });
    expect(pushed()).toEqual([
      expect.objectContaining({ priority: 2, sequenceId: "chosenpath-2026-12-08", link: "/admin/notices" }),
    ]);
  });

  it("publishes nothing when no day is claimed, or without a topic", async () => {
    await publishBundles(NOW);
    pushConfigured.mockReturnValue(false);
    claimBundle.mockResolvedValue(true);
    await publishBundles(NOW);

    expect(publishNtfy).not.toHaveBeenCalled();
  });

  it("stops updating once the cap is used, sending the pause message if it is the first turned away", async () => {
    claimBundle.mockResolvedValue(true);
    readBundle.mockResolvedValue(ROWS);
    takePushSlot.mockResolvedValue(false);
    claimPushPause.mockResolvedValueOnce(true).mockResolvedValue(false);

    await publishBundles(NOW);

    expect(pushed().map((push) => push.title)).toEqual(["Push paused until tomorrow (UTC)"]);
  });
});

describe("sendTestPush", () => {
  it("publishes past the settings, the claim and the cap", async () => {
    pushSettingFor.mockResolvedValue({ enabled: false, priority: 1, delivery: "bundled" });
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
