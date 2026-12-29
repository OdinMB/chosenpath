import type { Socket } from "socket.io";
import type { Story } from "core/models/Story.js";
import type { PlayerSlot } from "core/types/index.js";
import { StoryRepository } from "../stories/StoryRepository.js";
import { connectionManager } from "server/game/ConnectionManager.js";
import { gameQueueProcessor } from "./services/GameQueueProcessor.js";
import type { OperationCompletedEvent, OperationErrorEvent } from "./queue.js";
import type {
  SelectCharacterResponse,
  MakeChoiceResponse,
  StateUpdateNotification,
} from "core/types/websocket.js";
import { Logger } from "shared/logger.js";
import {
  ALREADY_CHOSEN_LINE,
  CHARACTER_FAILED_LINE,
  CHARACTER_OPTION_GONE_LINE,
  CHARACTERS_CLOSED_LINE,
  CHOICE_FAILED_LINE,
  PlayerFacingError,
  playerMessageOf,
  RELOAD_TO_REJOIN_LINE,
  STORY_ENDED_LINE,
  STORY_MISSING_LINE,
} from "./playerErrors.js";

/** What the players are told when a turn fails for good; the client shows it with a "Try again" (TurnFailedNotice). */
export const TURN_FAILED_LINE = "Unable to continue the story. Please try again.";

/**
 * The stored story is missing its next turn: every player has chosen (before
 * the first turn: every character is picked) and no newer turn is stored, so
 * nothing is left for a player to do. At the ending no one chooses, so it
 * never waits.
 */
function waitsForItsTurn(story: Story): boolean {
  return story.getState().characterSelectionCompleted && story.areAllChoicesSubmitted();
}

export class GameHandler {
  protected storyRepository: StoryRepository;
  private sockets: Map<string, Socket> = new Map();
  /** A player's choices and character selections in the queue, by operation id, until the queue records or fails them. */
  private pendingOperations: Map<
    string,
    { resolve: () => void; reject: (error: Error) => void; socketId: string }
  > = new Map();
  private pendingInitializations = new Map<
    string,
    { resolve: () => void; codes: Record<PlayerSlot, string>; socketId: string }
  >();
  private operationErrorHandler: (event: OperationErrorEvent) => void;
  private operationCompletedHandler: (event: OperationCompletedEvent) => void;

  constructor() {
    this.storyRepository = StoryRepository.getInstance();
    console.log("[GameHandler] Creating game handler instance");

    // Create bound handlers for events
    this.operationErrorHandler = this.handleOperationError.bind(this);
    this.operationCompletedHandler = this.handleOperationCompleted.bind(this);

    // A failed operation reaches its players (a turn only after its one resend, GameQueueProcessor).
    // This listener was lost in 2025-05 beside the removed storyInitialized one, so no failure reached anyone.
    gameQueueProcessor.events.on("operationError", this.operationErrorHandler);
    gameQueueProcessor.events.on("operationCompleted", this.operationCompletedHandler);
  }

  public registerSocket(socket: Socket): void {
    this.sockets.set(socket.id, socket);
    console.log(
      `[GameHandler] Registered socket: ${socket.id}, total sockets: ${this.sockets.size}`
    );

    // Set up disconnect handler to remove the socket
    socket.on("disconnect", () => {
      this.unregisterSocket(socket.id);
    });
  }

  public unregisterSocket(socketId: string): void {
    this.sockets.delete(socketId);
    console.log(
      `[GameHandler] Unregistered socket: ${socketId}, remaining sockets: ${this.sockets.size}`
    );

    // Clean up any pending operations for this socket
    for (const [key, operation] of this.pendingOperations.entries()) {
      if (operation.socketId === socketId) {
        operation.reject(new Error("Socket disconnected"));
        this.pendingOperations.delete(key);
      }
    }

    // Clean up any pending initializations for this socket
    for (const [key, initialization] of this.pendingInitializations.entries()) {
      if (initialization.socketId === socketId) {
        this.pendingInitializations.delete(key);
      }
    }
  }

  private getSocketIdsForGame(gameId: string): string[] {
    // Use ConnectionManager to find sockets in this game
    const playerSlots = connectionManager
      .getActivePlayersInGame(gameId)
      .map((p) => p.playerSlot);

    const socketIds: string[] = [];

    // For each player in the game, get their active sockets
    for (const playerSlot of playerSlots) {
      const activeSockets = connectionManager.getActiveSockets(
        gameId,
        playerSlot
      );
      socketIds.push(...Array.from(activeSockets));
    }

    return socketIds;
  }

