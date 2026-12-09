import { getDb } from "shared/db.js";
import { kindEntry, type AlertKind, type PushText } from "./alertKinds.js";

/*
 * Signs of use (.context/owner-alerts.md, "Signs of use"): each kind with a
 * goodNews entry in the catalog keeps a running total of real users' events
 * (alert_good_news). The first few push one by one ("New account (#3)"), then
 * only milestones (25, 50, 100, 250, …), each exactly once; everything in
 * between goes into the day's bundle. The callers leave the owner's own
 * (admin) events out, so the totals count real users only.
 *
 * A total starts, the first time its kind fires, from what the database
 * already holds where it can tell (accounts, feedback), so an older site
 * doesn't start again at #1; a kind with no record of its own (newsletter
 * signups, which Mailjet keeps, and group starts) starts counting then.
 */

/** Totals that push as milestones, each once per kind. */
export const MILESTONES: readonly number[] = [
  25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000,
];

/** An event that pushes on its own: one of the first few, or a milestone. */
export type Highlight = { type: "ping" | "milestone"; number: number };

// Real users' events already on record, excluding admins (the owner)
const ON_RECORD: Partial<Record<AlertKind, string>> = {
  account_created: "SELECT COUNT(*)::int AS n FROM users WHERE role_id <> 'role_admin'",
  feedback_received: `SELECT COUNT(*)::int AS n FROM feedback f LEFT JOIN users u ON u.id = f.user_id
                      WHERE u.role_id IS DISTINCT FROM 'role_admin'`,
};

/** The total to start from when a kind has none yet: its record, which already holds this event, or 1. */
async function startingTotal(kind: AlertKind): Promise<number> {
  const sql = ON_RECORD[kind];
  if (!sql) return 1;
  const counted = await getDb().query<{ n: number }>(sql);
  return Math.max(1, counted.rows[0]?.n ?? 1);
}

/**
 * Counts one event of a sign-of-use kind and says whether it pushes on its
 * own: null for a kind that isn't one, or an event in between. One statement
 * raises the total and claims a milestone it reaches under its unique key, so
 * two processes never both get the same number or fire one milestone twice.
 * A database error is thrown.
 */
export async function countGoodNews(kind: AlertKind): Promise<Highlight | null> {
  const goodNews = kindEntry(kind).goodNews;
  if (!goodNews) return null;
  const db = getDb();
  const known = await db.query("SELECT 1 FROM alert_good_news WHERE kind = $1", [kind]);
  const start = known.rows.length > 0 ? 1 : await startingTotal(kind);
  const counted = await db.query<{ total: number; milestone: number | null }>(
    `WITH counted AS (
       INSERT INTO alert_good_news (kind, total) VALUES ($1, $2)
       ON CONFLICT (kind) DO UPDATE SET total = alert_good_news.total + 1
       RETURNING total
     ), reached AS (
       INSERT INTO alert_good_news_milestones (kind, threshold)
       SELECT $1, total FROM counted WHERE total = ANY($3::int[])
       ON CONFLICT DO NOTHING
       RETURNING threshold
     )
     SELECT counted.total, (SELECT threshold FROM reached) AS milestone FROM counted`,
    [kind, start, MILESTONES]
  );
  const row = counted.rows[0];
  if (!row) return null;
  if (row.milestone !== null) return { type: "milestone", number: row.milestone };
  if (row.total <= goodNews.earlyPings) return { type: "ping", number: row.total };
  return null;
}

/** A highlight's push text: the kind's own with its number, or the milestone's. */
export function highlightText(kind: AlertKind, highlight: Highlight, base: PushText): PushText {
  if (highlight.type === "ping") return { title: `${base.title} (#${highlight.number})`, message: base.message };
  const total = `${highlight.number.toLocaleString("en-US")} ${kindEntry(kind).goodNews?.totalNoun ?? "of them"}`;
  return { title: `Milestone: ${total}`, message: `Chosen Path has reached ${total}.` };
}

/** The repeat key that makes each highlight its own alert. */
export function highlightKey(kind: AlertKind, highlight: Highlight): string {
  return `${kind}:${highlight.type}:${highlight.number}`;
}
