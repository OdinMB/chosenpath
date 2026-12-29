import type { ExtendedStoryMetadata, StoryPlayerEntry } from "core/types/api";
import {
  STORY_BATCH_GAP_MS,
  startedForOthersLabels,
  storyBatches,
} from "../../../src/shared/utils/storyBatches";

/*
 * Stories one account started from the same World at once share a title, so
 * My Stories and the seat cards number them the same way: "Story 2 of 6",
 * oldest first, within the batch they were started in. The batches come from
 * every story the account started, so a story taken off one list, or a list
 * in another order, numbers nothing differently. When the same World was
 * started in more than one batch, the label also says when each one started.
 */

const MINUTE = 60 * 1000;
const T0 = 1_700_000_000_000;

function seat(code: string, userId: string | null = null): StoryPlayerEntry {
  return {
    storyId: "s",
    playerSlot: `player-${code}`,
    code,
    userId,
    lastPlayedAt: null,
    status: "active",
  };
}

/** A story with one seat, which nobody has opened yet. */
function story(
  id: string,
  createdAt: number,
  overrides: Partial<ExtendedStoryMetadata> = {}
): ExtendedStoryMetadata {
  return {
    id,
    title: "The Lighthouse",
    templateId: "world-1",
    difficultyLevel: { modifier: 0, title: "Normal" },
    createdAt,
    updatedAt: createdAt,
    maxTurns: 5,
    generateImages: false,
    creatorId: "teacher",
    currentBeat: 0,
    players: [seat(`${id}-1`)],
    ...overrides,
  };
}

const startedAt = (createdAt: number) => `t+${(createdAt - T0) / MINUTE}m`;

/** Every seat code of the stories, as "Start several stories at once" marks them. */
function marksOf(stories: ExtendedStoryMetadata[]): string[] {
  return stories.flatMap((s) => s.players.flatMap((p) => (p.code ? [p.code] : [])));
}

/** The stories' batches, all of them stored and marked as started for others on this device. */
function batchesOfMarked(stories: ExtendedStoryMetadata[]) {
  const codes = marksOf(stories);
  return storyBatches(stories, { stored: codes, startedForOthers: codes }, startedAt);
}

function labels(stories: ExtendedStoryMetadata[]): Map<string, string> {
  return new Map(
    [...batchesOfMarked(stories)].map(([id, batch]) => [id, batch.label])
  );
}