  private handleOperationError(event: OperationErrorEvent): void {
    console.error(`[GameHandler] Operation error: ${event.error}`);
    if (event.stack) {
      console.error(`[GameHandler] Stack trace: ${event.stack}`);
    }

    // A pregeneration runs in the background: when it fails, the turn is written once it is played, so no player is told
    if (
      event.operationType === "pregenerateStoryState" ||
      event.operationType === "bulkPregenerateStoryStates"
    ) {
      return;
    }

    // Create a user-friendly error message without technical details
    let userFriendlyMessage: string;

    switch (event.operationType) {
      case "initializeStory":
        userFriendlyMessage =
          "Unable to create your story. Please try again with a different prompt.";
        break;
      case "recordChoice":
        userFriendlyMessage = CHOICE_FAILED_LINE;
        break;
      case "recordCharacterSelection":
        userFriendlyMessage = CHARACTER_FAILED_LINE;
        break;
      case "moveStoryForward":
        userFriendlyMessage = TURN_FAILED_LINE;
        break;
      // Image outcomes (attachImageToStory, recordImageFailure) never fail
      // the queue: their handler logs errors instead of rethrowing them.
      default:
        userFriendlyMessage = "Something went wrong on our side. Please try again.";
    }

    // Find the socket associated with this operation or game
    if (this.pendingOperations.has(event.operationId)) {
      const { reject, socketId } = this.pendingOperations.get(
        event.operationId
      )!;
      const socket = this.sockets.get(socketId);

      // Send the error message to the client if socket still exists
      if (socket) {
        Logger.Websocket.error(
          `[GameHandler] Emitting error to socket: ${socketId}`
        );
        socket.emit("error", {
          error: userFriendlyMessage,
          operationType: event.operationType,
        });
      }

      // Reject the pending operation with the friendly line: makeChoice and selectCharacter
      // send its message on to the client (and websocket.ts as the response's errorMessage),
      // and the error's own text can name the server's paths or model-written ids (logged above)
      reject(new PlayerFacingError(userFriendlyMessage));
      this.pendingOperations.delete(event.operationId);
    } else if (event.gameId) {
      // If we don't have the operation but we do have the gameId, try to notify all sockets in the game
      const socketIds = this.getSocketIdsForGame(event.gameId);
      for (const socketId of socketIds) {
        const socket = this.sockets.get(socketId);
        if (socket) {
          Logger.Websocket.error(
            `[GameHandler] Emitting error to socket: ${socketId}`
          );
          socket.emit("error", {
            error: userFriendlyMessage,
            operationType: event.operationType,
          });
        }
      }

      // Also check pending initializations
      if (this.pendingInitializations.has(event.gameId)) {
        this.pendingInitializations.delete(event.gameId);
      }
    }
  }

  /**
   * A player's choice or character selection the queue has recorded: its
   * wait ends, so pendingOperations holds only what is still in the queue and
   * a disconnect fails only that. Before, nothing ended it: every one waited
   * for the connection's life and its disconnect failed them all, each logged
   * as a failed choice.
   */
  private handleOperationCompleted(event: OperationCompletedEvent): void {
    const operation = this.pendingOperations.get(event.operationId);
    if (!operation) return;
    this.pendingOperations.delete(event.operationId);
    operation.resolve();
  }

