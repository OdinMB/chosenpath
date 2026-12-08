import { randomUUID } from "crypto";
import type { AlertSeverity, OwnerAlert } from "core/types/api.js";
import { getDb } from "shared/db.js";

/*
 * The owner_alerts table (shared/db.ts creates it): every owner alert, shown
 * on the admin Notices page with an unseen badge. Recording folds a repeat of
 * a repeat key into its one row and reopens it (or, insert-only, skips it),
 * and prunes old seen rows; the rest lists, counts and marks seen, and claims
 * an alert's push (the noise rule, .context/owner-alerts.md, "Push").
 *
 * Times are the database's clock (now()), so the 24-hour push window and the
 * retention hold across processes.
 */

/** A stored message keeps at most this many characters. */
export const MAX_ALERT_MESSAGE_LENGTH = 2000;
/** Seen alerts last seen to occur longer ago than this are pruned with each recording; unseen ones are kept. */
export const ALERT_RETENTION_DAYS = 90;

/** What an alert row is made of; the kind's severity comes from the catalog (alertKinds.ts). */
export interface AlertRecord {
  kind: string;
  severity: AlertSeverity;
  title: string;
  message: string;
  link: string | null;
  repeatKey: string | null;
}

export interface RecordOptions {
  /**
   * true (default): a repeat of the key raises its count and makes it unseen
   * again. false (insert-only): a repeat changes nothing, for events recorded
   * once and never reopened.
   */
  reopen?: boolean;
}

