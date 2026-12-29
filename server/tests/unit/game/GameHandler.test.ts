import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { EventEmitter } from "events";

/*
 * When a turn fails for good (after its one resend), the players in the game
 * are told: "Unable to continue the story. Please try again." The handler
 * that says so had lost its listener on the queue's operationError event
 * (2025-05, when the storyInitialized listener was removed beside it), so no
 * failure reached anyone. A player's own failed choice or character selection
 * reaches that player as its friendly line, and so does the rejection its
 * caller sends on.
 */

const events = new EventEmitter();
const addOperation = jest.fn<(operation: unknown) => Promise<string>>();
const isTurnOnItsWay = jest.fn<(gameId: string) => boolean>(() => false);
const getStory = jest.fn<(id: string) => Promise<unknown>>();
const getPlayerBySocket = jest.fn<(socketId: string) => unknown>();
const getPlayerByCode = jest.fn<(code: string) => Promise<unknown>>();
const addPlayer = jest.fn();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockModule = (jest as any).unstable_mockModule;
await mockModule("../../../src/game/services/GameQueueProcessor.js", () => ({
  __esModule: true,
  gameQueueProcessor: { events, addOperation, isTurnOnItsWay },
}));
await mockModule("../../../src/stories/StoryRepository.js", () => ({
  __esModule: true,
  StoryRepository: { getInstance: () => ({ getStory }) },
}));
await mockModule("../../../src/game/ConnectionManager.js", () => ({
  __esModule: true,
  connectionManager: {
    getActivePlayersInGame: jest.fn(() => [{ playerSlot: "player1" }, { playerSlot: "player2" }]),
    getActiveSockets: jest.fn((_gameId: string, slot: string) => new Set([`socket-${slot}`])),
    getPlayerBySocket,
    getPlayerByCode,
    addPlayer,
  },
}));

const { GameHandler } = await import("../../../src/game/GameHandler.js");

type FakeSocket = { id: string; on: jest.Mock; emit: jest.Mock; join: jest.Mock };
const socketOf = (id: string): FakeSocket => ({ id, on: jest.fn(), emit: jest.fn(), join: jest.fn() });

const turnFailed = {
  queueId: "game-1",
  operationId: "op-1",
  gameId: "game-1",
  operationType: "moveStoryForward" as const,
  error: "Failed to generate a usable thread plan",
};

let handler: InstanceType<typeof GameHandler>;
let sockets: FakeSocket[];

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  handler = new GameHandler();
  sockets = [socketOf("socket-player1"), socketOf("socket-player2")];
  // The handler keeps its own map of sockets by id
  for (const socket of sockets) handler.registerSocket(socket as never);
});

afterEach(() => {
  handler.dispose();
  jest.restoreAllMocks();
});

describe("GameHandler: a turn that fails for good", () => {
  it("tells every player in the game that the story could not continue", () => {
    events.emit("operationError", turnFailed);

    for (const socket of sockets) {
      expect(socket.emit).toHaveBeenCalledWith("error", {
        error: "Unable to continue the story. Please try again.",
        operationType: "moveStoryForward",
      });
    }
  });

  it("never sends the error's own text, which can name model-written ids", () => {
    events.emit("operationError", turnFailed);

    const sent = sockets.flatMap((socket) => socket.emit.mock.calls.map((call) => JSON.stringify(call)));
    expect(sent.join("\n")).not.toContain("thread plan");
  });

  it("tells no player about a failed pregeneration, which runs in the background: the turn is written when it is played", () => {
    events.emit("operationError", { ...turnFailed, operationType: "pregenerateStoryState" });
    events.emit("operationError", { ...turnFailed, operationType: "bulkPregenerateStoryStates" });

    for (const socket of sockets) expect(socket.emit).not.toHaveBeenCalled();
  });

  it("stops listening once disposed", () => {
    handler.dispose();
    events.emit("operationError", turnFailed);

    for (const socket of sockets) expect(socket.emit).not.toHaveBeenCalled();
  });
});

