import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import fs from "fs";
import os from "os";
import path from "path";

/*
 * Deleting a story everywhere: its seats and its row in the database, its
 * folder (story file, pregenerations, images), and what this process
 * remembers about it, so its join codes stop answering. Its World and other
 * stories are untouched. The admin delete and the retention job share it.
 */

type Query = { text: string; params: unknown[] };
const queries: Query[] = [];
/** story_players rows the fake database knows, by code */
const seats = new Map<string, { story_id: string; player_slot: string }>();
/** stories.updated_at the fake database knows, by story id */
const storyTimes = new Map<string, number>();

const mockQuery = jest.fn(async (text: string, params: unknown[] = []) => {
  queries.push({ text, params });
  if (text.startsWith("UPDATE stories SET updated_at")) {
    storyTimes.set(params[1] as string, params[0] as number);
    return { rows: [], rowCount: 1 };
  }
  if (text.startsWith("DELETE FROM stories s")) {
    // The conditional delete: only a story not used after the cutoff
    const updatedAt = storyTimes.get(params[0] as string);
    const inactive = updatedAt !== undefined && updatedAt <= (params[1] as number);
    if (inactive) storyTimes.delete(params[0] as string);
    return { rows: [], rowCount: inactive ? 1 : 0 };
  }
  if (text.startsWith("SELECT story_id, player_slot FROM story_players WHERE code")) {
    const seat = seats.get(params[0] as string);
    return { rows: seat ? [seat] : [], rowCount: seat ? 1 : 0 };
  }
  if (text.startsWith("DELETE FROM story_players")) {
    for (const [code, seat] of seats) if (seat.story_id === params[0]) seats.delete(code);
    return { rows: [], rowCount: 1 };
  }
  if (text.startsWith("SELECT creator_id FROM stories")) {
    return { rows: [{ creator_id: "creator-1" }], rowCount: 1 };
  }
  return { rows: [], rowCount: 1 };
});

// One log for the pool and its connections: these tests check what is deleted, not on which connection
jest.unstable_mockModule("../../../src/shared/db.js", () => ({
  getDb: () => ({
    query: mockQuery,
    connect: async () => ({ query: mockQuery, release: () => undefined }),
  }),
}));

const { deleteStoryEverywhere } = await import("../../../src/stories/storyDeletion.js");
const { deleteInactiveStories, SEAT_OPENS_RECORDED_SINCE, STORY_RETENTION_MS } = await import(
  "../../../src/stories/storyRetention.js"
);
const { storyDbService } = await import("../../../src/stories/StoryDbService.js");
const { adminStoryService } = await import("../../../src/stories/AdminStoryService.js");
const { connectionManager } = await import("../../../src/game/ConnectionManager.js");
const { storyOrigin } = await import("../../../src/stories/storyOrigins.js");

let root: string;

function writeFile(relative: string, content = "{}"): string {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "story-deletion-"));
  fs.mkdirSync(path.join(root, "server"));
  // Development storage paths are ../data/<kind> from the working directory
  jest.spyOn(process, "cwd").mockReturnValue(path.join(root, "server"));
  for (const method of ["log", "warn", "error"] as const) {
    jest.spyOn(console, method).mockImplementation(() => undefined);
  }
  queries.length = 0;
  seats.clear();
  storyTimes.clear();
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("deleteStoryEverywhere", () => {
  it("removes the story's rows, file and images, and leaves its World and other stories alone", async () => {
    const storyFile = writeFile("data/stories/old-story/story.json");
    const beatImage = writeFile("data/stories/old-story/images/beat-1.jpeg", "jpeg");
    const otherStory = writeFile("data/stories/other-story/story.json");
    const worldFile = writeFile("data/templates/world-1/template.json");
    const worldImage = writeFile("data/templates/world-1/images/cover.jpeg", "jpeg");

    const result = await deleteStoryEverywhere("old-story");

    expect(result).toEqual({ deleted: true, filesDeleted: true });
    expect(fs.existsSync(storyFile)).toBe(false);
    expect(fs.existsSync(beatImage)).toBe(false);
    expect(fs.existsSync(path.join(root, "data/stories/old-story"))).toBe(false);
    for (const kept of [otherStory, worldFile, worldImage]) expect(fs.existsSync(kept)).toBe(true);

    const writes = queries.filter(({ text }) => /^(DELETE|UPDATE|INSERT)/.test(text));
    expect(writes).toEqual([
      { text: "DELETE FROM story_players WHERE story_id = $1", params: ["old-story"] },
      { text: "DELETE FROM stories WHERE id = $1", params: ["old-story"] },
    ]);
    expect(queries.some(({ text }) => /templates/i.test(text))).toBe(false);
  });

  it("stops a deleted story's join code from answering out of this process's memory", async () => {
    seats.set("CODE-OLD", { story_id: "old-story", player_slot: "player1" });
    seats.set("CODE-OTHER", { story_id: "other-story", player_slot: "player1" });
    // Both codes were looked up once, so this process remembers them
    expect(await connectionManager.getPlayerByCode("CODE-OLD")).toEqual({ storyId: "old-story", playerSlot: "player1" });
    expect(await connectionManager.getPlayerByCode("CODE-OTHER")).toBeDefined();

    await deleteStoryEverywhere("old-story");

    expect(await connectionManager.getPlayerByCode("CODE-OLD")).toBeUndefined();
    expect(await connectionManager.getPlayerByCode("CODE-OTHER")).toEqual({
      storyId: "other-story",
      playerSlot: "player1",
    });
  });

  it("forgets the story's remembered origin", async () => {
    await storyOrigin("old-story");
    await storyOrigin("old-story");
    const lookups = () => queries.filter(({ text }) => text.startsWith("SELECT creator_id")).length;
    expect(lookups()).toBe(1);

    await deleteStoryEverywhere("old-story");
    await storyOrigin("old-story");

    expect(lookups()).toBe(2);
  });

  it("deletes no file when the database refuses, and reports the refusal", async () => {
    const storyFile = writeFile("data/stories/old-story/story.json");
    mockQuery.mockImplementationOnce(async () => {
      throw new Error("database unavailable");
    });

    await expect(deleteStoryEverywhere("old-story")).rejects.toThrow("database unavailable");
    expect(fs.existsSync(storyFile)).toBe(true);
  });

  it("reports files it could not remove after the rows are gone", async () => {
    jest.spyOn(fs.promises, "rm").mockRejectedValueOnce(Object.assign(new Error("busy"), { code: "EBUSY" }));
    writeFile("data/stories/old-story/story.json");

    await expect(deleteStoryEverywhere("old-story")).resolves.toEqual({ deleted: true, filesDeleted: false });
    expect(queries.map(({ text }) => text)).toContain("DELETE FROM stories WHERE id = $1");
  });
});

