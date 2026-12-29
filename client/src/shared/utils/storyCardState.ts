import type { ExtendedStoryMetadata, StoryPlayerEntry } from "core/types/api";
import { startedForOthersBy } from "./startedForOthers";

/*
 * What a story card on My Stories shows for the story's state. The story's
 * beat count is its turns plus, once it is over, the ending: a story whose
 * beats outnumber its turns is finished (Story.isStoryComplete).
 */

type StoryProgress = Pick<ExtendedStoryMetadata, "currentBeat" | "maxTurns">;

export function isStoryFinished(story: StoryProgress): boolean {
  return typeof story.currentBeat === "number" && story.currentBeat > story.maxTurns;
}

/** "Finished", "3 / 5 turns", or "5 turns" when the beat is not known. */
export function storyProgressLabel(story: StoryProgress): string {
  if (isStoryFinished(story)) return "Finished";
  return typeof story.currentBeat === "number"
    ? `${story.currentBeat} / ${story.maxTurns} turns`
    : `${story.maxTurns} turns`;
}

/**
 * The card's main button: resume a seat, open its ending (where the recap
 * follows), open the seat cards of a story the viewer started for others, or
 * nothing when no seat is the viewer's to open.
 */
export type StoryCardAction =
  | { kind: "resume"; code: string }
  | { kind: "ending"; code: string }
  | { kind: "seat-cards" }
  | { kind: "none" };

/** The viewer's own seat's code, else the code of the story's only coded seat. */
function playableCode(story: ExtendedStoryMetadata): string | undefined {
  const own = story.players.find((player) => player.isCurrentUser)?.code;
  if (own) return own;
  const coded = story.players.filter((player) => player.code);
  return coded.length === 1 ? coded[0].code : undefined;
}

/** `codesStartedForOthers`: this device's marks (getCodesStartedForOthers). */
export function storyCardAction(
  story: ExtendedStoryMetadata,
  userId: string | undefined,
  codesStartedForOthers: readonly string[]
): StoryCardAction {
  // Opening a seat while signed in links it to the account, so a story
  // started for others never opens one of its players' seats
  if (userId && startedForOthersBy(story, userId, codesStartedForOthers)) {
    return { kind: "seat-cards" };
  }
  const code = playableCode(story);
  if (!code) return { kind: "none" };
  return isStoryFinished(story) ? { kind: "ending", code } : { kind: "resume", code };
}

/**
 * What Archive and Delete change: the viewer's own seat (or the only seat of
 * the viewer's own story they haven't opened yet), or, on a story started for
 * others, only this device's copy of its codes, which is what puts it on the
 * viewer's list. Its seats are its players', and changing them would take
 * the story from their lists too.
 */
export type StoryRemoval =
  | { kind: "seat"; playerSlot: string }
  | { kind: "this-device"; codes: string[] };

export function storyRemoval(
  story: ExtendedStoryMetadata,
  userId: string,
  codesStartedForOthers: readonly string[]
): StoryRemoval | null {
  const own = story.players.find((player) => player.isCurrentUser);
  if (own) return { kind: "seat", playerSlot: own.playerSlot };
  if (startedForOthersBy(story, userId, codesStartedForOthers)) {
    return {
      kind: "this-device",
      codes: story.players.flatMap((player) => (player.code ? [player.code] : [])),
    };
  }
  // The server lets a story's starter change its seats' status
  if (story.creatorId === userId && story.players.length === 1) {
    return { kind: "seat", playerSlot: story.players[0].playerSlot };
  }
  return null;
}

/**
 * A seat's mark in a story with several seats: Pending while its choice is
 * awaited, Waiting while it waits for others (the viewer's own seat only
 * while someone else is pending). A finished story awaits nobody, and a seat
 * that was archived or left is marked so elsewhere.
 */
export function seatStatusLabel(
  story: ExtendedStoryMetadata,
  player: StoryPlayerEntry
): "Pending" | "Waiting" | null {
  if (story.players.length < 2 || isStoryFinished(story)) return null;
  if (player.status !== "active") return null;
  if (player.isPending) return "Pending";
  if (!player.isCurrentUser) return "Waiting";
  const someoneElsePending = story.players.some(
    (other) => other.isPending && other.playerSlot !== player.playerSlot
  );
  return someoneElsePending ? "Waiting" : null;
}
