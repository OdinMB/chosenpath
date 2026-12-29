import type { GameErrorNotification, RateLimitInfo } from "core/types";

/*
 * The game page when it can't open the story it was sent to (StoryLoadFailed),
 * shown instead of the spinner. The server refuses a code that names no story
 * with one line, and answers a story it couldn't open with another, so only a
 * refusal points at the code. A page that hears nothing in time says so too,
 * and a code check turned away by the address's limit says how long to wait.
 */

/**
 * The server's line when the code names no story.
 * NOTE: This must match CODE_REFUSED in server/src/game/playerErrors.ts;
 * any other line reads as a server failure, which blames no one's code.
 */
export const CODE_REFUSED = "Invalid code";

/** How long the game page waits for its story before it says it couldn't open it */
export const STORY_LOAD_TIMEOUT_MS = 20_000;

/** Why the game page couldn't open its story */
export type StoryLoadFailure =
  /** The code names no story */
  | { kind: "refused" }
  /** The code's story couldn't be opened, or the code check itself failed */
  | { kind: "unavailable" }
  /** Nothing answered in time */
  | { kind: "noAnswer" }
  /** The address checked too many codes that named no story */
  | { kind: "rateLimited"; timeRemaining: number };

/** What the page tells the player */
export interface LoadFailureNotice {
  title: string;
  message: string;
  /** False when trying again can't help (a code that names no story); offered otherwise */
  offersTryAgain?: boolean;
}

const CODE_CHECK = "verify_code";

/** The failure a server error reports, or null when it is not the code check's or a story is on screen. */
export function loadFailureFrom(
  error: GameErrorNotification,
  storyOnScreen: boolean
): StoryLoadFailure | null {
  if (storyOnScreen || error.operationType !== CODE_CHECK) return null;
  return error.error === CODE_REFUSED
    ? { kind: "refused" }
    : { kind: "unavailable" };
}

/** The failure a rate limit reports, or null when it is not the code check's or a story is on screen. */
export function loadFailureFromLimit(
  operationType: string,
  rateLimit: RateLimitInfo,
  storyOnScreen: boolean
): StoryLoadFailure | null {
  if (storyOnScreen || operationType !== CODE_CHECK) return null;
  return { kind: "rateLimited", timeRemaining: rateLimit.timeRemaining };
}

/**
 * Whether the page still asks for its story: while nothing has failed, and
 * after nothing answered in time, since an answer that comes late still opens
 * it. Once the server has answered no, asking again would only be refused again.
 */
export function waitsForStory(failure: StoryLoadFailure | null): boolean {
  return failure === null || failure.kind === "noAnswer";
}

const COULD_NOT_OPEN = "We couldn't open this story";

function waitFor(timeRemaining: number): string {
  const minutes = Math.ceil(timeRemaining / 60_000);
  return minutes <= 1 ? "about a minute" : `${minutes} minutes`;
}

/** What the player is told about a failure, in their terms. */
export function describeLoadFailure(
  failure: StoryLoadFailure
): LoadFailureNotice {
  switch (failure.kind) {
    case "refused":
      return {
        title: "This code doesn't match any story",
        message:
          "Check the code with whoever gave it to you. The story may also have been deleted.",
        offersTryAgain: false,
      };
    case "unavailable":
      return {
        title: COULD_NOT_OPEN,
        message:
          "Something went wrong on our side while loading it. Please try again in a moment.",
      };
    case "noAnswer":
      return {
        title: COULD_NOT_OPEN,
        message: "The game didn't answer in time. Try again in a moment.",
      };
    case "rateLimited":
      return {
        title: "Too many tries just now",
        message: `This network has tried a lot of story codes in a short time. Wait ${waitFor(
          failure.timeRemaining
        )}, then try again.`,
      };
  }
}