/** A story where player1 may choose, or pick a character. */
const ownStory = {
  getPlayer: () => ({ beatHistory: [{ choice: -1 }] }),
  getCurrentBeatType: () => "thread",
  getState: () => ({
    characterSelectionOptions: { player1: { possibleCharacterIdentities: [{}], possibleCharacterBackgrounds: [{}] } },
    characterSelectionCompleted: false,
  }),
};
/** Lets the handler queue the operation and wait on it. */
const queued = () => new Promise((resolve) => setImmediate(resolve));
/** A player's own operation, its friendly failure line, and how the player sends it. */
const ownCases: [string, string, (socket: FakeSocket) => Promise<void>][] = [
  ["recordChoice", "Unable to process your choice. Please try again.", (socket) => handler.makeChoice(socket as never, 0)],
  ["recordCharacterSelection", "Unable to save your character choice. Please try again.", (socket) => handler.selectCharacter(socket as never, 0, 0)],
];
const queuesOwnOperation = () => {
  getPlayerBySocket.mockReturnValue({ storyId: "game-1", playerSlot: "player1" });
  getStory.mockResolvedValue(ownStory);
  addOperation.mockResolvedValue("op-own");
};

describe("GameHandler: a player's own choice or character selection that fails in the queue", () => {
  /** A write error's text, which names the server's data path. */
  const RAW = "ENOSPC: no space left on device, open 'D:\\srv\\data\\stories\\game-1.json'";

  beforeEach(queuesOwnOperation);

  it.each(ownCases)("answers a failed %s with its friendly line only, never the error's own text", async (operationType, friendly, send) => {
    const [chooser] = sockets;
    const pending = send(chooser);
    await queued();
    events.emit("operationError", { ...turnFailed, operationId: "op-own", operationType, error: RAW });

    // The rejection's message is what websocket.ts sends back as the response's errorMessage
    await expect(pending).rejects.toThrow(friendly);
    const sent = chooser.emit.mock.calls.map((call) => JSON.stringify(call)).join("\n");
    expect(sent).toContain(friendly);
    expect(sent).not.toContain("ENOSPC");
  });
});

/*
 * A choice or character selection the queue has recorded ends its caller's
 * wait. Before, nothing ended it: each one waited for the connection's life,
 * and the player's disconnect failed every one they had ever sent, logging a
 * failed choice for each.
 */
describe("GameHandler: a player's own choice or character selection the queue records", () => {
  const recorded = { queueId: "game-1", operationId: "op-own" };
  /** Where the request stands now: recorded, failed, or still waiting on the queue. */
  const standing = (pending: Promise<void>) =>
    Promise.race([
      pending.then(
        () => "recorded",
        (error: Error) => `failed: ${error.message}`
      ),
      queued().then(() => "waiting"),
    ]);
  const errorsLogged = () =>
    (console.error as jest.MockedFunction<typeof console.error>).mock.calls.map((call) => call.map(String).join(" ")).join("\n");

  beforeEach(queuesOwnOperation);

  it.each(ownCases)("ends the wait of a %s once the queue has recorded it, and not before", async (_operationType, _friendly, send) => {
    const pending = send(sockets[0]!);
    await queued();
    expect(await standing(pending)).toBe("waiting");

    events.emit("operationCompleted", { ...recorded, operationId: "op-another" });
    expect(await standing(pending)).toBe("waiting");

    events.emit("operationCompleted", recorded);
    expect(await standing(pending)).toBe("recorded");
  });

  it.each(ownCases)("leaves nothing of a recorded %s for the player's disconnect to fail or log", async (_operationType, _friendly, send) => {
    const pending = send(sockets[0]!);
    await queued();
    events.emit("operationCompleted", recorded);
    expect(await standing(pending)).toBe("recorded");

    handler.unregisterSocket("socket-player1");

    expect(errorsLogged()).not.toContain("Socket disconnected");
  });

  it.each(ownCases)("still fails a %s that the player's disconnect interrupts", async (_operationType, _friendly, send) => {
    const pending = send(sockets[0]!);
    await queued();

    handler.unregisterSocket("socket-player1");

    expect(await standing(pending)).toBe("failed: Socket disconnected");
    expect(errorsLogged()).toContain("Socket disconnected");
  });

  it("stops listening for recorded operations once disposed", () => {
    expect(events.listenerCount("operationCompleted")).toBe(1);
    handler.dispose();
    expect(events.listenerCount("operationCompleted")).toBe(0);
  });
});

