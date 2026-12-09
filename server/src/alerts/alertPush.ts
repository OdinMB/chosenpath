import type { AlertPushStatus, PushPriority, TestPushResult } from "core/types/api.js";
import { beforeDeadline, DeadlineExceededError } from "shared/deadline.js";
import { Logger } from "shared/logger.js";
import { addToBundle, BUNDLE_TICK_MS, bundlePush, claimBundle, readBundle } from "./alertBundle.js";
import { kindEntry, type AlertKind, type PushSetting, type PushText } from "./alertKinds.js";
import { claimAlertPush, releaseAlertPush, type PushClaim } from "./alertStore.js";
import { failureReason } from "./failureReason.js";
import type { Highlight } from "./goodNews.js";
import { publishNtfy, pushConfigured, type NtfyPush, type PublishOptions } from "./ntfy.js";
import { claimPushPause, DAILY_PUSH_CAP, readPushDay, recordPushFailure, takePushSlot, utcDay } from "./pushDays.js";
import { cachedPushSettingFor, listPushSettings, pushSettingFor } from "./pushSettings.js";

/*
 * Whether and how an owner alert goes out as a push (.context/owner-alerts.md,
 * "Push"), the second step of notify(): the decision (the kind's setting, the
 * day's bundle for a bundled kind, the claim on the alert's row, the noise
 * rule, a slot under the daily cap in pushDays.ts), then the ntfy publish.
 * Also the hourly bundle publish, the settings page's status and its test push.
 *
 * A push says only its kind's template (alertKinds.ts), never the alert's
 * stored title or message.
 *
 * Never throws and never waits long (ntfy.ts bounds the publish), so notify()
 * keeps its contract. A database error falls back on the setting last read,
 * an unclaimed push and an in-process count, so an alert raised while the
 * database is down still reaches the owner, unless its kind is bundled. A
 * crash's decision has a deadline (pushDeadline), so a hanging database can't
 * hold its push past it either.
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
/** Early pings and milestones push at this priority, whatever the kind's picker says. */
export const HIGHLIGHT_PRIORITY: PushPriority = 2;

const PAUSED: NtfyPush = {
  title: "Push paused until tomorrow (UTC)",
  message: `${DAILY_PUSH_CAP} pushes went out today, the daily limit. Alerts are still recorded on the Notices page, and those at priority 3 and above still push; the rest resume at midnight UTC.`,
  priority: 2,
  link: "/admin/notices",
};

const TEST: NtfyPush = {
  title: "Test notification",
  message: "Push notifications from Chosen Path reach this device.",
  priority: 3,
  link: "/admin/notices/push",
};

/** What a push is made of: the kind's template text, never the alert's stored text. */
export interface PushableAlert {
  kind: AlertKind;
  /** From the kind's template (kindPushText), or a highlight's (highlightText) */
  text: PushText;
  /** The name it is counted under in the day's bundle (kindBundleName), "" for none */
  bundleName: string;
  link?: string | null;
  /** One of a sign of use's first few, or a milestone: pushes now at priority 2 */
  highlight?: Highlight | null;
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

/** Counts the alert into the day's bundle; lost when the database can't take it. */
async function bundle(alert: PushableAlert, priority: PushPriority, now: Date): Promise<void> {
  try {
    await addToBundle(alert.kind, alert.bundleName, priority, now);
  } catch (error) {
    log.warn(`could not add a ${alert.kind} alert to the day's bundle (${failureReason(error)})`);
  }
}

function alertPush(alert: PushableAlert, priority: PushPriority): NtfyPush {
  return {
    title: alert.text.title,
    message: alert.text.message,
    priority,
    goodNews: kindEntry(alert.kind).goodNews !== undefined,
    link: alert.link ?? null,
  };
}

/**
 * The push decision: the kind's setting, the bundle, the claim (noise rule),
 * a slot under the cap. The push to publish (the alert, or the day's one pause
 * message), or null for none.
 *
 * A bundled kind goes into the day's bundle, if it was recorded, and never
 * pushes here. An early ping or a milestone pushes now at priority 2 whatever
 * the kind's priority and delivery, while its switch is on. Past the daily cap
 * only pushes at priority 3 and above get a slot; the first other push turned
 * away gives its claim back and returns the pause message (a highlight turned
 * away goes into the bundle instead). A kind held to its own smaller cap stops
 * there without one.
 */
async function decide(alert: PushableAlert, alertId: string | null, now: Date): Promise<NtfyPush | null> {
  const setting = await settingFor(alert.kind);
  if (!setting.enabled) return null;
  const highlight = alert.highlight ?? null;
  const priority = highlight ? HIGHLIGHT_PRIORITY : setting.priority;
  if (!highlight && setting.delivery === "bundled") {
    if (alertId) await bundle(alert, priority, now);
    return null;
  }
  const pushClaim = alertId ? await claim(alertId) : null;
  if (pushClaim === "refused") return null;

  if (await takePushSlot(now, { exempt: priority >= 3, kind: alert.kind })) return alertPush(alert, priority);
  if (pushClaim) await release(pushClaim);
  if (highlight) await bundle(alert, priority, now);
  if (await claimPushPause(now)) return PAUSED;
  log.log(`a ${alert.kind} push was skipped: the daily cap is reached`);
  return null;
}

/** The push when the decision missed its deadline: by the setting last read, without waiting for the claim or the cap; never for a bundled kind. */
function pushWithoutDatabase(alert: PushableAlert): NtfyPush | null {
  log.warn(`the database did not answer in time: pushing ${alert.kind} by the setting last read`);
  const setting = cachedPushSettingFor(alert.kind);
  if (!setting.enabled || setting.delivery === "bundled") return null;
  return alertPush(alert, setting.priority);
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
 * pushed within REPUSH_AFTER_HOURS and still unseen, nothing goes out; for a
 * bundled kind and past the daily cap, see decide. With a deadline, a decision
 * still waiting on the database then is dropped and the alert publishes by
 * the setting last read; the steps it started finish in the background.
 * Never throws.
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

/** Publishes one day's bundle if this instance claims it: a slot under the cap like any push below 3. */
async function publishBundle(day: string, now: Date): Promise<void> {
  if (!(await claimBundle(day))) return;
  const push = bundlePush(day, await readBundle(day));
  if (!push) return;
  if (await takePushSlot(now, { exempt: false, kind: "bundle" })) {
    await publish(push, "the day's bundle", now);
    return;
  }
  if (await claimPushPause(now)) await publish(PAUSED, "the pause message", now);
}

/**
 * The hourly tick: publishes yesterday's bundle if it changed after its last
 * publish (alerts late in the UTC day), then today's. Nothing without a topic
 * or without anything new. Never throws.
 */
export async function publishBundles(now = new Date()): Promise<void> {
  if (!pushConfigured()) return;
  const yesterday = utcDay(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  for (const day of [yesterday, utcDay(now)]) {
    try {
      await publishBundle(day, now);
    } catch (error) {
      log.warn(`the bundle of ${day} could not be published (${failureReason(error)})`);
    }
  }
}

/** Starts the hourly bundle tick; index.ts calls it once the database is up. The timer never holds the process open. */
export function startBundleTicks(): void {
  setInterval(() => void publishBundles(), BUNDLE_TICK_MS).unref();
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
