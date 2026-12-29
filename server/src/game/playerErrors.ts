/*
 * What a player is told when a request of theirs fails. An error's own text
 * stays in the server's logs: it can name the server's paths, its database or
 * model-written ids. Only an error raised as a PlayerFacingError carries a line
 * meant for the player; every other one is answered with its request's
 * fallback line.
 */

/** An error with a line for the player beside the detail the logs keep. */
export class PlayerFacingError extends Error {
  constructor(
    readonly playerMessage: string,
    detail: string = playerMessage
  ) {
    super(detail);
    this.name = "PlayerFacingError";
  }
}

/** The line a player is told for a failed request: the error's own line when it has one for them, else the fallback. */
export function playerMessageOf(error: unknown, fallback: string): string {
  return error instanceof PlayerFacingError ? error.playerMessage : fallback;
}

/**
 * The code check's answer when the code names no story. The client reads it
 * as such and tells the player to check their code.
 * NOTE: This must match CODE_REFUSED in client/src/game/storyLoadFailure.ts.
 */
export const CODE_REFUSED = "Invalid code";
/** The code check's answer when the code names a story the server couldn't open; the client blames no one's code. */
export const STORY_UNAVAILABLE = "Story unavailable";

/** A choice that failed, for a reason the player can do nothing about but try again. */
export const CHOICE_FAILED_LINE = "Unable to process your choice. Please try again.";
/** A character pick that failed, likewise. */
export const CHARACTER_FAILED_LINE = "Unable to save your character choice. Please try again.";
/** Leaving a story failed. */
export const EXIT_FAILED_LINE = "We couldn't leave the story just now. Please try again.";

/** The player's connection is no longer tied to the story (a server restart, a second tab): a reload rejoins it. */
export const RELOAD_TO_REJOIN_LINE =
  "We lost track of your place in this story. Reload the page to pick up where you left off.";
/** The story the player's connection points to couldn't be read. */
export const STORY_MISSING_LINE =
  "We couldn't find this story just now. Reload the page and try again.";
/** A choice sent twice for the same turn. */
export const ALREADY_CHOSEN_LINE =
  "Your choice for this turn is already in. The story continues once every choice is made.";
/** A choice sent on the ending. */
export const STORY_ENDED_LINE = "This story has ended, so there are no more choices to make.";
/** A character pick sent when picking is closed. */
export const CHARACTERS_CLOSED_LINE =
  "Characters can't be picked right now. Reload the page to see where the story stands.";
/** A character pick that names no offered option. */
export const CHARACTER_OPTION_GONE_LINE =
  "That character option isn't available. Please pick again.";
