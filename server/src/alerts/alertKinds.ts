import type { AlertSeverity, PushPriority } from "core/types/api.js";

/*
 * The catalog of owner-alert kinds (.context/owner-alerts.md): one entry per
 * meaning an alert can have, not per caller. Every notify() names its kind
 * (AlertInput.kind), so a caller without a catalogued kind fails the type
 * check, and alertKinds.test.ts fails when a kind has no caller left. A kind
 * the owner has not overridden on the push settings page (pushSettings.ts)
 * pushes by its default here.
 */

export interface PushSetting {
  enabled: boolean;
  priority: PushPriority;
}

interface AlertKindEntry {
  /** Decides the default, and whether the daily cap may turn its push away (never for critical) */
  severity: AlertSeverity;
  label: string;
  /** When it fires, for the push settings page */
  description: string;
  /**
   * Raised by what the public can do (a form, a sign-up): its own daily cap of
   * pushes inside the shared one, so a bot on a public form can never use up
   * the day and silence a crash alert.
   */
  dailyCap?: number;
  /** An exception to the severity's default, where the owner asked for it */
  defaultEnabled?: boolean;
  defaultPriority?: PushPriority;
}

// The owner's decision of 2026-12-08: problems on at 4, the usage kinds on at 2 (silent, in the drawer)
const USAGE_DEFAULT = { defaultEnabled: true, defaultPriority: 2 } as const;

export const ALERT_KINDS = {
  // Problems
  process_crash: {
    severity: "critical",
    label: "Server crashed",
    description:
      "An unhandled error stopped the server; Render restarts it. A crash loop pushes once a day while unseen, or on each crash if the database is too slow to answer.",
  },
  content_filter_unavailable: {
    severity: "critical",
    label: "Content filter unavailable",
    description:
      "The safety filter got no verdict after its retry, so it refuses every new story, AI Draft and editor image request until it answers again.",
  },
  spend_ceiling_reached: {
    severity: "warning",
    label: "Daily spend ceiling reached",
    description:
      "A kind of story (without or with an account) reached today's spend ceiling: its new stories are refused until midnight UTC. Once per kind and day.",
  },
  spend_ceiling_near: {
    severity: "warning",
    label: "Spend near the ceiling",
    description: "A kind of story passed 80% of today's spend ceiling. Once per kind and day.",
  },
  story_turn_failed: {
    severity: "warning",
    label: "Story turns failing",
    description:
      "A story's turn could not be written even after it was sent again, so its players see \"Try again\". The count says how often.",
  },
  image_generation_failed: {
    severity: "warning",
    label: "Images failing",
    description:
      "An image request failed after the image API's retries (not a content refusal). Stories go on without the picture.",
  },

  // Signs of use, which the public triggers
  feedback_received: {
    severity: "info",
    label: "New feedback",
    description: "Someone sent feedback. The push says only its kind and rating; at most 10 push a day.",
    dailyCap: 10,
    ...USAGE_DEFAULT,
  },
  account_created: {
    severity: "info",
    label: "New account",
    description: "Someone created an account; nothing about who. At most 20 push a day.",
    dailyCap: 20,
    ...USAGE_DEFAULT,
  },
  newsletter_signup: {
    severity: "info",
    label: "Newsletter signup",
    description: "Someone subscribed to the newsletter; never the address. At most 20 push a day.",
    dailyCap: 20,
    ...USAGE_DEFAULT,
  },
  several_stories_started: {
    severity: "info",
    label: "Several stories started",
    description:
      "A signed-in account started several stories at once from a World: how many, and the World's title. At most 20 push a day.",
    dailyCap: 20,
    ...USAGE_DEFAULT,
  },
} as const satisfies Record<string, AlertKindEntry>;

export type AlertKind = keyof typeof ALERT_KINDS;

/** The kinds in catalog order, the settings page's order. */
export const ALERT_KIND_IDS = Object.keys(ALERT_KINDS) as AlertKind[];

export function isAlertKind(value: unknown): value is AlertKind {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(ALERT_KINDS, value);
}

export function kindEntry(kind: AlertKind): AlertKindEntry {
  return ALERT_KINDS[kind];
}

// The skill's rule (critical 5, warning 4, info off at 3), with critical at 4 by the owner's decision
const SEVERITY_DEFAULTS: Record<AlertSeverity, PushSetting> = {
  critical: { enabled: true, priority: 4 },
  warning: { enabled: true, priority: 4 },
  info: { enabled: false, priority: 3 },
};

/** The push a severity gets by default. */
export function severityDefault(severity: AlertSeverity): PushSetting {
  return { ...SEVERITY_DEFAULTS[severity] };
}

/** A kind's push without an override: its severity's default, unless its entry sets its own. */
export function kindDefault(kind: AlertKind): PushSetting {
  const entry = kindEntry(kind);
  const base = SEVERITY_DEFAULTS[entry.severity];
  return {
    enabled: entry.defaultEnabled ?? base.enabled,
    priority: entry.defaultPriority ?? base.priority,
  };
}

/** The most pushes of a kind a UTC day grants, short of a critical slot: its own cap, or none (null). */
export function kindDailyCap(kind: string): number | null {
  return isAlertKind(kind) ? kindEntry(kind).dailyCap ?? null : null;
}
