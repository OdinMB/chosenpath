import type { ExtendedStoryMetadata } from "core/types/api";

/**
 * Whether the account started the story for other players to play: it
 * started it and holds none of its seats, and this device marked its codes as
 * started for others ("Start several stories at once" marks every code it
 * stores). Its seats are its players': the account neither links nor opens
 * them.
 *
 * Every seat starts without an account until it is opened, so an account's
 * own story it hasn't opened yet holds none of its seats either; without the
 * device's marks only a story with several seats, of which the starter could
 * open at most one, is taken as started for others (codes stored before the
 * marks existed).
 */
export function startedForOthersBy(
  story: Pick<ExtendedStoryMetadata, "creatorId" | "players">,
  userId: string,
  codesStartedForOthers: readonly string[]
): boolean {
  if (story.creatorId !== userId) return false;
  if (story.players.some((player) => player.userId === userId)) return false;
  const marked = story.players.some(
    (player) => player.code !== undefined && codesStartedForOthers.includes(player.code)
  );
  return marked || story.players.length > 1;
}

/** The seat codes this device holds, and those of them it marked as started for others. */
export interface DeviceCodes {
  stored: readonly string[];
  startedForOthers: readonly string[];
}

/**
 * Whether a story its creator holds no seat in may have been started for
 * others, for numbering batches over every story the account started, some
 * of which this device no longer holds (or never did). Only a story this
 * device holds unmarked with a single seat is known to be the creator's own,
 * not yet opened; any other is taken as started for others, as
 * startedForOthersBy takes it where it can tell.
 */
export function mayBeStartedForOthers(
  story: Pick<ExtendedStoryMetadata, "creatorId" | "players">,
  device: DeviceCodes
): boolean {
  if (!story.creatorId) return false;
  if (startedForOthersBy(story, story.creatorId, device.startedForOthers)) return true;
  if (story.players.some((player) => player.userId === story.creatorId)) return false;
  return !story.players.some(
    (player) => player.code !== undefined && device.stored.includes(player.code)
  );
}
