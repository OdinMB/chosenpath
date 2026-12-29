import { describe, expect, it, jest } from "@jest/globals";

jest.unstable_mockModule("../../../src/shared/db.js", () => ({
  getDb: () => ({ query: jest.fn() }),
}));

const {
  MAX_DELETIONS_PER_RUN,
  SEAT_OPENS_RECORDED_SINCE,
  STORY_RETENTION_MS,
  deleteInactiveStories,
  isInactive,
  storyRetentionJob,
} = await import("../../../src/stories/storyRetention.js");
type RetentionCandidate = import("../../../src/stories/storyRetention.js").RetentionCandidate;

/*
 * A story is inactive once 180 days have passed since its last activity: a
 * turn played, a seat opened, joined, archived or left (each moves
 * stories.updated_at; a seat's own time counts too). Seat opens are recorded
 * only since SEAT_OPENS_RECORDED_SINCE, so no story counts as inactive
 * before 180 days after it. Inactive stories are deleted everywhere; Worlds
 * are never candidates.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Well past the transition, so only a story's own times decide. */
const NOW = SEAT_OPENS_RECORDED_SINCE + 400 * DAY_MS;

const story = (id: string, updatedAt: number, latestSeatAt: number | null = null): RetentionCandidate => ({
  id,
  updatedAt,
  latestSeatAt,
});

/** "broken" fails to delete, "files-stuck" leaves its folder, "used-meanwhile" was used after the list was read. */
function deps(candidates: RetentionCandidate[]) {
  const listCandidates = jest
    .fn<(cutoff: number, limit: number) => Promise<RetentionCandidate[]>>()
    .mockResolvedValue(candidates);
  const deleteStory = jest.fn<
    (id: string, cutoff: number) => Promise<{ deleted: boolean; filesDeleted: boolean }>
  >(async (id) => {
    if (id === "broken") throw new Error(`could not delete ${id}`);
    if (id === "used-meanwhile") return { deleted: false, filesDeleted: false };
    return { deleted: true, filesDeleted: id !== "files-stuck" };
  });
  return { listCandidates, deleteStory };
}

describe("isInactive", () => {
  it("keeps a story until 180 full days have passed since its last activity", () => {
    expect(STORY_RETENTION_MS).toBe(180 * DAY_MS);
    expect(isInactive(story("s", NOW - STORY_RETENTION_MS + 1), NOW)).toBe(false);
    expect(isInactive(story("s", NOW - STORY_RETENTION_MS), NOW)).toBe(true);
    expect(isInactive(story("s", NOW - 365 * DAY_MS), NOW)).toBe(true);
  });

  it("keeps a story whose seat was used recently, even when the story's own time is old", () => {
    expect(isInactive(story("s", NOW - 300 * DAY_MS, NOW - 10 * DAY_MS), NOW)).toBe(false);
    expect(isInactive(story("s", NOW - 300 * DAY_MS, NOW - 200 * DAY_MS), NOW)).toBe(true);
  });

  it("counts no story as inactive until 180 days after seat opens began to be recorded", () => {
    const old = story("s", SEAT_OPENS_RECORDED_SINCE - 1000 * DAY_MS);
    expect(isInactive(old, SEAT_OPENS_RECORDED_SINCE + STORY_RETENTION_MS - 1)).toBe(false);
    expect(isInactive(old, SEAT_OPENS_RECORDED_SINCE + STORY_RETENTION_MS)).toBe(true);
  });
});

describe("deleteInactiveStories", () => {
  it("asks for candidates last active at or before the cutoff, oldest first, at most a batch", async () => {
    const d = deps([]);
    await deleteInactiveStories(NOW, { dryRun: false, ...d });
    expect(d.listCandidates).toHaveBeenCalledWith(NOW - STORY_RETENTION_MS, MAX_DELETIONS_PER_RUN);
  });

  it("deletes the inactive stories and keeps one whose seat was opened recently", async () => {
    const d = deps([
      story("old-1", NOW - 181 * DAY_MS),
      story("recent-seat", NOW - 181 * DAY_MS, NOW - DAY_MS),
      story("old-2", NOW - 500 * DAY_MS, NOW - 499 * DAY_MS),
    ]);

    const counts = await deleteInactiveStories(NOW, { dryRun: false, ...d });

    // Each delete checks inactivity again as of the same cutoff
    expect(d.deleteStory.mock.calls).toEqual([
      ["old-1", NOW - STORY_RETENTION_MS],
      ["old-2", NOW - STORY_RETENTION_MS],
    ]);
    expect(counts).toEqual({ inactive: 2, deleted: 2, keptActive: 0, failed: 0, filesLeft: 0 });
  });

  it("keeps a story that was used after the list was read", async () => {
    const d = deps([story("used-meanwhile", NOW - 200 * DAY_MS), story("a", NOW - 200 * DAY_MS)]);

    const counts = await deleteInactiveStories(NOW, { dryRun: false, ...d });

    expect(counts).toEqual({ inactive: 2, deleted: 1, keptActive: 1, failed: 0, filesLeft: 0 });
  });

  it("goes on after a story that fails to delete, and counts files that could not be removed", async () => {
    const d = deps([
      story("a", NOW - 200 * DAY_MS),
      story("broken", NOW - 200 * DAY_MS),
      story("files-stuck", NOW - 200 * DAY_MS),
    ]);
    jest.spyOn(console, "error").mockImplementation(() => undefined);

    const counts = await deleteInactiveStories(NOW, { dryRun: false, ...d });

    expect(d.deleteStory).toHaveBeenCalledTimes(3);
    expect(counts).toEqual({ inactive: 3, deleted: 2, keptActive: 0, failed: 1, filesLeft: 1 });
    jest.restoreAllMocks();
  });

  it("in a dry run counts the inactive stories and deletes nothing", async () => {
    const d = deps([story("a", NOW - 200 * DAY_MS), story("b", NOW - DAY_MS)]);

    const counts = await deleteInactiveStories(NOW, { dryRun: true, ...d });

    expect(d.deleteStory).not.toHaveBeenCalled();
    expect(counts).toEqual({ inactive: 1, deleted: 0, keptActive: 0, failed: 0, filesLeft: 0, dryRun: 1 });
  });

  it("does not look for candidates before the transition has passed", async () => {
    const d = deps([story("a", 0)]);

    const counts = await deleteInactiveStories(SEAT_OPENS_RECORDED_SINCE + DAY_MS, { dryRun: false, ...d });

    expect(d.listCandidates).not.toHaveBeenCalled();
    expect(d.deleteStory).not.toHaveBeenCalled();
    expect(counts).toEqual({ inactive: 0, deleted: 0, keptActive: 0, failed: 0, filesLeft: 0 });
  });
});

describe("storyRetentionJob", () => {
  it("runs daily under a fixed name", () => {
    expect(storyRetentionJob.name).toBe("story-retention");
    expect(storyRetentionJob.intervalMs).toBe(DAY_MS);
  });
});
