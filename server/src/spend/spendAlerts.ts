import type { SpendBucket } from "core/types/api.js";
import { notify, type AlertInput } from "server/alerts/notify.js";

/*
 * The owner alerts the daily spend ceilings raise (.context/owner-alerts.md):
 * spend_ceiling_near where a booking takes a bucket past 80% of its ceiling,
 * spend_ceiling_reached where the ceiling turns a request away
 * (spendLedger.isOverCeiling). Each is raised once per bucket and UTC day:
 * insert-only under a key naming both, so a second instance or a restart adds
 * no row and no push, and remembered here, so a day of refused requests asks
 * the database once. Only server-side numbers go into an alert.
 */

/** The share of a bucket's daily ceiling whose crossing raises spend_ceiling_near. */
export const SPEND_NEAR_SHARE = 0.8;

type CeilingedBucket = Exclude<SpendBucket, "other">;

const BUCKET_NAMES: Record<CeilingedBucket, string> = {
  anonymous: "stories without an account",
  account: "stories of signed-in users",
};

const CEILING_SETTINGS: Record<CeilingedBucket, string> = {
  anonymous: "SPEND_CEILING_ANONYMOUS_USD_PER_DAY",
  account: "SPEND_CEILING_ACCOUNT_USD_PER_DAY",
};

const SPEND_LINK = "/admin/system";

let memoDay = "";
const raised = new Set<string>();

function usd(amount: number): string {
  return `US$${amount.toFixed(2)}`;
}

function raiseOncePerDay(day: string, alert: AlertInput & { repeatKey: string }): void {
  if (day !== memoDay) {
    memoDay = day;
    raised.clear();
  }
  if (raised.has(alert.repeatKey)) return;
  raised.add(alert.repeatKey);
  void notify(alert, { reopen: false });
}

/** Raises spend_ceiling_reached for the bucket's day, once: the ceiling just turned a request away. */
export function alertCeilingReached(bucket: CeilingedBucket, ceiling: number, spent: number, day: string): void {
  raiseOncePerDay(day, {
    kind: "spend_ceiling_reached",
    title: `Spend ceiling reached: ${BUCKET_NAMES[bucket]}`,
    message:
      `Today's spend of ${usd(spent)} reached the ${usd(ceiling)} ceiling, so new ${BUCKET_NAMES[bucket]} and ` +
      `their new images are refused until midnight UTC. ${CEILING_SETTINGS[bucket]} in Render sets the ceiling.`,
    link: SPEND_LINK,
    repeatKey: `spend-ceiling-reached:${bucket}:${day}`,
  });
}

/** Raises spend_ceiling_near for the bucket's day when this booking took it from below 80% of its ceiling to at least 80%. */
export function alertIfNearCeiling(
  bucket: SpendBucket,
  ceiling: number | null,
  before: number,
  after: number,
  day: string
): void {
  // A ceiling of 0 refuses everything: there is no "near" to warn of
  if (bucket === "other" || ceiling === null || ceiling <= 0) return;
  const near = ceiling * SPEND_NEAR_SHARE;
  if (before >= near || after < near) return;
  raiseOncePerDay(day, {
    kind: "spend_ceiling_near",
    title: `Spend at 80% of the ceiling: ${BUCKET_NAMES[bucket]}`,
    message:
      `Today's spend on ${BUCKET_NAMES[bucket]} is ${usd(after)} of the ${usd(ceiling)} ceiling. At the ceiling, ` +
      `new ${BUCKET_NAMES[bucket]} and their new images are refused until midnight UTC.`,
    link: SPEND_LINK,
    repeatKey: `spend-ceiling-near:${bucket}:${day}`,
  });
}

/** Forgets the alerts raised today; for tests. */
export function resetSpendAlerts(): void {
  memoDay = "";
  raised.clear();
}
