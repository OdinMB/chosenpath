import type { ExtendedStoryMetadata } from "core/types/api";
import { generateJoinLink } from "shared/utils/codeSetUtils";
import { storyBatches } from "shared/utils/storyBatches";
import type { DeviceCodes } from "shared/utils/startedForOthers";

/*
 * The printable seat cards of the stories someone started: one card per seat,
 * cut out and handed round. A story started together with others from its
 * World carries its number in that batch (storyBatches.ts), as My Stories
 * shows it, whichever stories are picked to print, and when its World was
 * started in more than one batch, the batch's start; a story started on its
 * own has no number. Seats are numbered within their story among the cards
 * it gets.
 */

export interface SeatCardData {
  storyId: string;
  storyTitle: string;
  /** The story's number in its batch, or null for a story started on its own. */
  storyNumber: number | null;
  /**
   * When the story's batch started, where its World was started in more than
   * one batch, so two batches printed together can be told apart; else null.
   */
  batchStart: string | null;
  /** The seat's place among its story's cards, from 1. */
  seatNumber: number;
  /** How many cards its story has; a story with one seat names no seat. */
  seatCount: number;
  code: string;
  joinLink: string;
}

/** player1, player2, …, player10 in seat order, not string order. */
function seatOrder(slot: string): number {
  const match = /(\d+)$/.exec(slot);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

/** A story's seat codes in seat order, leaving out seats without a code. */
function seatCodes(story: ExtendedStoryMetadata): string[] {
  return [...story.players]
    .sort((a, b) => seatOrder(a.playerSlot) - seatOrder(b.playerSlot))
    .flatMap((player) => (player.code ? [player.code] : []));
}

/**
 * The cards of the selected stories, oldest first, one card per seat that has
 * a code. `stories` are all the account's stories, which the batch numbers
 * are counted over.
 */
export function seatCardsFor(
  stories: ExtendedStoryMetadata[],
  selectedIds: ReadonlySet<string>,
  device: DeviceCodes
): SeatCardData[] {
  const batches = storyBatches(stories, device);
  return stories
    .filter((story) => selectedIds.has(story.id))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .flatMap((story) => {
      const codes = seatCodes(story);
      const batch = batches.get(story.id);
      return codes.map((code, seatIndex) => ({
        storyId: story.id,
        storyTitle: story.title,
        storyNumber: batch?.number ?? null,
        batchStart: batch?.start ?? null,
        seatNumber: seatIndex + 1,
        seatCount: codes.length,
        code,
        joinLink: generateJoinLink(code),
      }));
    });
}