/** A message as stored and pushed: at most MAX_ALERT_MESSAGE_LENGTH characters, ending in "…" when cut, no surrogate pair split. */
export function truncateAlertMessage(message: string): string {
  if (message.length <= MAX_ALERT_MESSAGE_LENGTH) return message;
  let end = MAX_ALERT_MESSAGE_LENGTH - 1;
  const last = message.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${message.slice(0, end)}…`;
}

const REOPEN = `DO UPDATE SET
  count = owner_alerts.count + 1,
  last_occurred_at = now(),
  kind = EXCLUDED.kind,
  severity = EXCLUDED.severity,
  title = EXCLUDED.title,
  message = EXCLUDED.message,
  link = EXCLUDED.link,
  seen_at = NULL,
  pushed_at = CASE WHEN owner_alerts.seen_at IS NOT NULL THEN NULL ELSE owner_alerts.pushed_at END`;

/**
 * Records an alert and prunes old seen ones. Returns the row written, or null
 * only for an insert-only repeat that was skipped. One INSERT … ON CONFLICT
 * statement, so two processes never make two rows for one key.
 *
 * A reopening repeat also clears the push marker of an alert someone had
 * marked seen, so that repeat pushes again; while the alert is still unseen
 * the marker stays (claimAlertPush).
 */
export async function recordAlert(
  alert: AlertRecord,
  { reopen = true }: RecordOptions = {}
): Promise<{ id: string } | null> {
  // Every SET expression reads the row as it was, so owner_alerts.seen_at is the old value
  const written = await getDb().query<{ id: string }>(
    `INSERT INTO owner_alerts (id, kind, severity, title, message, link, repeat_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (repeat_key) ${reopen ? REOPEN : "DO NOTHING"}
     RETURNING id`,
    [
      randomUUID(),
      alert.kind,
      alert.severity,
      alert.title,
      truncateAlertMessage(alert.message),
      alert.link,
      alert.repeatKey,
    ]
  );
  await getDb().query(
    `DELETE FROM owner_alerts
     WHERE seen_at IS NOT NULL AND last_occurred_at < now() - make_interval(days => $1)`,
    [ALERT_RETENTION_DAYS]
  );
  const row = written.rows[0];
  return row ? { id: row.id } : null;
}

/**
 * A claimed push: the marker this claim wrote and the one it replaced, as the
 * database prints them, so a release can put the old one back exactly.
 */
export interface PushClaim {
  id: string;
  claimed: string;
  previous: string | null;
}

/**
 * Claims an alert's push: sets its marker unless it was pushed within
 * `repushAfterHours`. The claim when this call won it, else null. One
 * statement, so two processes never push one repeat twice.
 */
export async function claimAlertPush(id: string, repushAfterHours: number): Promise<PushClaim | null> {
  // The self-join reads the marker as it was before this update; RETURNING alone sees only the new one
  const result = await getDb().query<{ claimed: string; previous: string | null }>(
    `UPDATE owner_alerts AS a SET pushed_at = now()
     FROM owner_alerts AS old
     WHERE a.id = $1 AND old.id = a.id
       AND (a.pushed_at IS NULL OR a.pushed_at < now() - make_interval(hours => $2))
     RETURNING a.pushed_at::text AS claimed, old.pushed_at::text AS previous`,
    [id, repushAfterHours]
  );
  const row = result.rows[0];
  return row ? { id, claimed: row.claimed, previous: row.previous } : null;
}

/**
 * Gives a claim back when the daily cap turned its push away: the marker
 * returns to what it was, so the alert's next repeat can push. Changes nothing
 * once the marker has moved on (a later claim, or a repeat after it was seen).
 */
export async function releaseAlertPush(claim: PushClaim): Promise<void> {
  await getDb().query(
    `UPDATE owner_alerts SET pushed_at = $2::timestamptz
     WHERE id = $1 AND pushed_at = $3::timestamptz`,
    [claim.id, claim.previous, claim.claimed]
  );
}

type AlertRow = {
  id: string;
  kind: string;
  severity: AlertSeverity;
  title: string;
  message: string;
  link: string | null;
  count: number;
  first_occurred_at: Date;
  last_occurred_at: Date;
  seen_at: Date | null;
};

const COLUMNS =
  "id, kind, severity, title, message, link, count, first_occurred_at, last_occurred_at, seen_at";

function toAlert(row: AlertRow): OwnerAlert {
  return {
    id: row.id,
    kind: row.kind,
    severity: row.severity,
    title: row.title,
    message: row.message,
    link: row.link,
    count: row.count,
    firstOccurredAt: new Date(row.first_occurred_at).toISOString(),
    lastOccurredAt: new Date(row.last_occurred_at).toISOString(),
    seenAt: row.seen_at ? new Date(row.seen_at).toISOString() : null,
  };
}

/** The newest alerts by their last occurrence, all or only the unseen ones. */
export async function listAlerts(unseenOnly: boolean, limit: number): Promise<OwnerAlert[]> {
  const result = await getDb().query<AlertRow>(
    `SELECT ${COLUMNS} FROM owner_alerts
     ${unseenOnly ? "WHERE seen_at IS NULL" : ""}
     ORDER BY last_occurred_at DESC, id
     LIMIT $1`,
    [limit]
  );
  return result.rows.map(toAlert);
}

/** The badge: unseen alerts, and how many of them are critical. */
export async function countUnseenAlerts(): Promise<{ unseen: number; unseenCritical: number }> {
  const result = await getDb().query<{ unseen: number; unseen_critical: number }>(
    `SELECT COUNT(*) FILTER (WHERE seen_at IS NULL)::int AS unseen,
            COUNT(*) FILTER (WHERE seen_at IS NULL AND severity = 'critical')::int AS unseen_critical
     FROM owner_alerts`
  );
  const row = result.rows[0];
  return { unseen: row?.unseen ?? 0, unseenCritical: row?.unseen_critical ?? 0 };
}

/** Marks one alert seen (keeping when it was first seen); null for an unknown id. */
export async function markAlertSeen(id: string): Promise<OwnerAlert | null> {
  const result = await getDb().query<AlertRow>(
    `UPDATE owner_alerts SET seen_at = COALESCE(seen_at, now())
     WHERE id = $1
     RETURNING ${COLUMNS}`,
    [id]
  );
  const row = result.rows[0];
  return row ? toAlert(row) : null;
}

/** Marks every unseen alert seen; returns how many changed. */
export async function markAllAlertsSeen(): Promise<number> {
  const result = await getDb().query("UPDATE owner_alerts SET seen_at = now() WHERE seen_at IS NULL");
  return result.rowCount ?? 0;
}