/*
 * A choice or character pick the handler refuses before queuing it: the
 * player is told why in their own terms, and the refusal's technical detail
 * stays in the logs. A refusal's rejection carries the same line, which
 * websocket.ts sends back as the response's errorMessage.
 */
const lines = await import("../../../src/game/playerErrors.js");
const { playerMessageOf } = lines;

describe("GameHandler: a player's own choice or character selection refused before the queue", () => {
  /** What the player is told by the error event; a refusal's rejection must carry the same line. */
  async function toldFor(send: (socket: FakeSocket) => Promise<void>): Promise<string> {
    const [chooser] = sockets;
    chooser!.emit.mockClear();
    let rejection: unknown;
    await send(chooser!).catch((error: unknown) => {
      rejection = error;
    });
    const [[event, payload]] = chooser!.emit.mock.calls as [string, { error: string }][];
    expect(event).toBe("error");
    expect(rejection).toBeInstanceOf(Error);
    if (rejection instanceof lines.PlayerFacingError) {
      expect(playerMessageOf(rejection, "fallback")).toBe(payload.error);
    }
    return payload.error;
  }
  const choose = (socket: FakeSocket) => handler.makeChoice(socket as never, 0);
  const pick = (identityIndex = 0, backgroundIndex = 0) => (socket: FakeSocket) =>
    handler.selectCharacter(socket as never, identityIndex, backgroundIndex);
  const storyWith = (overrides: Record<string, unknown>) => ({ ...ownStory, ...overrides });

  beforeEach(queuesOwnOperation);

  it("asks a player whose connection the game no longer knows to reload", async () => {
    getPlayerBySocket.mockReturnValue(undefined);
    expect(await toldFor(choose)).toBe(lines.RELOAD_TO_REJOIN_LINE);
    expect(await toldFor(pick())).toBe(lines.RELOAD_TO_REJOIN_LINE);
  });

  it("asks a player to reload when their story can't be found", async () => {
    getStory.mockResolvedValue(null);
    expect(await toldFor(choose)).toBe(lines.STORY_MISSING_LINE);
  });

  it("tells a player whose choice for the turn is already in", async () => {
    getStory.mockResolvedValue(storyWith({ getPlayer: () => ({ beatHistory: [{ choice: 1 }] }) }));
    expect(await toldFor(choose)).toBe(lines.ALREADY_CHOSEN_LINE);
  });

  it("tells a player that an ended story has no choices left", async () => {
    getStory.mockResolvedValue(storyWith({ getCurrentBeatType: () => "ending" }));
    expect(await toldFor(choose)).toBe(lines.STORY_ENDED_LINE);
  });

  it("tells a player when characters can no longer be picked", async () => {
    getStory.mockResolvedValue(
      storyWith({ getState: () => ({ ...ownStory.getState(), characterSelectionCompleted: true }) })
    );
    expect(await toldFor(pick())).toBe(lines.CHARACTERS_CLOSED_LINE);
  });

  it("asks a player to pick again when their pick names no offered option", async () => {
    expect(await toldFor(pick(5, 0))).toBe(lines.CHARACTER_OPTION_GONE_LINE);
    expect(await toldFor(pick(0, -1))).toBe(lines.CHARACTER_OPTION_GONE_LINE);
  });

  it("answers a server failure with the request's friendly line, never the error's own text", async () => {
    getStory.mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:5432"));
    expect(await toldFor(choose)).toBe(lines.CHOICE_FAILED_LINE);
    expect(await toldFor(pick())).toBe(lines.CHARACTER_FAILED_LINE);
  });
});

/*
 * A player whose turn failed presses "Try again" (retry_turn). The stored
 * story says whether a turn is missing: every player has chosen (or, before
 * the first turn, picked a character) and no newer turn is stored. Only then,
 * and only while no turn is already on its way in the game's queue, is the
 * turn queued again, from the stored story, as the queue's resend does.
 */
