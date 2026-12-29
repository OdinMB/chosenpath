import { beforeEach, describe, expect, it, jest } from "@jest/globals";

/*
 * The code check (verifyCode) tells apart a code that names no story from a
 * story the server couldn't open, so a player is told to check their code
 * only when the code is what's wrong. A database that fails while looking
 * the code up is the server's failure, not an unknown code.
 */

const getStoryPlayerByCode = jest.fn<(code: string) => Promise<unknown>>();
const getStory = jest.fn<(id: string) => Promise<unknown>>();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockModule = (jest as any).unstable_mockModule;
await mockModule("../../../src/stories/StoryDbService.js", () => ({
  __esModule: true,
  storyDbService: { getStoryPlayerByCode },
}));
await mockModule("../../../src/stories/StoryRepository.js", () => ({
  __esModule: true,
  storyRepository: { getStory },
}));

const { ConnectionManager, CODE_NAMES_NO_STORY } = await import("../../../src/game/ConnectionManager.js");

let manager: InstanceType<typeof ConnectionManager>;

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  getStoryPlayerByCode.mockReset();
  getStory.mockReset();
  manager = new ConnectionManager();
});

describe("ConnectionManager.verifyCode", () => {
  it("says the code names no story when no player has it", async () => {
    getStoryPlayerByCode.mockResolvedValue(undefined);

    expect(await manager.verifyCode("ABC123")).toEqual({ state: null, error: CODE_NAMES_NO_STORY });
  });

  it("doesn't blame the code when looking it up fails", async () => {
    getStoryPlayerByCode.mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:5432"));

    const result = await manager.verifyCode("ABC123");
    expect(result.state).toBeNull();
    expect(result.error).toBeDefined();
    expect(result.error).not.toBe(CODE_NAMES_NO_STORY);
  });

  it("doesn't blame the code when its story can't be read", async () => {
    getStoryPlayerByCode.mockResolvedValue({ storyId: "story-1", playerSlot: "player1" });
    getStory.mockResolvedValue(null);

    const result = await manager.verifyCode("ABC123");
    expect(result.state).toBeNull();
    expect(result.error).not.toBe(CODE_NAMES_NO_STORY);
  });

  it("still answers other lookups by code with nothing when the database fails", async () => {
    getStoryPlayerByCode.mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:5432"));

    expect(await manager.getPlayerByCode("ABC123")).toBeUndefined();
  });
});
