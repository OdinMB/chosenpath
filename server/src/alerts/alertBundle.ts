import type { PushPriority } from "core/types/api.js";
import { getDb } from "shared/db.js";
import { ALERT_KIND_IDS, kindEntry } from "./alertKinds.js";
import type { NtfyPush } from "./ntfy.js";
import { utcDay } from "./pushDays.js";

/*
 * The day's bundle (.context/owner-alerts.md, "The bundle"): alerts of a
 * bundled kind never push on their own; they are counted per UTC day in
 * alert_bundle_counts, by kind and, where the kind has one, a name from a
 * fixed list. An hourly tick (alertPush.ts, publishBundles) claims a day whose
 * bundle changed since its last publish and publishes it as one notification
 * with the sequence id "chosenpath-<day>", so the phone shows one item that
 * updates instead of a growing list. Only counts, labels and fixed names go in.
 */

/** How often the tick runs. */
export const BUNDLE_TICK_MS = 60 * 60 * 1000;
/** A bundle republishes at most this often, however many instances tick. */
const REPUBLISH_AFTER_MINUTES = 55;
const KEEP_DAYS = 30;

/** Counts one alert into its day's bundle. A database error is thrown. */
export async function addToBundle(kind: string, name: string, priority: PushPriority, now: Date): Promise<void> {
  const day = utcDay(now);
  const db = getDb();
  await db.query(
    `INSERT INTO alert_bundle_counts (day, kind, name, count, priority) VALUES ($1, $2, $3, 1, $4)
     ON CONFLICT (day, kind, name) DO UPDATE SET
       count = alert_bundle_counts.count + 1,
       priority = GREATEST(alert_bundle_counts.priority, EXCLUDED.priority)`,
    [day, kind, name, Math.min(priority, 2)]
  );
  await db.query(
    `INSERT INTO alert_push_days (day, bundle_changed_at) VALUES ($1, now())
     ON CONFLICT (day) DO UPDATE SET bundle_changed_at = now()`,
    [day]
  );
}

/**
 * Claims a day's bundle for publishing: true when it changed since its last
 * publish and that publish is old enough. One conditional UPDATE, so one
 * instance publishes it.
 */
export async function claimBundle(day: string): Promise<boolean> {
  const claimed = await getDb().query(
    `UPDATE alert_push_days SET bundle_published_at = now()
     WHERE day = $1 AND bundle_changed_at IS NOT NULL
       AND (bundle_published_at IS NULL
            OR (bundle_changed_at > bundle_published_at
                AND bundle_published_at < now() - make_interval(mins => $2)))
     RETURNING day`,
    [day, REPUBLISH_AFTER_MINUTES]
  );
  await getDb().query("DELETE FROM alert_bundle_counts WHERE day < $1::date - $2::int", [day, KEEP_DAYS]);
  return claimed.rows.length > 0;
}

export interface BundleRow {
  kind: string;
  name: string;
  count: number;
  priority: number;
}

/** A day's counts. A database error is thrown. */
export async function readBundle(day: string): Promise<BundleRow[]> {
  const result = await getDb().query<BundleRow>(
    "SELECT kind, name, count, priority FROM alert_bundle_counts WHERE day = $1",
    [day]
  );
  return result.rows;
}

/**
 * The bundle's push: a line per kind in catalog order, its count under the
 * kind's label and split by name where it has them; at the highest priority
 * among its contents. Null when nothing catalogued is in it.
 */
export function bundlePush(day: string, rows: BundleRow[]): NtfyPush | null {
  const lines: string[] = [];
  let total = 0;
  let priority: PushPriority = 1;
  for (const kind of ALERT_KIND_IDS) {
    const ofKind = rows.filter((row) => row.kind === kind && row.count > 0);
    if (ofKind.length === 0) continue;
    const count = ofKind.reduce((sum, row) => sum + row.count, 0);
    const named = ofKind
      .filter((row) => row.name !== "")
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((row) => `${row.name} ${row.count}`);
    lines.push(`${kindEntry(kind).label}: ${count}${named.length > 0 ? ` (${named.join(", ")})` : ""}`);
    total += count;
    if (ofKind.some((row) => row.priority >= 2)) priority = 2;
  }
  if (lines.length === 0) return null;
  return {
    title: `Chosen Path on ${day} (UTC): ${total} ${total === 1 ? "notice" : "notices"}`,
    message: `${lines.join("\n")}\nDetails on the Notices page.`,
    priority,
    link: "/admin/notices",
    sequenceId: `chosenpath-${day}`,
  };
}
