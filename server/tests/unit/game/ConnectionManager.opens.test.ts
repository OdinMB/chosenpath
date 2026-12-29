import { beforeEach, describe, expect, it, jest } from "@jest/globals";

/*
 * Opening or rejoining a seat (both go through addPlayer) is recorded as the
 * story's activity, so an opened story never counts as inactive for the
 * retention job. A failed record is logged and the player joins all the same.
 */

const recordStoryOpened = jest.fn<(storyId: string) => Promise<void>>();
const assignUserToPlayerSlot = jest.fn(async () => undefined);

jest.unstable_mockModule("../../../src/stories/StoryDbService.js", () => ({
  storyDbService: { recordStoryOpened, assignUserToPlayerSlot, getStoryPlayerByCode: jest.fn() },
}));
jest.unstable_mockModule("../../../src/stories/StoryRepository.js", () => ({
  storyRepository: { getStory: jest.fn() },
}));

const { ConnectionManager } = await import("../../../src/game/ConnectionManager.js");

const socket = (id: string) => ({ id }) as never;

beforeEach(() => {
  jest.restoreAllMocks();
  recordStoryOpened.mockReset();
  recordStoryOpened.mockResolvedValue(undefined);
  assignUserToPlayerSlot.mockReset();
  assignUserToPlayerSlot.mockResolvedValue(undefined);
  for (const method of ["log", "warn", "error"] as const) {
    jest.spyOn(console, method).mockImplementation(() => undefined);
  }
});

describe("ConnectionManager.addPlayer", () => {
  it("records that the story was opened, with or without an account", () => {
    const manager = new ConnectionManager();
    manager.createGameSession("story-1");

    manager.addPlayer("story-1", "player1", "CODE-1", socket("socket-a"));
    manager.addPlayer("story-1", "player1", "CODE-1", socket("socket-b"), "user-1");

    expect(recordStoryOpened.mock.calls).toEqual([["story-1"], ["story-1"]]);
  });

  it("lets the player join when the record fails", async () => {
    recordStoryOpened.mockRejectedValueOnce(new Error("database unavailable"));
    const manager = new ConnectionManager();
    manager.createGameSession("story-1");

    manager.addPlayer("story-1", "player1", "CODE-1", socket("socket-a"));
    await new Promise((resolve) => setImmediate(resolve));

    expect(manager.isPlayerActive("story-1", "player1")).toBe(true);
    expect(console.error).toHaveBeenCalled();
  });
});

describe("ConnectionManager.forgetStory", () => {
  it("forgets the story's codes, sockets and session, and keeps the others", () => {
    const manager = new ConnectionManager();
    manager.createGameSession("story-1");
    manager.createGameSession("story-2");
    manager.addPlayer("story-1", "player1", "CODE-1", socket("socket-a"));
    manager.addPlayer("story-2", "player1", "CODE-2", socket("socket-b"));

    manager.forgetStory("story-1");

    expect(manager.getPlayerBySocket("socket-a")).toBeUndefined();
    expect(manager.isPlayerActive("story-1", "player1")).toBe(false);
    expect(manager.getPlayerBySocket("socket-b")).toEqual({ storyId: "story-2", playerSlot: "player1" });
    expect(manager.isPlayerActive("story-2", "player1")).toBe(true);
  });
});
