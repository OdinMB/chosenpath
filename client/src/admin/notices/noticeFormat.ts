import type {
  AlertKindPushSetting,
  AlertPushStatus,
  AlertSeverity,
  OwnerAlert,
  PushDelivery,
  PushPriority,
  UnseenAlertCount,
} from "core/types/api";
import type { TabBadge } from "components/ui";

/*
 * The words and numbers the Notices pages and the admin header's badge show,
 * kept apart from the components so they can be tested without a browser.
 */

/** Fired on window when notices were marked seen, so the header's badge reads its count again. */
export const NOTICES_CHANGED_EVENT = "admin-notices-changed";

export function announceNoticesChanged(): void {
  window.dispatchEvent(new Event(NOTICES_CHANGED_EVENT));
}

/** The badge's text: the unseen count, "99+" beyond 99; null shows no badge. */
export function badgeText(unseen: number): string | null {
  if (unseen <= 0) return null;
  return unseen > 99 ? "99+" : String(unseen);
}

/** What a screen reader says for the badge. */
export function badgeLabel(unseen: number, unseenCritical: number): string {
  const notices = `${unseen} unseen ${unseen === 1 ? "notice" : "notices"}`;
  return unseenCritical > 0 ? `${notices}, ${unseenCritical} critical` : notices;
}

/** The Notices tab's badge: the unseen count, red while a critical one is unseen; none when all are seen. */
export function noticesBadge(count: UnseenAlertCount | null): TabBadge | undefined {
  const text = count ? badgeText(count.unseen) : null;
  if (!count || !text) return undefined;
  return {
    text,
    label: badgeLabel(count.unseen, count.unseenCritical),
    tone: count.unseenCritical > 0 ? "urgent" : "normal",
  };
}

export const SEVERITY_LABELS: Record<AlertSeverity, string> = {
  critical: "Critical",
  warning: "Warning",
  info: "Info",
};

/** ntfy's names for its priorities, with what each does on the phone. */
export const PRIORITY_LABELS: Record<PushPriority, string> = {
  1: "1 · Min (no sound, folded away)",
  2: "2 · Low (silent, in the drawer)",
  3: "3 · Default (sound)",
  4: "4 · High (sound, pops up)",
  5: "5 · Urgent (long vibration, pops up)",
};

export const DELIVERY_LABELS: Record<PushDelivery, string> = {
  now: "Now, one by one",
  bundled: "In the day's bundle",
};

/** The line under a kind's name on the push settings page: its mark, and the rules that hold for it. */
export function kindNote(
  setting: Pick<AlertKindPushSetting, "severity" | "dailyCap" | "maxPriority" | "earlyPings" | "priority">
): string {
  const parts = [SEVERITY_LABELS[setting.severity]];
  if (setting.priority >= 3) parts.push("pushes even past the daily cap");
  if (setting.dailyCap !== null) parts.push(`at most ${setting.dailyCap} a day`);
  if (setting.maxPriority < 5) parts.push(`the public can raise it, so priority ${setting.maxPriority} at most`);
  if (setting.earlyPings !== null) {
    parts.push(`the first ${setting.earlyPings} and each milestone push one by one at priority 2`);
  }
  return parts.join(" · ");
}

/** A time as the page shows it: the browser's local date and time. */
export function shownTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** When a notice happened: once, or how often between its first and last time. */
export function occurrenceLine(alert: Pick<OwnerAlert, "count" | "firstOccurredAt" | "lastOccurredAt">): string {
  if (alert.count <= 1) return shownTime(alert.lastOccurredAt);
  return `${alert.count} times, last ${shownTime(alert.lastOccurredAt)}, first ${shownTime(alert.firstOccurredAt)}`;
}

const ADMIN_SECTIONS: Record<string, string> = {
  feedback: "Feedback",
  stories: "Stories",
  system: "System",
  templates: "Worlds",
  users: "Users",
};

/** The words of a notice's link, by the admin page it opens. */
export function linkLabel(link: string): string {
  const section = link.split("/").filter(Boolean)[1] ?? "";
  return `Go to ${ADMIN_SECTIONS[section] ?? "the page"}`;
}

/** Today's pushes against the cap. */
export function capLine(cap: AlertPushStatus["cap"]): string {
  const over = cap.sent > cap.limit ? " (alerts at priority 3 and above go past the cap)" : "";
  return `${cap.sent} of ${cap.limit} today (UTC)${over}`;
}

/** The newest failed push, or that there was none within a week. */
export function lastFailureLine(lastFailure: AlertPushStatus["lastFailure"]): string {
  if (!lastFailure) return "None in the last 7 days";
  return `${lastFailure.reason}, ${shownTime(lastFailure.at)}`;
}