describe("storyBatches", () => {
  it("numbers a batch oldest first, whatever order the list has", () => {
    const batches = batchesOfMarked([
      story("c", T0 + 20_000),
      story("a", T0),
      story("b", T0 + 10_000),
    ]);

    expect(batches.get("a")).toEqual({ label: "Story 1 of 3", number: 1, size: 3, start: null });
    expect(batches.get("b")).toEqual({ label: "Story 2 of 3", number: 2, size: 3, start: null });
    expect(batches.get("c")).toEqual({ label: "Story 3 of 3", number: 3, size: 3, start: null });
  });

  it("leaves a story the account started for itself out of the batch it was started beside", () => {
    // A try-out of the World, played by the account, just before the batch
    const tryOut = story("t", T0 - MINUTE, { players: [seat("t-1", "teacher")] });
    // And one it started for itself but hasn't opened: one seat, unmarked
    const unopened = story("u", T0 - 30_000);
    const batch = [story("a", T0), story("b", T0 + 5_000)];
    const device = {
      stored: [...marksOf(batch), "t-1", "u-1"],
      startedForOthers: marksOf(batch),
    };

    const batches = storyBatches([tryOut, unopened, ...batch], device, startedAt);

    expect(batches.has("t")).toBe(false);
    expect(batches.has("u")).toBe(false);
    expect(batches.get("a")?.label).toBe("Story 1 of 2");
    expect(batches.get("b")?.label).toBe("Story 2 of 2");
  });

  it("keeps a single-seat story removed from this device in its batch", () => {
    // Removing forgets a story's codes and their marks on this device
    const batch = [story("a", T0), story("b", T0 + 5_000), story("c", T0 + 10_000)];
    const kept = marksOf(batch.slice(1));

    const batches = storyBatches(batch, { stored: kept, startedForOthers: kept }, startedAt);

    expect(batches.get("b")?.label).toBe("Story 2 of 3");
    expect(batches.get("c")?.label).toBe("Story 3 of 3");
  });

  it("counts an unmarked story with several seats nobody holds, stored before the marks", () => {
    const older = [
      story("a", T0, { players: [seat("a-1"), seat("a-2")] }),
      story("b", T0 + 5_000, { players: [seat("b-1"), seat("b-2")] }),
    ];
    const device = { stored: marksOf(older), startedForOthers: [] };

    expect(storyBatches(older, device, startedAt).get("b")?.label).toBe("Story 2 of 2");
  });

  it("gives each story its batch's start when the World was started in several batches", () => {
    const later = T0 + STORY_BATCH_GAP_MS + MINUTE;
    const batches = batchesOfMarked([
      story("a", T0),
      story("b", T0 + 5_000),
      story("c", later),
      story("d", later + 5_000),
    ]);

    expect(batches.get("b")?.start).toBe("t+0m");
    expect(batches.get("d")?.start).toBe(startedAt(later));
  });

  it("numbers by the World, though the stories' titles differ", () => {
    // A story's title can change once its setup is written
    const result = labels([story("a", T0), story("b", T0 + 5_000, { title: "The Harbour" })]);

    expect(result.get("b")).toBe("Story 2 of 2");
  });

  it("labels nothing started alone from its World", () => {
    expect(labels([story("a", T0), story("b", T0, { templateId: "world-2" })]).size).toBe(0);
  });

  it("keeps apart stories of another World, another account or no World", () => {
    const result = labels([
      story("a", T0),
      story("b", T0, { templateId: "world-2" }),
      story("c", T0, { creatorId: "someone-else" }),
      story("d", T0, { templateId: undefined }),
      story("e", T0, { templateId: undefined }),
      story("f", T0, { creatorId: null }),
      story("g", T0, { creatorId: null }),
    ]);

    expect(result.size).toBe(0);
  });

  it("numbers each batch of the same World on its own and says when it started", () => {
    const later = T0 + STORY_BATCH_GAP_MS + MINUTE;
    const result = labels([
      story("a", T0),
      story("b", T0 + 5_000),
      story("c", later),
      story("d", later + 5_000),
    ]);

    expect(result.get("a")).toBe("Story 1 of 2 · started t+0m");
    expect(result.get("b")).toBe("Story 2 of 2 · started t+0m");
    expect(result.get("c")).toBe(`Story 1 of 2 · started ${startedAt(later)}`);
    expect(result.get("d")).toBe(`Story 2 of 2 · started ${startedAt(later)}`);
  });

  it("names only the start of a story started on its own beside a batch, and gives it no number", () => {
    const later = T0 + STORY_BATCH_GAP_MS + MINUTE;
    const batches = batchesOfMarked([story("a", T0), story("b", T0 + 5_000), story("c", later)]);

    expect(batches.get("a")?.label).toBe("Story 1 of 2 · started t+0m");
    expect(batches.get("c")).toEqual({
      label: `Started ${startedAt(later)}`,
      number: null,
      size: 1,
      start: startedAt(later),
    });
  });

  it("keeps a batch whole while each start follows the last within the gap", () => {
    const step = STORY_BATCH_GAP_MS - 1;
    const result = labels([story("a", T0), story("b", T0 + step), story("c", T0 + 2 * step)]);

    expect(result.get("c")).toBe("Story 3 of 3");
  });
});

describe("startedForOthersLabels", () => {
  const created = [
    story("a", T0, { players: [seat("A1"), seat("A2")] }),
    story("b", T0 + 5_000, { players: [seat("B1"), seat("B2")] }),
    story("c", T0 + 10_000, { players: [seat("C1"), seat("C2")] }),
  ];

  it("numbers the listed stories started for others over every story started, so a removal renumbers nothing", () => {
    // Story a was removed from the list; it still counts
    const kept = ["B1", "B2", "C1", "C2"];
    const result = startedForOthersLabels(created.slice(1), created, "teacher", {
      stored: kept,
      startedForOthers: kept,
    });

    expect(result.get("b")).toBe("Story 2 of 3");
    expect(result.get("c")).toBe("Story 3 of 3");
  });

  it("labels none of the viewer's own replays of a World", () => {
    const replays = [
      story("r1", T0, { players: [seat("R1", "teacher")] }),
      story("r2", T0 + 5_000, { players: [seat("R2", "teacher")] }),
    ];
    const device = { stored: ["R1", "R2"], startedForOthers: [] };

    expect(startedForOthersLabels(replays, replays, "teacher", device).size).toBe(0);
  });
});

describe("storyBatches gap", () => {
  it("splits a batch once a start follows the last after more than the gap", () => {
    const result = labels([story("a", T0), story("b", T0 + STORY_BATCH_GAP_MS + 1)]);

    expect(result.get("a")).toMatch(/^Started /);
    expect(result.get("b")).toMatch(/^Started /);
  });
});
