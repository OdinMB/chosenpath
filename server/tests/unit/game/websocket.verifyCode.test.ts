import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { EventEmitter } from "events";

/*
 * What the client receives when its code check (verify_code) finds no story
 * it can open. "Invalid code" is the line the client reads as a code that
 * names no story (client/src/game/storyLoadFailure.ts), so the server sends
 * it only then; a story it couldn't open is answered with another line, and
 * no error's own text reaches the client.
 */

const verifyCode = jest.fn<(code: string) => Promise<unknown>>();

type Listener = (data?: unknown) => unknown;
let connectionListener: Listener | undefined;

class FakeIoServer {
  readonly sockets = { adapter: { sids: new Map<string, Set<string>>() } };
  on(event: string, listener: Listener): void {
    if (event === "connection") connectionListener = listener;
  }
  to(): { emit: () => void } {
    return { emit: () => undefined };
  }
  close(callback?: () => void): void {
    callback?.();
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockModule = (jest as any).unstable_mockModule;
await mockModule("socket.io", () => ({ __esModule: true, Server: FakeIoServer }));
await mockModule("../../../src/game/services/GameQueueProcessor.js", () => ({
  __esModule: true,
  gameQueueProcessor: { events: new EventEmitter(), addOperation: jest.fn(), isTurnOnItsWay: () => false },
}));
await mockModule("../../../src/stories/StoryRepository.js", () => ({
  __esModule: true,
  StoryRepository: { getInstance: () => ({ getStory: jest.fn() }) },
}));
await mockModule("../../../src/game/ConnectionManager.js", () => ({
  __esModule: true,
  CODE_NAMES_NO_STORY: "No story has this code",
  connectionManager: {
    setIo: () => undefined,
    cleanupInactiveSessions: () => undefined,
    removeSocket: () => undefined,
    verifyCode,
    getActivePlayersInGame: () => [],
  },
}));
await mockModule("../../../src/stories/storyOrigins.js", () => ({
  __esModule: true,
  storyOrigin: async () => "anonymous",
}));

const { GameHandler } = await import("../../../src/game/GameHandler.js");
const { GameWebSocketServer } = await import("../../../src/game/websocket.js");

class PlayerConnection {
  readonly emit = jest.fn();
  readonly handshake: { address: string; headers: Record<string, string> };
  private readonly listeners = new Map<string, Listener[]>();

  constructor(
    readonly id: string,
    address: string
  ) {
    this.handshake = { address, headers: {} };
  }

  on(event: string, listener: Listener): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }

  onAny(): void {}

  join(): void {}

  send(event: string, data?: unknown): void {
    for (const listener of this.listeners.get(event) ?? []) void listener(data);
  }
}

async function settled(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
}

let server: InstanceType<typeof GameWebSocketServer>;
let player: PlayerConnection;
let addresses = 0;

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  verifyCode.mockReset();
  server = new GameWebSocketServer({} as never, new GameHandler());
  addresses += 1;
  player = new PlayerConnection("socket-1", `198.51.100.${addresses}`);
  connectionListener?.(player);
});

afterEach(() => {
  server.close();
  jest.restoreAllMocks();
});

/** The errorMessage of the code check's answer. */
async function answerTo(code: string): Promise<string | undefined> {
  player.send("verify_code", { sessionId: "s", code, requestId: "req-1" });
  await settled();
  const answer = player.emit.mock.calls.find(
    ([event, payload]) => event === "response" && (payload as { type: string }).type === "verify_code_response"
  );
  return (answer?.[1] as { errorMessage?: string } | undefined)?.errorMessage;
}

describe("What the client receives when its code check opens no story", () => {
  it("is told \"Invalid code\" when the code names no story", async () => {
    verifyCode.mockResolvedValue({ state: null, error: "No story has this code" });

    expect(await answerTo("ABC123")).toBe("Invalid code");
  });

  it("is told the story is unavailable, not that the code is wrong, when its story couldn't be opened", async () => {
    verifyCode.mockResolvedValue({ state: null, error: "Story state not found" });

    const message = await answerTo("ABC123");
    expect(message).toBeDefined();
    expect(message).not.toBe("Invalid code");
  });

  it("never receives an error's own text when the check throws", async () => {
    verifyCode.mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:5432"));

    const message = await answerTo("ABC123");
    expect(message).toBeDefined();
    expect(message).not.toContain("ECONNREFUSED");
    expect(message).not.toBe("Invalid code");
  });
});
