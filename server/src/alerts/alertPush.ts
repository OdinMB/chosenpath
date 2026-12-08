import type { AlertPushStatus, TestPushResult } from "core/types/api.js";
import { beforeDeadline, DeadlineExceededError } from "shared/deadline.js";
import { Logger } from "shared/logger.js";
import { kindEntry, type AlertKind, type PushSetting } from "./alertKinds.js";
import { claimAlertPush, releaseAlertPush, truncateAlertMessage, type PushClaim } from "./alertStore.js";
import { failureReason } from "./failureReason.js";
import { publishNtfy, pushConfigured, type NtfyPush, type PublishOptions } from "./ntfy.js";
import { claimPushPause, DAILY_PUSH_CAP, readPushDay, recordPushFailure, takePushSlot } from "./pushDays.js";
import { cachedPushSettingFor, listPushSettings, pushSettingFor } from "./pushSettings.js";

/*
 * Whether and how an owner alert goes out as a push (.context/owner-alerts.md,
 * "Push"), the second step of notify(): the decision (the kind's setting, the
 * claim on the alert's row, the noise rule, a slot under the daily cap in
 * pushDays.ts), then the ntfy publish. Also the settings page's status and its
 * test push.
 *
 * Never throws and never waits long (ntfy.ts bounds the publish), so notify()
 * keeps its contract. A database error falls back on the setting last read,
 * an unclaimed push and an in-process count, so an alert raised while the
 * database is down still reaches the owner. A crash's decision has a deadline
 * (pushDeadline), so a hanging database can't hold its push past it either.
 */

const log = Logger.forService("AlertPush");

/** A repeat of an alert still unseen pushes again only this long after its last push. */
export const REPUSH_AFTER_HOURS = 24;
/**
 * A crash's recording and push decision wait at most this long on the
 * database, then it publishes by the setting last read: the process exits
 * 3 s after a crash (processCrash.ts).
 */
export const CRASH_DECISION_MS = 500;
/** A crash's publish: one attempt, short enough to fit what is left of the 3 s after the decision. */
const CRASH_PUBLISH: PublishOptions = { timeoutMs: 2000, retry: false };

const PAUSED: NtfyPush = {
  title: "Push paused until tomorrow (UTC)",
  message: `${DAILY_PUSH_CAP} pushes went out today, the daily limit. Alerts are still recorded on the Notices page, and critical ones still push; the rest resume at midnight UTC.`,
  severity: "warning",
  priority: 4,
  link: "/admin/notices",
};

const TEST: NtfyPush = {
  title: "Test notification",
  message: "Push notifications from Chosen Path reach this device.",
  severity: "info",
  priority: 3,
  link: "/admin/notices/push",
};

/** What a push is made of: the alert as notify() was given it. */
export interface PushableAlert {
  kind: AlertKind;
  title: string;
  message: string;
  link?: string | null;
}

// Kinds raised as the process dies, 3 s before it exits: a hanging database must not use them up
const DEADLINE_KINDS: ReadonlySet<AlertKind> = new Set<AlertKind>(["process_crash"]);

/** The deadline (ms since the epoch) for an alert's recording and push decision: CRASH_DECISION_MS from now for a crash, none otherwise. */
export function pushDeadline(kind: AlertKind, now = Date.now()): number | null {
  return DEADLINE_KINDS.has(kind) ? now + CRASH_DECISION_MS : null;
}

async function settingFor(kind: AlertKind): Promise<PushSetting> {
  try {
    return await pushSettingFor(kind);
  } catch (error) {
    log.warn(`push settings unavailable (${failureReason(error)}): using the setting last read`);
    return cachedPushSettingFor(kind);
  }
}

/** The alert's claim, "refused" within the noise rule, or null when it can't be made (the push goes unclaimed). */
async function claim(alertId: string): Promise<PushClaim | "refused" | null> {
  try {
    return (await claimAlertPush(alertId, REPUSH_AFTER_HOURS)) ?? "refused";
  } catch (error) {
    log.warn(`could not claim the push (${failureReason(error)}): pushing unclaimed`);
    return null;
  }
}