const TURN_FAILED = "Unable to continue the story. Please try again.";
const { createMockMultiplayerStory } = await import("../../helpers/testHelpers.js");
const { beatGeneration } = await import("../../helpers/textFixtures.js");
type Beat = import("core/types/index.js").Beat;
type StoryState = import("core/types/index.js").StoryState;

const beatChosen = (choice: number): Beat => ({ ...beatGeneration(), choice, resolution: null });

/** A two-player story as stored: its latest turn with each player's choice (-1: not chosen), or none yet. */
function storedStory({ completed = true, choices = [1, 0] as number[] | null } = {}) {
  const story = createMockMultiplayerStory(2);
  const players: StoryState["players"] = {};
  Object.entries(story.getState().players).forEach(([slot, player], seat) => {
    players[slot] = {
      ...player,
      identityChoice: 0,
      backgroundChoice: 0,
      beatHistory: choices ? [beatChosen(0), beatChosen(choices[seat] ?? -1)] : [],
    };
  });
  return story.applyChanges({ id: "game-1", characterSelectionCompleted: completed, players });
}

describe("GameHandler: a player tries a failed turn again", () => {
  beforeEach(() => {
    getPlayerBySocket.mockReturnValue({ storyId: "game-1", playerSlot: "player2" });
    addOperation.mockReset();
    addOperation.mockResolvedValue("op-retry");
    isTurnOnItsWay.mockReset();
    isTurnOnItsWay.mockReturnValue(false);
  });

  it("queues the turn again from the stored story when every choice is in and no turn is on its way", async () => {
    const story = storedStory();
    getStory.mockResolvedValue(story);

    await expect(handler.retryTurn(sockets[1] as never)).resolves.toBe(true);

    expect(isTurnOnItsWay).toHaveBeenCalledWith("game-1");
    expect(addOperation).toHaveBeenCalledTimes(1);
    expect(addOperation).toHaveBeenCalledWith({ gameId: "game-1", type: "moveStoryForward", input: { story } });
  });

  it("queues the first turn again when the characters are picked and that turn failed", async () => {
    const story = storedStory({ choices: null });
    getStory.mockResolvedValue(story);

    await expect(handler.retryTurn(sockets[1] as never)).resolves.toBe(true);
    expect(addOperation).toHaveBeenCalledWith({ gameId: "game-1", type: "moveStoryForward", input: { story } });
  });

  it("queues nothing while the turn is on its way (another player tried first), and sends the player the story as stored", async () => {
    const story = storedStory();
    getStory.mockResolvedValue(story);
    isTurnOnItsWay.mockReturnValue(true);

    await expect(handler.retryTurn(sockets[1] as never)).resolves.toBe(false);

    expect(addOperation).not.toHaveBeenCalled();
    expect(sockets[1]!.emit).toHaveBeenCalledWith("state_update_notification", {
      type: "state_update_notification",
      state: story.filterStateForPlayer("player2"),
      trigger: "story_update",
    });
  });

  it("queues nothing while a player still has to choose (a newer turn is stored, or a choice failed), or before the characters are picked", async () => {
    for (const story of [storedStory({ choices: [1, -1] }), storedStory({ completed: false, choices: null })]) {
      getStory.mockResolvedValue(story);
      await expect(handler.retryTurn(sockets[1] as never)).resolves.toBe(false);
    }

    expect(addOperation).not.toHaveBeenCalled();
    expect(sockets[1]!.emit).toHaveBeenCalledTimes(2);
  });

  it("answers a retry it cannot place with the friendly line only", async () => {
    getPlayerBySocket.mockReturnValue(undefined);
    await expect(handler.retryTurn(sockets[1] as never)).rejects.toThrow(TURN_FAILED);

    getPlayerBySocket.mockReturnValue({ storyId: "game-1", playerSlot: "player2" });
    getStory.mockResolvedValue(null);
    await expect(handler.retryTurn(sockets[1] as never)).rejects.toThrow(TURN_FAILED);
    expect(addOperation).not.toHaveBeenCalled();
  });
});

