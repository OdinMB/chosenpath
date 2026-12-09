import type {
  AlertSeverity,
  PushDelivery,
  PushPriority,
  SpendBucket,
  SubmitFeedbackRequest,
} from "core/types/api.js";

/*
 * The catalog of owner-alert kinds (.context/owner-alerts.md): one entry per
 * meaning an alert can have, not per caller. Every notify() names its kind
 * (AlertInput.kind), so a caller without a catalogued kind fails the type
 * check, and alertKinds.test.ts fails when a kind has no caller left. A kind
 * the owner has not overridden on the push settings page (pushSettings.ts)
 * pushes by its defaults here.
 *
 * A push says only what its kind's template says (pushText). A template fills
 * in nothing but a count, an amount not tied to a person, or a name from a
 * fixed list typed here (a spend bucket, a feedback type), so no text a caller,
 * a stored alert or anything at runtime produced can reach ntfy. The stored
 * alert's own title and message, shown on the Notices page, may say more.
 */

export interface PushSetting {
  enabled: boolean;
  priority: PushPriority;
  delivery: PushDelivery;
}

/** A push's text, filled from its kind's template. */
export interface PushText {
  title: string;
  message: string;
}

/** The spend buckets that have a daily ceiling (spendLedger.ts). */
export type CeilingedBucket = Exclude<SpendBucket, "other">;
export type FeedbackType = SubmitFeedbackRequest["type"];
export type FeedbackRating = SubmitFeedbackRequest["rating"];

export const BUCKET_NAMES: Record<CeilingedBucket, string> = {
  anonymous: "stories without an account",
  account: "stories of signed-in users",
};

const RATING_SAID: Record<"positive" | "negative", string> = {
  positive: "Thumbs up",
  negative: "Thumbs down",
};

/** A sign of use (charter: first users): its first pushes one by one, then milestones (goodNews.ts). */
interface GoodNews {
  /** How many of the first ones push one by one, as "#1" … "#n" */
  earlyPings: number;
  /** The plural for a milestone's total: "100 new accounts" */
  totalNoun: string;
}

interface AlertKindEntry<P> {
  /** How the Notices page marks it; loudness is the priority */
  severity: AlertSeverity;
  label: string;
  /** When it fires, for the push settings page */
  description: string;
  /** By "Choosing a level" of the add-ntfy recipe, and the owner's decision of 2026-12-08 */
  defaultPriority: PushPriority;
  /** Unset: bundled at priority 1, else now */
  defaultDelivery?: PushDelivery;
  /**
   * Raised by what the public can do (a form, a sign-up): its own daily cap of
   * pushes inside the shared one, so a bot on a public form can never use up
   * the day, and never louder than priority 2, so a bot can never make the
   * phone ring.
   */
  dailyCap?: number;
  goodNews?: GoodNews;
  /** The push's fixed template */
  pushText: (params: P) => PushText;
  /** The name it is counted under in the day's bundle, from a fixed list; unset: none */
  bundleName?: (params: P) => string;
}

/** An entry whose template takes P; the identity keeps P for PushParams. */
function kind<P = void>(entry: AlertKindEntry<P>): AlertKindEntry<P> {
  return entry;
}

const usd = (amount: number): string => `US$${amount.toFixed(2)}`;

/** The most a kind the public can raise may push at. */
export const PUBLIC_MAX_PRIORITY: PushPriority = 2;