describe("the retention job's delete", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const NOW = SEAT_OPENS_RECORDED_SINCE + 400 * DAY_MS;
  const LONG_AGO = NOW - 300 * DAY_MS;

  it("deletes a story still inactive at delete time, rows, folder and remembered code", async () => {
    const storyFile = writeFile("data/stories/old-story/images/beat-1.jpeg", "jpeg");
    storyTimes.set("old-story", LONG_AGO);
    seats.set("CODE-OLD", { story_id: "old-story", player_slot: "player1" });
    await connectionManager.getPlayerByCode("CODE-OLD");

    const counts = await deleteInactiveStories(NOW, {
      dryRun: false,
      listCandidates: async () => [{ id: "old-story", updatedAt: LONG_AGO, latestSeatAt: null }],
    });

    expect(counts).toEqual({ inactive: 1, deleted: 1, keptActive: 0, failed: 0, filesLeft: 0 });
    expect(fs.existsSync(storyFile)).toBe(false);
    expect(storyTimes.has("old-story")).toBe(false);
    expect(queries.map(({ text }) => text)).toContain("DELETE FROM story_players WHERE story_id = $1");
    expect(await connectionManager.getPlayerByCode("CODE-OLD")).toBeUndefined();
  });

  it("keeps a story whose seat was opened after the candidates were read", async () => {
    const storyFile = writeFile("data/stories/old-story/story.json");
    storyTimes.set("old-story", LONG_AGO);
    jest.spyOn(Date, "now").mockReturnValue(NOW);

    const counts = await deleteInactiveStories(NOW, {
      dryRun: false,
      listCandidates: async () => {
        const stale = [{ id: "old-story", updatedAt: LONG_AGO, latestSeatAt: null }];
        // Opened while the run goes on, after the list was read
        await storyDbService.recordStoryOpened("old-story");
        return stale;
      },
    });

    expect(counts).toEqual({ inactive: 1, deleted: 0, keptActive: 1, failed: 0, filesLeft: 0 });
    expect(fs.existsSync(storyFile)).toBe(true);
    expect(storyTimes.has("old-story")).toBe(true);
    expect(queries.some(({ text }) => text.startsWith("DELETE FROM story_players"))).toBe(false);
    // The check is the delete itself, as of the run's cutoff
    const conditional = queries.find(({ text }) => text.startsWith("DELETE FROM stories s"));
    expect(conditional?.params).toEqual(["old-story", NOW - STORY_RETENTION_MS]);
  });
});

describe("AdminStoryService.deleteStory", () => {
  it("deletes on request the same way: rows, folder and remembered codes", async () => {
    const storyFile = writeFile("data/stories/asked-story/story.json");
    seats.set("CODE-ASKED", { story_id: "asked-story", player_slot: "player1" });
    await connectionManager.getPlayerByCode("CODE-ASKED");

    await adminStoryService.deleteStory("asked-story");

    expect(fs.existsSync(storyFile)).toBe(false);
    expect(queries.map(({ text }) => text)).toContain("DELETE FROM stories WHERE id = $1");
    expect(await connectionManager.getPlayerByCode("CODE-ASKED")).toBeUndefined();
  });
});