describe("GameHandler: a player who arrives at a story stuck on its turn", () => {
  beforeEach(() => {
    isTurnOnItsWay.mockReset();
    isTurnOnItsWay.mockReturnValue(false);
  });

  it("is told the story could not continue, as the players were when it failed (after a reload, or a server restart mid-turn)", async () => {
    getStory.mockResolvedValue(storedStory());

    await handler.tellIfTurnStuck(sockets[0] as never, "game-1");

    expect(sockets[0]!.emit).toHaveBeenCalledWith("error", { error: TURN_FAILED, operationType: "moveStoryForward" });
    expect(sockets[1]!.emit).not.toHaveBeenCalled();
  });

  it("is told nothing while the turn is on its way, while a player still has to choose, or before the characters are picked", async () => {
    getStory.mockResolvedValue(storedStory());
    isTurnOnItsWay.mockReturnValue(true);
    await handler.tellIfTurnStuck(sockets[0] as never, "game-1");

    isTurnOnItsWay.mockReturnValue(false);
    for (const story of [storedStory({ choices: [-1, 0] }), storedStory({ completed: false, choices: null }), null]) {
      getStory.mockResolvedValue(story);
      await handler.tellIfTurnStuck(sockets[0] as never, "game-1");
    }

    expect(sockets[0]!.emit).not.toHaveBeenCalled();
  });
});

/*
 * socket.io reconnects by itself after a network drop or a server restart,
 * and the client then sends rejoin_session with the player's code, which no
 * handler answered: a player who stayed on the page was never added back to
 * their game, so they got no more states, kept the spinner of a turn a
 * restart had lost, and every choice or "Try again" failed ("Player not
 * found") until they reloaded.
 */
describe("GameHandler: a player whose connection comes back while they stay on the page", () => {
  const rejoining = () => socketOf("socket-player2-new");

  beforeEach(() => {
    getPlayerByCode.mockReset();
    getPlayerByCode.mockResolvedValue({ storyId: "game-1", playerSlot: "player2" });
    addPlayer.mockReset();
    isTurnOnItsWay.mockReset();
    isTurnOnItsWay.mockReturnValue(false);
  });

  it("adds the new connection to the player's game and room, and sends them the story as stored", async () => {
    const story = storedStory({ choices: [1, -1] });
    getStory.mockResolvedValue(story);
    const socket = rejoining();

    await expect(handler.rejoinGame(socket as never, "CODE-2")).resolves.toBe("game-1");

    expect(addPlayer).toHaveBeenCalledWith("game-1", "player2", "CODE-2", socket);
    expect(socket.join).toHaveBeenCalledWith("game-1");
    expect(socket.emit).toHaveBeenCalledWith("state_update_notification", {
      type: "state_update_notification",
      state: story.filterStateForPlayer("player2"),
      trigger: "story_update",
    });
    expect(socket.emit).toHaveBeenCalledTimes(1);
  });

  it("tells them, after the story, when it is stuck on a turn the restart lost", async () => {
    getStory.mockResolvedValue(storedStory());
    const socket = rejoining();

    await handler.rejoinGame(socket as never, "CODE-2");

    expect(socket.emit.mock.calls.map((call) => call[0])).toEqual(["state_update_notification", "error"]);
    expect(socket.emit).toHaveBeenLastCalledWith("error", { error: TURN_FAILED, operationType: "moveStoryForward" });
  });

  it("leaves a connection alone that has no code (not on a story's page) or a code that names no story", async () => {
    const socket = rejoining();
    await expect(handler.rejoinGame(socket as never, undefined)).resolves.toBeNull();
    await expect(handler.rejoinGame(socket as never, null)).resolves.toBeNull();

    getPlayerByCode.mockResolvedValue(undefined);
    await expect(handler.rejoinGame(socket as never, "WRONG")).resolves.toBeNull();

    getPlayerByCode.mockResolvedValue({ storyId: "game-1", playerSlot: "player2" });
    getStory.mockResolvedValue(null);
    await expect(handler.rejoinGame(socket as never, "CODE-2")).resolves.toBeNull();

    expect(addPlayer).not.toHaveBeenCalled();
    expect(socket.join).not.toHaveBeenCalled();
    expect(socket.emit).not.toHaveBeenCalled();
  });
});
