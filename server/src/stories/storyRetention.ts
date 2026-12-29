import { Logger } from "shared/logger.js";
import { storyRetentionDryRun } from "server/config.js";
import type { JobCounts, ScheduledJob } from "server/scheduler/scheduler.js";
import { storyDbService } from "./StoryDbService.js";
import { deleteStoryEverywhere, type StoryDeletionResult } from "./storyDeletion.js";

/*
 * Stories nobody has used for 180 days are deleted, with their seats, their
 * story file and their images (deleteStoryEverywhere). Worlds (templates) are
 * never candidates: only rows of the stories table are.
 *
 * A story's last activity is the later of stories.updated_at and its seats'
 * last_played_at. updated_at moves when the story is created, a turn is
 * written, a player picks a character or a choice, a seat is archived or
 * left, and (since SEAT_OPENS_RECORDED_SINCE) when a seat is opened or
 * rejoined (ConnectionManager.addPlayer). Before that date opening a seat
 * was not recorded anywhere, so a story counts as last active no earlier
 * than that date: nothing someone opened without playing is deleted for want
 * of a record.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export const STORY_RETENTION_DAYS = 180;
export const STORY_RETENTION_MS = STORY_RETENTION_DAYS * DAY_MS;

/**
 * From when opening a seat moves stories.updated_at. Must not be earlier than
 * the day that change went live; no story is deleted before 180 days after it.
 */
export const SEAT_OPENS_RECORDED_SINCE = Date.UTC(2027, 1, 1);

/** Deleted per run at most, oldest first; the rest wait for the next day. */
export const MAX_DELETIONS_PER_RUN = 500;

export type RetentionCandidate = {
  id: string;
  /** stories.updated_at, epoch ms */
  updatedAt: number;
  /** The latest story_players.last_played_at, or null when no seat has one */
  latestSeatAt: number | null;
};

const logger = Logger.forService("StoryRetention");

export function lastActivityAt(story: RetentionCandidate): number {
  return Math.max(story.updatedAt, story.latestSeatAt ?? 0, SEAT_OPENS_RECORDED_SINCE);
}

/** Inactive once 180 full days have passed since the story's last activity. */
export function isInactive(story: RetentionCandidate, now: number): boolean {
  return now - lastActivityAt(story) >= STORY_RETENTION_MS;
}

export type RetentionDeps = {
  /** Stories whose updated_at is at or before the cutoff, oldest first. */
  listCandidates: (cutoff: number, limit: number) => Promise<RetentionCandidate[]>;
  /** Deletes the story only if it had no activity after the cutoff. */
  deleteStory: (storyId: string, cutoff: number) => Promise<StoryDeletionResult>;
};

const defaultDeps: RetentionDeps = {
  listCandidates: (cutoff, limit) => storyDbService.listRetentionCandidates(cutoff, limit),
  deleteStory: (storyId, cutoff) => deleteStoryEverywhere(storyId, { inactiveAsOf: cutoff }),
};

/**
 * Deletes the inactive stories (in a dry run, only counts them). Each delete
 * checks inactivity again, so a story used since the list was read is kept
 * (counted as keptActive). A story that fails to delete is logged by id and
 * counted; the others go on.
 */
export async function deleteInactiveStories(
  now: number,
  options: { dryRun: boolean } & Partial<RetentionDeps>
): Promise<JobCounts> {
  const { listCandidates, deleteStory } = { ...defaultDeps, ...options };
  const counts = { inactive: 0, deleted: 0, keptActive: 0, failed: 0, filesLeft: 0 };
  const cutoff = now - STORY_RETENTION_MS;
  // Within 180 days of the first recorded seat opens nothing can be inactive
  if (SEAT_OPENS_RECORDED_SINCE > cutoff) return counts;

  const inactive = (await listCandidates(cutoff, MAX_DELETIONS_PER_RUN)).filter((story) =>
    isInactive(story, now)
  );
  counts.inactive = inactive.length;
  if (options.dryRun) return { ...counts, dryRun: 1 };

  for (const story of inactive) {
    try {
      const { deleted, filesDeleted } = await deleteStory(story.id, cutoff);
      if (!deleted) {
        counts.keptActive++;
        continue;
      }
      counts.deleted++;
      if (!filesDeleted) counts.filesLeft++;
    } catch (error) {
      counts.failed++;
      logger.error(`Could not delete inactive story ${story.id}`, error);
    }
  }
  return counts;
}

export const storyRetentionJob: ScheduledJob = {
  name: "story-retention",
  intervalMs: DAY_MS,
  run: (now) => deleteInactiveStories(now, { dryRun: storyRetentionDryRun() }),
};