async function release(pushClaim: PushClaim): Promise<void> {
  try {
    await releaseAlertPush(pushClaim);
  } catch (error) {
    log.warn(`could not release the push claim (${failureReason(error)})`);
  }
}

function alertPush(alert: PushableAlert, setting: PushSetting): NtfyPush {
  return {
    title: alert.title,
    message: truncateAlertMessage(alert.message),
    severity: kindEntry(alert.kind).severity,
    priority: setting.priority,
    link: alert.link ?? null,
  };
}

/**
 * The push decision: the kind's setting, the claim (noise rule), a slot under
 * the cap. The push to publish (the alert, or the day's one pause message), or
 * null for none. Past the daily cap only critical alerts get a slot; the first
 * other alert turned away gives its claim back and returns the pause message.
 * A kind held to its own smaller cap stops there without one.
 */
async function decide(alert: PushableAlert, alertId: string | null, now: Date): Promise<NtfyPush | null> {
  const setting = await settingFor(alert.kind);
  if (!setting.enabled) return null;
  const pushClaim = alertId ? await claim(alertId) : null;
  if (pushClaim === "refused") return null;

  const critical = kindEntry(alert.kind).severity === "critical";
  if (await takePushSlot(now, { critical, kind: alert.kind })) return alertPush(alert, setting);
  if (pushClaim) await release(pushClaim);
  if (await claimPushPause(now)) return PAUSED;
  log.log(`a ${alert.kind} push was skipped: the daily cap is reached`);
  return null;
}

/** The push when the decision missed its deadline: by the setting last read, without waiting for the claim or the cap. */
function pushWithoutDatabase(alert: PushableAlert): NtfyPush | null {
  log.warn(`the database did not answer in time: pushing ${alert.kind} by the setting last read`);
  const setting = cachedPushSettingFor(alert.kind);
  return setting.enabled ? alertPush(alert, setting) : null;
}

/** Publishes; a failure is logged as its short reason only and kept on today's row for the settings page. */
async function publish(push: NtfyPush, what: string, now: Date, options?: PublishOptions): Promise<TestPushResult> {
  const result = await publishNtfy(push, options);
  if (!result.ok) {
    log.warn(`push of ${what} failed: ${result.reason}`);
    await recordPushFailure(result.reason, now);
  }
  return result;
}

export interface PushOptions {
  /** The decision's deadline (pushDeadline); past it the alert pushes by the setting last read */
  deadline?: number | null;
  now?: Date;
}

/**
 * Pushes an alert just recorded as `alertId` (null when recording failed or
 * ran out of time). Without a topic, for a kind switched off, or for an alert
 * pushed within REPUSH_AFTER_HOURS and still unseen, nothing goes out; past the
 * daily cap, see decide. With a deadline, a decision still waiting on the
 * database then is dropped and the alert publishes by the setting last read;
 * the steps it started finish in the background. Never throws.
 */
export async function pushAlert(
  alert: PushableAlert,
  alertId: string | null,
  { deadline = null, now = new Date() }: PushOptions = {}
): Promise<void> {
  try {
    if (!pushConfigured()) return;
    const push = await beforeDeadline(decide(alert, alertId, now), deadline).catch((error: unknown) => {
      if (error instanceof DeadlineExceededError) return pushWithoutDatabase(alert);
      throw error;
    });
    if (push) await publish(push, alert.kind, now, deadline === null ? undefined : CRASH_PUBLISH);
  } catch (error) {
    log.warn(`push of ${alert.kind} failed unexpectedly (${failureReason(error)})`);
  }
}

/** The settings page's test push: past the settings, the claim and the cap; its failure is recorded like any other. */
export async function sendTestPush(now = new Date()): Promise<TestPushResult> {
  if (!pushConfigured()) return { ok: false, reason: "not configured" };
  return publish(TEST, "the test notification", now);
}

/** Whether push is set up (never the topic or token), today's count against the cap, the newest failure within a week, and each kind's setting. */
export async function pushStatus(now = new Date()): Promise<AlertPushStatus> {
  const [{ sent, lastFailure }, kinds] = await Promise.all([readPushDay(now), listPushSettings()]);
  return { configured: pushConfigured(), cap: { sent, limit: DAILY_PUSH_CAP }, lastFailure, kinds };
}
