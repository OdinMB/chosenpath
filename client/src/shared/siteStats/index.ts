import { createSiteStats, type SiteStats } from "./createSiteStats";
import { reportedPath } from "./reportedPath";

/**
 * Visitor statistics with Pirsch. The privacy page describes what is sent and
 * which actions are counted: change it together with anything here.
 */

/** The counted actions and their details: fixed values only, never anything a visitor typed or an id. */
interface CountedEvents {
  "Story started": { kind: "World" | "own premise"; players: number };
  "Account created": Record<string, never>;
  "Newsletter sign-up": Record<string, never>;
  "Donate click": { place: "footer button" | "footer icon" | "stewardship page" };
}

let stats: SiteStats | undefined;

/** Made on first use, since there is no window where the tests import this. */
function siteStats(): SiteStats | undefined {
  if (typeof window === "undefined") return undefined;
  stats ??= createSiteStats({
    // Public: it only allows sending
    code: "v41kM5Phy9B2BrKINBtqTAdD22KZiQlJ",
    hostname: "chosenpath.ai",
    reportedPath,
  });
  return stats;
}

/** Counts the current page and every later navigation. Call once, at startup. */
export function startSiteStats(): void {
  siteStats()?.start();
}

/** Counts an action, once it has succeeded. */
export function countEvent<Name extends keyof CountedEvents>(
  name: Name,
  details: CountedEvents[Name]
): void {
  siteStats()?.event(name, details);
}