  /** Waits until the queue records the player's operation; rejects when it fails or the player disconnects. */
  private waitForOperation(operationId: string, socketId: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.pendingOperations.set(operationId, { resolve, reject, socketId });
    });
  }

  async makeChoice(socket: Socket, optionIndex: number) {
    console.log(
      `\n====== [GameHandler] Processing choice: ${optionIndex} ======`
    );

    try {
      const playerInfo = connectionManager.getPlayerBySocket(socket.id);
      if (!playerInfo) {
        throw new PlayerFacingError(RELOAD_TO_REJOIN_LINE, "Player not found");
      }

      // Get current story
      const story = await this.storyRepository.getStory(playerInfo.storyId);
      if (!story) {
        throw new PlayerFacingError(STORY_MISSING_LINE, "Story not found");
      }

      // Validate player state and choice
      this.validateChoice(socket.id, story, playerInfo.playerSlot);

      // Queue the validated choice
      const operationId = await gameQueueProcessor.addOperation({
        gameId: playerInfo.storyId,
        type: "recordChoice",
        input: {
          playerSlot: playerInfo.playerSlot,
          optionIndex,
          story,
        },
      });

      // Send a response to the client about the queued operation
      const requestResponse = {
        type: "make_choice_response",
        status: "success",
        requestId: operationId,
        timestamp: Date.now(),
        data: {
          optionIndex,
        },
      } as MakeChoiceResponse;
      socket.emit("response", requestResponse);
      Logger.Websocket.log(
        "[GameHandler] Emitted request response to client:",
        requestResponse
      );

      await this.waitForOperation(operationId, socket.id);
    } catch (error) {
      Logger.Websocket.error("[GameHandler] Error processing choice:", error);
      socket.emit("error", {
        error: playerMessageOf(error, CHOICE_FAILED_LINE),
      });
      throw error; // Re-throw to allow caller to handle
    }
  }

  async selectCharacter(
    socket: Socket,
    identityIndex: number,
    backgroundIndex: number
  ) {
    console.log(
      `\n====== [GameHandler] Processing character selection: identity=${identityIndex}, background=${backgroundIndex} ======`
    );

    try {
      const playerInfo = connectionManager.getPlayerBySocket(socket.id);
      if (!playerInfo) {
        throw new PlayerFacingError(RELOAD_TO_REJOIN_LINE, "Player not found");
      }

      // Get current story
      const story = await this.storyRepository.getStory(playerInfo.storyId);
      if (!story) {
        throw new PlayerFacingError(STORY_MISSING_LINE, "Story not found");
      }

      // Validate character selection
      this.validateCharacterSelection(
        socket.id,
        story,
        playerInfo.playerSlot,
        identityIndex,
        backgroundIndex
      );

      // Queue the character selection
      const operationId = await gameQueueProcessor.addOperation({
        gameId: playerInfo.storyId,
        type: "recordCharacterSelection",
        input: {
          playerSlot: playerInfo.playerSlot,
          identityIndex,
          backgroundIndex,
          story,
        },
      });

      // Send a response to the client about the queued operation
      const requestResponse = {
        type: "select_character_response",
        status: "success",
        requestId: operationId,
        timestamp: Date.now(),
        data: {
          identityIndex,
          backgroundIndex,
        },
      } as SelectCharacterResponse;
      socket.emit("response", requestResponse);
      Logger.Websocket.log(
        "[GameHandler] Emitted select_character_response to client:",
        requestResponse
      );

      await this.waitForOperation(operationId, socket.id);
    } catch (error) {
      Logger.Websocket.error(
        "[GameHandler] Error processing character selection:",
        error
      );
      socket.emit("error", {
        error: playerMessageOf(error, CHARACTER_FAILED_LINE),
      });
      throw error; // Re-throw to allow caller to handle
    }
  }

  /**
   * A player's "Try again" after a turn failed (retry_turn): queues the turn
   * once more from the stored story, as the queue's own resend does, when the
   * story waits for it and no turn is on its way. Otherwise (another player
   * tried first, the turn arrived meanwhile, or the player's own choice was
   * never stored) it queues nothing and sends the player the story as stored,
   * so the screen shows where it stands. True when it queued the turn.
   */
  async retryTurn(socket: Socket): Promise<boolean> {
    const playerInfo = connectionManager.getPlayerBySocket(socket.id);
    const story = playerInfo
      ? await this.storyRepository.getStory(playerInfo.storyId)
      : null;
    if (!playerInfo || !story) {
      Logger.Websocket.error(
        `[GameHandler] Cannot retry the turn for socket ${socket.id}: ${
          playerInfo ? "story not found" : "player not found"
        }`
      );
      throw new Error(TURN_FAILED_LINE);
    }

    const gameId = playerInfo.storyId;
    if (waitsForItsTurn(story) && !gameQueueProcessor.isTurnOnItsWay(gameId)) {
      console.log(`[GameHandler] ${playerInfo.playerSlot} tries the turn again for game: ${gameId}`);
      await gameQueueProcessor.addOperation({
        gameId,
        type: "moveStoryForward",
        input: { story },
      });
      return true;
    }

    socket.emit("state_update_notification", {
      type: "state_update_notification",
      state: story.filterStateForPlayer(playerInfo.playerSlot),
      trigger: "story_update",
    } as StateUpdateNotification);
    return false;
  }

  /**
   * A player who arrives (a reload, a second device) at a story whose turn is
   * missing with nothing on its way is told so, as the players were when it
   * failed: the turn failed for good, or the server restarted while writing
   * it. Their "Try again" then queues it (retryTurn).
   */
  async tellIfTurnStuck(socket: Socket, gameId: string): Promise<void> {
    try {
      const story = await this.storyRepository.getStory(gameId);
      if (story && waitsForItsTurn(story) && !gameQueueProcessor.isTurnOnItsWay(gameId)) {
        socket.emit("error", {
          error: TURN_FAILED_LINE,
          operationType: "moveStoryForward",
        });
      }
    } catch (error) {
      // The player has joined already; a story that can't be read here is only logged
      Logger.Websocket.error(`[GameHandler] Could not check the turn of game ${gameId}:`, error);
    }
  }

  /**
   * A player whose connection came back while they stayed on the story's page
   * (socket.io reconnects by itself after a network drop or a server restart,
   * and the client then sends rejoin_session with the player's code): the new
   * connection joins the game as verify_code's does, gets the story as stored
   * (a turn may have arrived meanwhile) and is told when that story is stuck
   * on its turn (tellIfTurnStuck: a restart loses the queue). Before, nothing
   * answered rejoin_session, so the player got no more states, and every
   * choice or "Try again" failed until they reloaded. Returns the game
   * rejoined, or null: no code (not on a story's page), or a code that names
   * no stored story.
   */
  async rejoinGame(socket: Socket, code: string | null | undefined): Promise<string | null> {
    if (!code) return null;
    const playerInfo = await connectionManager.getPlayerByCode(code);
    const story = playerInfo ? await this.storyRepository.getStory(playerInfo.storyId) : null;
    if (!playerInfo || !story) {
      Logger.Websocket.log(`[GameHandler] Socket ${socket.id} rejoins no game: its code names no stored story`);
      return null;
    }

    const { storyId, playerSlot } = playerInfo;
    connectionManager.addPlayer(storyId, playerSlot, code, socket);
    await socket.join(storyId);
    socket.emit("state_update_notification", {
      type: "state_update_notification",
      state: story.filterStateForPlayer(playerSlot),
      trigger: "story_update",
    } as StateUpdateNotification);
    await this.tellIfTurnStuck(socket, storyId);
    return storyId;
  }

  private validateCharacterSelection(
    socketId: string,
    story: Story,
    playerSlot: PlayerSlot,
    identityIndex: number,
    backgroundIndex: number
  ): void {
    // Ensure player's socket is still valid
    const playerInfo = connectionManager.getPlayerBySocket(socketId);
    if (!playerInfo) {
      throw new PlayerFacingError(RELOAD_TO_REJOIN_LINE, "Player not found");
    }

    const activeSockets = connectionManager.getActiveSockets(
      playerInfo.storyId,
      playerSlot
    );
    if (!activeSockets.has(socketId)) {
      throw new PlayerFacingError(RELOAD_TO_REJOIN_LINE, "Socket connection needs refresh");
    }

    // Check if character selection is available
    if (!story.getState().characterSelectionOptions) {
      throw new PlayerFacingError(CHARACTERS_CLOSED_LINE, "Character selection not available");
    }

    // Check if player has already selected a character
    if (story.getState().characterSelectionCompleted) {
      throw new PlayerFacingError(CHARACTERS_CLOSED_LINE, "Character selection already completed");
    }

    // Validate indices
    const options = story.getState().characterSelectionOptions[playerSlot];
    if (!options) {
      throw new PlayerFacingError(CHARACTERS_CLOSED_LINE, "No character options found for player");
    }

    if (
      identityIndex < 0 ||
      identityIndex >= options.possibleCharacterIdentities.length
    ) {
      throw new PlayerFacingError(CHARACTER_OPTION_GONE_LINE, "Invalid identity index");
    }

    if (
      backgroundIndex < 0 ||
      backgroundIndex >= options.possibleCharacterBackgrounds.length
    ) {
      throw new PlayerFacingError(CHARACTER_OPTION_GONE_LINE, "Invalid background index");
    }
  }

  private validateChoice(
    socketId: string,
    story: Story,
    playerSlot: PlayerSlot
  ): void {
    const playerInfo = connectionManager.getPlayerBySocket(socketId);
    if (!playerInfo) {
      throw new PlayerFacingError(RELOAD_TO_REJOIN_LINE, "Player not found");
    }

    // Ensure player's socket is still valid
    const activeSockets = connectionManager.getActiveSockets(
      playerInfo.storyId,
      playerSlot
    );
    if (!activeSockets.has(socketId)) {
      throw new PlayerFacingError(RELOAD_TO_REJOIN_LINE, "Socket connection needs refresh");
    }

    const player = story.getPlayer(playerSlot);
    if (!player?.beatHistory?.length) {
      throw new Error("No beat history found for player");
    }

    const currentBeat = player.beatHistory[player.beatHistory.length - 1];
    if (!currentBeat) {
      throw new Error("No current beat found");
    }

    if (story.getCurrentBeatType() === "ending") {
      throw new PlayerFacingError(STORY_ENDED_LINE, "Ending beats don't allow choices");
    }

    if (currentBeat.choice !== -1) {
      throw new PlayerFacingError(ALREADY_CHOSEN_LINE, "Choice already made for this turn");
    }
  }

  public dispose(): void {
    console.log("[GameHandler] Disposing GameHandler instance");

    gameQueueProcessor.events.off("operationError", this.operationErrorHandler);
    gameQueueProcessor.events.off("operationCompleted", this.operationCompletedHandler);

    // Clear all maps
    this.sockets.clear();
    this.pendingOperations.clear();
    this.pendingInitializations.clear();
  }
}
