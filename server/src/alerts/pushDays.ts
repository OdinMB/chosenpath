import { getDb } from "shared/db.js";
import { Logger } from "shared/logger.js";
import { kindDailyCap } from "./alertKinds.js";
import { failureReason } from "./failureReason.js";

/*
 * The push day ledger (alert_push_days, shared/db.ts): one row per UTC day
 * with the pushes sent against the daily cap, the same pushes by kind
 * (kind_sent), which a kind with its own smaller cap (alertKinds.ts dailyCap)
 * is held to, whether the one "paused" message went out, and the day's last
 * failure for the settings page. Rows older than 30 days are pruned with each
 * count.
 *
 * While the database can't answer, a per-process count follows the same
 * rules, so an alert raised during an outage still has a cap (with several
 * instances, each counts its own). Nothing here throws but readPushDay, the
 * settings page's read.
 */

const log = Logger.forService("AlertPush");

/** Pushes per UTC day; past it one push says "paused until tomorrow" and the rest are skipped. Those at priority 3 and above count but always go. */
export const DAILY_PUSH_CAP = 50;
const KEEP_DAYS = 30;
/** The settings page shows a failure this recent. */
const FAILURE_SHOWN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What a push asks of the cap. */
export interface SlotRequest {
  /** Priority 3 and above: counts, but always gets a slot */
  exempt: boolean;
  /** The alert kind, or "bundle" for the day's bundle */
  kind: string;
}

/** The cap's day: a UTC date. */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** The most pushes of a kind a day grants below priority 3: its own cap, else the shared one. */
function kindLimit(kind: string): number {
  return kindDailyCap(kind) ?? DAILY_PUSH_CAP;
}

interface MemoryDay {
  day: string;
  sent: number;
  kindSent: Map<string, number>;
  pauseSent: boolean;
}

const freshDay = (day: string): MemoryDay => ({ day, sent: 0, kindSent: new Map(), pauseSent: false });

/** The count while the database can't keep it: per process, reset each UTC day. */
let memory = freshDay("");

/** Test-only: forget the in-process count. */
export function resetPushMemory(): void {
  memory = freshDay("");
}

function memoryToday(day: string): MemoryDay {
  if (memory.day !== day) memory = freshDay(day);
  return memory;
}

/** The cap's rule for the memory count; takePushSlot's UPDATE states the same rule in SQL. */
function admits(today: MemoryDay, { exempt, kind }: SlotRequest): boolean {
  return exempt || (today.sent < DAILY_PUSH_CAP && (today.kindSent.get(kind) ?? 0) < kindLimit(kind));
}

/**
 * Takes a slot in today's count for one push: true when the push may go out.
 * A push at priority 3 or above always gets one, even past the cap; a kind with its own cap
 * only while under both; any other push while under the daily cap. A refused
 * push takes nothing. One conditional UPDATE under the row lock, so two
 * processes never both take the last slot, of the day or of a kind.
 */
export async function takePushSlot(now: Date, request: SlotRequest): Promise<boolean> {
  const day = utcDay(now);
  const { kind, exempt } = request;
  try {
    const db = getDb();
    await db.query("INSERT INTO alert_push_days (day) VALUES ($1) ON CONFLICT (day) DO NOTHING", [day]);
    const taken = await db.query(
      `UPDATE alert_push_days
       SET sent = sent + 1,
           kind_sent = jsonb_set(kind_sent, ARRAY[$2::text], to_jsonb(COALESCE((kind_sent ->> $2::text)::int, 0) + 1))
       WHERE day = $1
         AND ($3::boolean
              OR (sent < $4::int AND COALESCE((kind_sent ->> $2::text)::int, 0) < $5::int))
       RETURNING sent`,
      [day, kind, exempt, DAILY_PUSH_CAP, kindLimit(kind)]
    );
    await db.query("DELETE FROM alert_push_days WHERE day < $1::date - $2::int", [day, KEEP_DAYS]);
    return taken.rows.length > 0;
  } catch (error) {
    log.warn(`push day count unavailable (${failureReason(error)}): counting in memory`);
    const today = memoryToday(day);
    if (!admits(today, request)) return false;
    today.sent += 1;
    today.kindSent.set(kind, (today.kindSent.get(kind) ?? 0) + 1);
    return true;
  }
}

/**
 * Claims today's one "paused" message: true for the first caller once the
 * daily cap is full, false after that and while the cap still has room (a push
 * turned away by its kind's own cap pauses nothing else).
 */
export async function claimPushPause(now: Date): Promise<boolean> {
  const day = utcDay(now);
  try {
    const claimed = await getDb().query(
      `UPDATE alert_push_days SET pause_sent = TRUE
       WHERE day = $1 AND NOT pause_sent AND sent >= $2::int
       RETURNING day`,
      [day, DAILY_PUSH_CAP]
    );
    return claimed.rows.length > 0;
  } catch (error) {
    log.warn(`push day record unavailable (${failureReason(error)}): pausing in memory`);
    const today = memoryToday(day);
    if (today.pauseSent || today.sent < DAILY_PUSH_CAP) return false;
    today.pauseSent = true;
    return true;
  }
}

/** Keeps a failed publish's short reason on today's row for the settings page; best effort. */
export async function recordPushFailure(reason: string, now: Date): Promise<void> {
  try {
    await getDb().query(
      `INSERT INTO alert_push_days (day, last_failure_at, last_failure) VALUES ($1, $2, $3)
       ON CONFLICT (day) DO UPDATE SET last_failure_at = EXCLUDED.last_failure_at, last_failure = EXCLUDED.last_failure`,
      [utcDay(now), now, reason]
    );
  } catch (error) {
    log.warn(`could not record the failed push (${failureReason(error)})`);
  }
}

export interface PushDay {
  /** Pushes sent today; past the cap only by those at priority 3 and above */
  sent: number;
  lastFailure: { at: string; reason: string } | null;
}

/** Today's count and the newest failure within a week. A database error is thrown. */
export async function readPushDay(now: Date): Promise<PushDay> {
  const db = getDb();
  const [today, failure] = await Promise.all([
    db.query<{ sent: number }>("SELECT sent FROM alert_push_days WHERE day = $1", [utcDay(now)]),
    db.query<{ last_failure_at: Date; last_failure: string | null }>(
      `SELECT last_failure_at, last_failure FROM alert_push_days
       WHERE last_failure_at >= $1
       ORDER BY last_failure_at DESC LIMIT 1`,
      [new Date(now.getTime() - FAILURE_SHOWN_DAYS * DAY_MS)]
    ),
  ]);
  const failed = failure.rows[0];
  return {
    sent: today.rows[0]?.sent ?? 0,
    lastFailure: failed
      ? { at: new Date(failed.last_failure_at).toISOString(), reason: failed.last_failure ?? "unknown" }
      : null,
  };
}