export const ALERT_KINDS = {
  // Problems: on at 4 by the owner's decision of 2026-12-08
  process_crash: kind({
    severity: "critical",
    label: "Server crashed",
    description:
      "An unhandled error stopped the server; Render restarts it. A crash loop pushes once a day while unseen, or on each crash if the database is too slow to answer.",
    defaultPriority: 4,
    pushText: () => ({
      title: "Server crashed",
      message: "An unhandled error stopped the server and Render restarts it. The Notices page and the server log have the details.",
    }),
  }),
  content_filter_unavailable: kind({
    severity: "critical",
    label: "Content filter unavailable",
    description:
      "The safety filter got no verdict after its retry, so it refuses every new story, AI Draft and editor image request until it answers again.",
    defaultPriority: 4,
    pushText: () => ({
      title: "Content filter unavailable",
      message: "The safety filter gets no verdict, so it refuses every new story, AI Draft and editor image until it answers again.",
    }),
  }),
  spend_ceiling_reached: kind<{ bucket: CeilingedBucket; ceilingUsd: number }>({
    severity: "warning",
    label: "Daily spend ceiling reached",
    description:
      "A kind of story (without or with an account) reached today's spend ceiling: its new stories are refused until midnight UTC. Once per kind and day.",
    defaultPriority: 4,
    pushText: ({ bucket, ceilingUsd }) => ({
      title: `Spend ceiling reached: ${BUCKET_NAMES[bucket]}`,
      message: `Today's ${usd(ceilingUsd)} ceiling is reached, so new ${BUCKET_NAMES[bucket]} are refused until midnight UTC.`,
    }),
  }),
  spend_ceiling_near: kind<{ bucket: CeilingedBucket; spentUsd: number; ceilingUsd: number }>({
    severity: "warning",
    label: "Spend near the ceiling",
    description: "A kind of story passed 80% of today's spend ceiling. Once per kind and day.",
    defaultPriority: 4,
    pushText: ({ bucket, spentUsd, ceilingUsd }) => ({
      title: `Spend at 80% of the ceiling: ${BUCKET_NAMES[bucket]}`,
      message: `Today's spend on ${BUCKET_NAMES[bucket]} is ${usd(spentUsd)} of the ${usd(ceilingUsd)} ceiling.`,
    }),
  }),
  story_turn_failed: kind({
    severity: "warning",
    label: "Story turns failing",
    description:
      "A story's turn could not be written even after it was sent again, so its players see \"Try again\". The count says how often.",
    defaultPriority: 4,
    pushText: () => ({
      title: "Story turns failing",
      message: "A story's turn failed even after it was sent again, so its players see \"Try again\".",
    }),
  }),
  image_generation_failed: kind({
    severity: "warning",
    label: "Images failing",
    description:
      "An image request failed after the image API's retries (not a content refusal). Stories go on without the picture.",
    defaultPriority: 4,
    pushText: () => ({
      title: "Images failing",
      message: "An image request failed after the image API's retries. Stories go on without the picture.",
    }),
  }),

  // Signs of use, which the public triggers: on at 2 by the owner's decision of 2026-12-08
  feedback_received: kind<{ type: FeedbackType; rating: FeedbackRating }>({
    severity: "info",
    label: "New feedback",
    description: "Someone sent feedback. The push says only its kind and rating; at most 10 push a day.",
    defaultPriority: 2,
    defaultDelivery: "bundled",
    dailyCap: 10,
    goodNews: { earlyPings: 10, totalNoun: "pieces of feedback" },
    pushText: ({ type, rating }) => ({
      title: `New feedback: ${type}`,
      message: rating ? RATING_SAID[rating] : "No rating",
    }),
    bundleName: ({ type }) => type,
  }),
  account_created: kind({
    severity: "info",
    label: "New account",
    description: "Someone created an account; nothing about who. At most 20 push a day.",
    defaultPriority: 2,
    defaultDelivery: "bundled",
    dailyCap: 20,
    goodNews: { earlyPings: 10, totalNoun: "accounts" },
    pushText: () => ({ title: "New account", message: "Someone created an account." }),
  }),
  newsletter_signup: kind({
    severity: "info",
    label: "Newsletter signup",
    description: "Someone subscribed to the newsletter; never the address. At most 20 push a day.",
    defaultPriority: 2,
    defaultDelivery: "bundled",
    dailyCap: 20,
    goodNews: { earlyPings: 10, totalNoun: "newsletter signups" },
    pushText: () => ({ title: "Newsletter signup", message: "Someone subscribed to the newsletter." }),
  }),
  several_stories_started: kind<{ count: number }>({
    severity: "info",
    label: "Several stories started",
    description:
      "A signed-in account started several stories at once from a World. The push says how many; the Notices page also names a published World. At most 20 push a day.",
    defaultPriority: 2,
    defaultDelivery: "bundled",
    dailyCap: 20,
    goodNews: { earlyPings: 10, totalNoun: "group starts" },
    pushText: ({ count }) => ({
      title: `${count} stories starting at once`,
      message: `A signed-in account is starting ${count} stories at once from a World.`,
    }),
  }),
} as const;

export type AlertKind = keyof typeof ALERT_KINDS;

/** What a kind's push template takes: nothing (void), or typed numbers and names from fixed lists. */
export type PushParams<K extends AlertKind> = (typeof ALERT_KINDS)[K] extends AlertKindEntry<infer P> ? P : never;

/** The kinds in catalog order, the settings page's order. */
export const ALERT_KIND_IDS = Object.keys(ALERT_KINDS) as AlertKind[];

export function isAlertKind(value: unknown): value is AlertKind {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(ALERT_KINDS, value);
}

// The entries' templates take different params; callers reach them through kindPushText and kindBundleName
type AnyEntry = AlertKindEntry<never>;

export function kindEntry(kind: AlertKind): Omit<AnyEntry, "pushText" | "bundleName"> {
  return ALERT_KINDS[kind] as AnyEntry;
}

/** A kind's push text from its template and the caller's params, never from the alert's stored text. */
export function kindPushText<K extends AlertKind>(kind: K, params: PushParams<K>): PushText {
  return (ALERT_KINDS[kind] as unknown as AlertKindEntry<PushParams<K>>).pushText(params);
}

/** The name a kind's alert is counted under in the day's bundle, or "" for none. */
export function kindBundleName<K extends AlertKind>(kind: K, params: PushParams<K>): string {
  return (ALERT_KINDS[kind] as unknown as AlertKindEntry<PushParams<K>>).bundleName?.(params) ?? "";
}

/** Whether the public can raise the kind (it has a daily cap of its own). */
export function isPublicKind(kind: AlertKind): boolean {
  return kindEntry(kind).dailyCap !== undefined;
}

/** The loudest priority a kind may push at: 2 for one the public can raise, else 5. */
export function kindMaxPriority(kind: AlertKind): PushPriority {
  return isPublicKind(kind) ? PUBLIC_MAX_PRIORITY : 5;
}

/** Bundling is only for the silent priorities. */
export function canBundle(priority: PushPriority): boolean {
  return priority <= 2;
}

/** A kind's push without an override: on, at its priority, bundled at 1 unless its entry says otherwise. */
export function kindDefault(kind: AlertKind): PushSetting {
  const entry = kindEntry(kind);
  return {
    enabled: true,
    priority: entry.defaultPriority,
    delivery: entry.defaultDelivery ?? (entry.defaultPriority === 1 ? "bundled" : "now"),
  };
}

/** The most pushes of a kind a UTC day grants below priority 3: its own cap, or none (null). */
export function kindDailyCap(kind: string): number | null {
  return isAlertKind(kind) ? kindEntry(kind).dailyCap ?? null : null;
}
