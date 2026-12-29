import type { ExtendedStoryMetadata } from "core/types/api";
import {
  mayBeStartedForOthers,
  startedForOthersBy,
  type DeviceCodes,
} from "./startedForOthers";

/*
 * The batches of stories one account started from the same World at once,
 * which share its title. Stories started within STORY_BATCH_GAP_MS of the
 * previous one form a batch, as "Start several stories at once" starts them,
 * and are numbered oldest first: "Story 2 of 6". Pass every story the account
 * started (the created-stories feed), not one list's selection, so a story's
 * number is the same on My Stories and its seat cards, whatever was removed
 * from a list or picked to print. When the World was started in more than
 * one batch, each label, and each seat card, also says when its batch
 * started.
 */

/** The longest pause between two starts of one batch. */
export const STORY_BATCH_GAP_MS = 10 * 60 * 1000;

/** A story's place in its batch; a story started on its own has no number. */
export interface StoryBatch {
  label: string;
  number: number | null;
  size: number;
  /** When the batch started, where its World was started in more than one batch. */
  start: string | null;
}

function startedAt(createdAt: number): string {
  return new Date(createdAt).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/** The account's stories of each World it started more than once. */
function sameWorldGroups(
  stories: ExtendedStoryMetadata[]
): ExtendedStoryMetadata[][] {
  const groups = new Map<string, ExtendedStoryMetadata[]>();
  for (const story of stories) {
    if (!story.creatorId || !story.templateId) continue;
    const key = JSON.stringify([story.creatorId, story.templateId]);
    groups.set(key, [...(groups.get(key) ?? []), story]);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

/** A group's stories oldest first, split where a start followed the last after a longer pause. */
function batchesOf(group: ExtendedStoryMetadata[]): ExtendedStoryMetadata[][] {
  const oldestFirst = [...group].sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
  );
  const batches: ExtendedStoryMetadata[][] = [];
  oldestFirst.forEach((story, index) => {
    const previous = oldestFirst[index - 1];
    if (previous && story.createdAt - previous.createdAt <= STORY_BATCH_GAP_MS) {
      batches[batches.length - 1].push(story);
    } else {
      batches.push([story]);
    }
  });
  return batches;
}

/**
 * A story's place in its batch and when the batch started; a batch of one
 * only differs by its start, as its group then spans several batches.
 */
function label(place: string | null, start: string | null): string {
  if (place && start) return `${place} · started ${start}`;
  return place ?? `Started ${start}`;
}

/**
 * The batch labels of a list's stories that the viewer started for others,
 * counted over `created`, every story the viewer started. The viewer's own
 * stories, replays of one World included, get none.
 */
export function startedForOthersLabels(
  listed: ExtendedStoryMetadata[],
  created: ExtendedStoryMetadata[],
  userId: string,
  device: DeviceCodes
): Map<string, string> {
  const batches = storyBatches(created, device);
  const labels = new Map<string, string>();
  for (const story of listed) {
    const batch = batches.get(story.id);
    if (batch && startedForOthersBy(story, userId, device.startedForOthers)) {
      labels.set(story.id, batch.label);
    }
  }
  return labels;
}

/**
 * Each story's batch by its id. Only stories started for others
 * (mayBeStartedForOthers) form batches, so a story the account started for
 * itself, say to try the World out just before a batch, never joins one; a
 * story removed from this device's list still counts. A story its account
 * started only once from its World has none.
 */
export function storyBatches(
  stories: ExtendedStoryMetadata[],
  device: DeviceCodes,
  formatStart: (createdAt: number) => string = startedAt
): Map<string, StoryBatch> {
  const startedForOthers = stories.filter((story) =>
    mayBeStartedForOthers(story, device)
  );
  const result = new Map<string, StoryBatch>();
  for (const group of sameWorldGroups(startedForOthers)) {
    const batches = batchesOf(group);
    for (const batch of batches) {
      const start = batches.length > 1 ? formatStart(batch[0].createdAt) : null;
      batch.forEach((story, index) => {
        const size = batch.length;
        const number = size > 1 ? index + 1 : null;
        const place = number ? `Story ${number} of ${size}` : null;
        result.set(story.id, { label: label(place, start), number, size, start });
      });
    }
  }
  return result;
}
