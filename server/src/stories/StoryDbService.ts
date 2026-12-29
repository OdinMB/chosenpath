import { getDb } from "../shared/db.js";
import { Logger } from "../shared/logger.js";
import { withTransaction } from "../shared/withTransaction.js";
import { PlayerSlot } from "core/types/index.js";
import type { RetentionCandidate } from "./storyRetention.js";

// Interface for player info retrieved from DB
export interface StoryPlayerDbInfo {
  storyId: string;
  playerSlot: PlayerSlot;
  // Add other fields if needed by callers, e.g., userId, is_pending
}

// Interface for the data returned by getStoryOverviewList
export interface StoryDbOverviewItem {
  id: string;
  title: string | null;
  created_at: number; // As epoch milliseconds
  updated_at: number; // As epoch milliseconds
  current_beat: number; // Renamed from current_turn
  max_turns: number;
  template_id: string | null;
  player_count: number;
  difficulty_title: string;
  difficulty_modifier: number;
  active_count: number;
  archived_count: number;
  deleted_count: number;
}

// The stories row of a story that is just starting
export interface NewStoryEntry {
  id: string;
  title: string | null;
  templateId: string | null;
  maxTurns: number;
  generateImages: boolean;
  pregenerateBeats: boolean;
  creatorId: string | undefined;
  difficultyTitle: string | null;
  difficultyModifier: number | null;
}

class StoryDbService {
  /**
   * Writes a new story's row and one player row per code in one transaction:
   * either the story and all its seats exist afterwards, or none of them do.
   */
  async createStoryWithPlayers(
    story: NewStoryEntry,
    playerCodes: Record<string, string>
  ): Promise<void> {
    const now = Date.now();
    const storyInsertQuery = `
      INSERT INTO stories (id, title, template_id, created_at, updated_at, max_turns, generate_images, pregenerate_beats, creator_id, current_beat, difficulty_title, difficulty_modifier)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
    `;
    const playerInsertQuery = `
      INSERT INTO story_players (story_id, player_slot, code, user_id, last_played_at, is_pending, status)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `;
    try {
      await withTransaction(getDb(), async (client) => {
        await client.query(storyInsertQuery, [
          story.id,
          story.title,
          story.templateId,
          now, // created_at
          now, // updated_at
          story.maxTurns,
          story.generateImages,
          story.pregenerateBeats,
          story.creatorId,
          0, // current_beat
          story.difficultyTitle,
          story.difficultyModifier,
        ]);
        Logger.Transaction.log(`Created story entry in DB: ${story.id}`);
        for (const [slot, code] of Object.entries(playerCodes)) {
          await client.query(playerInsertQuery, [
            story.id,
            slot as PlayerSlot,
            code,
            null, // userId
            null, // lastPlayedAt
            true, // is_pending
            "active", // status
          ]);
        }
      });
      Logger.Transaction.log(
        `Created story and player entries in DB for story ${story.id}`
      );
    } catch (error) {
      Logger.Transaction.error(
        `Error creating story and player entries in DB for ${story.id}:`,
        error
      );
      throw error;
    }
  }

  async createStoryPlayerEntry(
    storyId: string,
    playerSlot: PlayerSlot,
    code: string,
    // userId?: string, // userId is initially null, can be updated later if a user claims a slot
    initialIsPending: boolean = true
  ): Promise<void> {
    const db = getDb();
    // lastPlayedAt is initially null and will be set upon first action
    const query = `
      INSERT INTO story_players (story_id, player_slot, code, user_id, last_played_at, is_pending, status)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `;
    try {
      await db.query(query, [
        storyId,
        playerSlot,
        code,
        null, // userId
        null, // lastPlayedAt
        initialIsPending,
        "active", // status
      ]);
      Logger.Transaction.log(
        `Created story player entry in DB for story ${storyId}, slot ${playerSlot}`
      );
    } catch (error) {
      Logger.Transaction.error(
        `Error creating story player entry in DB for ${storyId}, slot ${playerSlot}:`,
        error
      );
      throw error;
    }
  }

  async updateStoryTitle(storyId: string, title: string): Promise<void> {
    const db = getDb();
    const now = Date.now();
    const query =
      "UPDATE stories SET title = $1, updated_at = $2 WHERE id = $3";
    try {
      await db.query(query, [title, now, storyId]);
      Logger.Transaction.log(`Updated story title in DB for: ${storyId}`);
    } catch (error) {
      Logger.Transaction.error(
        `Error updating story title in DB for ${storyId}:`,
        error
      );
      throw error;
    }
  }

  async updateStoryBeatAndTimestamp(
    // Renamed from updateStoryTurnAndTimestamp
    storyId: string,
    currentBeat: number // Renamed from currentTurn
  ): Promise<void> {
    const db = getDb();
    const now = Date.now();
    // This function is for when the story file itself is updated, reflecting a new turn.
    // GameQueueProcessor will call a separate function to update player statuses and story.updated_at for player actions.
    const query =
      "UPDATE stories SET current_beat = $1, updated_at = $2 WHERE id = $3"; // Renamed current_turn to current_beat
    try {
      await db.query(query, [currentBeat, now, storyId]);
      Logger.Transaction.log(
        `Updated story beat to ${currentBeat} and timestamp in DB for: ${storyId}` // Updated log message
      );
    } catch (error) {
      Logger.Transaction.error(
        `Error updating story beat and timestamp in DB for ${storyId}:`, // Updated log message
        error
      );
      throw error;
    }
  }

  async updatePlayerStatus(
    storyId: string,
    playerSlot: PlayerSlot,
    status: "active" | "archived" | "deleted"
  ): Promise<void> {
    const now = Date.now();
    const playerQuery =
      "UPDATE story_players SET status = $1, last_played_at = $2 WHERE story_id = $3 AND player_slot = $4";
    const storyQuery = "UPDATE stories SET updated_at = $1 WHERE id = $2";
    try {
      await withTransaction(getDb(), async (client) => {
        Logger.Transaction.log(
          `BEGIN: Update player ${playerSlot} status to ${status} for story ${storyId}`
        );
        await client.query(playerQuery, [status, now, storyId, playerSlot]);
        await client.query(storyQuery, [now, storyId]); // Update story's updated_at to reflect this activity
      });
      Logger.Transaction.log(
        `COMMIT: Update player ${playerSlot} status to ${status} for story ${storyId}`
      );
      Logger.Transaction.log(
        `Updated player ${playerSlot} status to ${status} for story ${storyId} in DB.`
      );
    } catch (error) {
      Logger.Transaction.error(
        `ROLLBACK: Update player ${playerSlot} status to ${status} for story ${storyId}`,
        error
      );
      Logger.Transaction.error(
        `Error updating player ${playerSlot} status to ${status} for story ${storyId} in DB:`,
        error
      );
      throw error;
    }
  }

  async updatePlayerPendingStatus(
    storyId: string,
    playerSlot: PlayerSlot,
    isPending: boolean
  ): Promise<void> {
    const now = Date.now();
    const playerQuery =
      "UPDATE story_players SET is_pending = $1, last_played_at = $2 WHERE story_id = $3 AND player_slot = $4";
    const storyQuery = "UPDATE stories SET updated_at = $1 WHERE id = $2";
    try {
      await withTransaction(getDb(), async (client) => {
        Logger.Transaction.log(
          `BEGIN: Update player ${playerSlot} pending status for story ${storyId}`
        );
        await client.query(playerQuery, [isPending, now, storyId, playerSlot]);
        await client.query(storyQuery, [now, storyId]); // Update story's updated_at to reflect this activity
      });
      Logger.Transaction.log(
        `COMMIT: Update player ${playerSlot} pending status for story ${storyId}`
      );
      Logger.Transaction.log(
        `Updated player ${playerSlot} pending status to isPending=${isPending} for story ${storyId} in DB.`
      );
    } catch (error) {
      Logger.Transaction.error(
        `ROLLBACK: Update player ${playerSlot} pending status for story ${storyId}`,
        error
      );
      Logger.Transaction.error(
        `Error updating player ${playerSlot} pending status for story ${storyId} in DB:`,
        error
      );
      throw error;
    }
  }

  async setAllPlayersPending(
    storyId: string,
    playerSlots: PlayerSlot[]
  ): Promise<void> {
    const now = Date.now();
    const playerQuery =
      "UPDATE story_players SET is_pending = TRUE, last_played_at = $1 WHERE story_id = $2 AND player_slot = $3";
    const storyQuery = "UPDATE stories SET updated_at = $1 WHERE id = $2";
    try {
      await withTransaction(getDb(), async (client) => {
        Logger.Transaction.log(
          `BEGIN: Set all players pending for story ${storyId}`
        );
        for (const slot of playerSlots) {
          await client.query(playerQuery, [now, storyId, slot]);
        }
        await client.query(storyQuery, [now, storyId]); // Update story's updated_at
      });
      Logger.Transaction.log(
        `COMMIT: Set all players pending for story ${storyId}`
      );
      Logger.Transaction.log(
        `Set all players in story ${storyId} to is_pending=TRUE and updated story updated_at.`
      );
    } catch (error) {
      Logger.Transaction.error(
        `ROLLBACK: Set all players pending for story ${storyId}`,
        error
      );
      Logger.Transaction.error(
        `Error setting all players pending for story ${storyId}:`,
        error
      );
      throw error;
    }
  }

  async getStoryPlayerByCode(
    code: string
  ): Promise<StoryPlayerDbInfo | undefined> {
    const db = getDb();
    const query =
      "SELECT story_id, player_slot FROM story_players WHERE code = $1";
    try {
      const result = await db.query(query, [code]);
      if (result.rows.length > 0) {
        const { story_id, player_slot } = result.rows[0];
        return { storyId: story_id, playerSlot: player_slot as PlayerSlot };
      }
      return undefined;
    } catch (error) {
      Logger.Transaction.error(
        `Error fetching story player by code ${code}:`,
        error
      );
      throw error;
    }
  }

  /**
   * The account that created the story: its id, null when it was started
   * without one (or its account was deleted), undefined when there is no such
   * story. Uncached: one primary-key lookup; storyOrigins.ts remembers it.
   */
  async getStoryCreatorId(storyId: string): Promise<string | null | undefined> {
    const result = await getDb().query<{ creator_id: string | null }>(
      "SELECT creator_id FROM stories WHERE id = $1",
      [storyId]
    );
    const row = result.rows[0];
    return row ? row.creator_id : undefined;
  }

  async getStoryPlayerCodes(
    storyId: string
  ): Promise<Record<PlayerSlot, string> | undefined> {
    const db = getDb();
    const query =
      "SELECT player_slot, code FROM story_players WHERE story_id = $1";
    try {
      const result = await db.query(query, [storyId]);
      if (result.rows.length > 0) {
        const codes: Record<PlayerSlot, string> = {} as Record<
          PlayerSlot,
          string
        >;
        result.rows.forEach((row) => {
          codes[row.player_slot as PlayerSlot] = row.code;
        });
        Logger.Transaction.log(`Fetched player codes for story ${storyId}`);
        return codes;
      }
      Logger.Transaction.log(`No player codes found for story ${storyId}`);
      return undefined;
    } catch (error) {
      Logger.Transaction.error(
        `Error fetching player codes for story ${storyId}:`,
        error
      );
      throw error;
    }
  }

  async assignUserToPlayerSlot(
    storyId: string,
    playerSlot: PlayerSlot,
    userId: string
  ): Promise<void> {
    const db = getDb();
    
    // Check if this player slot is already assigned to a different user
    const checkQuery = "SELECT user_id FROM story_players WHERE story_id = $1 AND player_slot = $2";
    const updateQuery = "UPDATE story_players SET user_id = $1 WHERE story_id = $2 AND player_slot = $3";
    
    try {
      const checkResult = await db.query(checkQuery, [storyId, playerSlot]);
      
      if (checkResult.rows.length === 0) {
        throw new Error(`Player slot ${playerSlot} not found for story ${storyId}`);
      }
      
      const currentUserId = checkResult.rows[0].user_id;
      
      // If already assigned to a different user, reject the operation
      if (currentUserId && currentUserId !== userId) {
        throw new Error(`Story code is already linked to another account`);
      }
      
      // If already assigned to the same user, no need to update
      if (currentUserId === userId) {
        Logger.Transaction.log(
          `User ${userId} is already assigned to player slot ${playerSlot} for story ${storyId}.`
        );
        return;
      }
      
      // Assign the user to the player slot
      await db.query(updateQuery, [userId, storyId, playerSlot]);
      Logger.Transaction.log(
        `Assigned user ${userId} to player slot ${playerSlot} for story ${storyId} in DB.`
      );
    } catch (error) {
      Logger.Transaction.error(
        `Error assigning user ${userId} to player slot ${playerSlot} for story ${storyId} in DB:`,
        error
      );
      throw error;
    }
  }

  async getStoryOverviewList(): Promise<StoryDbOverviewItem[]> {
    const db = getDb();
    // player_count is returned as a string by COUNT, so cast to INTEGER
    const query = `
      SELECT
        s.id,
        s.title,
        s.created_at,
        s.updated_at,
        s.current_beat,
        s.max_turns,
        s.template_id,
        s.difficulty_title,
        s.difficulty_modifier,
        COUNT(sp.player_slot) as player_count,
        COUNT(CASE WHEN sp.status = 'active' THEN 1 END) as active_count,
        COUNT(CASE WHEN sp.status = 'archived' THEN 1 END) as archived_count,
        COUNT(CASE WHEN sp.status = 'deleted' THEN 1 END) as deleted_count
      FROM stories s
      LEFT JOIN story_players sp ON s.id = sp.story_id
      GROUP BY s.id, s.title, s.created_at, s.updated_at, s.current_beat, s.max_turns, s.template_id, s.difficulty_title, s.difficulty_modifier
      ORDER BY s.updated_at DESC;
    `;
    try {
      const result = await db.query(query);
      // Ensure timestamps are numbers (epoch ms) as defined in StoryDbOverviewItem
      return result.rows.map((row) => ({
        ...row,
        created_at: parseInt(row.created_at, 10),
        updated_at: parseInt(row.updated_at, 10),
      }));
    } catch (error) {
      Logger.Transaction.error("Error fetching story overview list:", error);
      throw error;
    }
  }

  async deleteStoryWithPlayers(storyId: string): Promise<void> {
    try {
      await withTransaction(getDb(), async (client) => {
        Logger.Transaction.log(
          `BEGIN: Delete story and players for story_id: ${storyId}`
        );

        // Delete from story_players first due to potential foreign key constraints
        // (though current schema might use ON DELETE CASCADE, explicit is safer)
        const deletePlayersResult = await client.query(
          "DELETE FROM story_players WHERE story_id = $1",
          [storyId]
        );
        Logger.Transaction.log(
          `Deleted ${deletePlayersResult.rowCount} player(s) for story_id: ${storyId}`
        );

        // Then delete from stories
        const deleteStoryResult = await client.query(
          "DELETE FROM stories WHERE id = $1",
          [storyId]
        );

        if (deleteStoryResult.rowCount === 0) {
          // The story didn't exist or was already deleted; the transaction
          // still commits, so any player rows left without it are removed
          Logger.Transaction.warn(
            `Story with id: ${storyId} not found in stories table for deletion, or already deleted.`
          );
        } else {
          Logger.Transaction.log(`Deleted story from stories table: ${storyId}`);
        }
      });
      Logger.Transaction.log(
        `COMMIT: Successfully deleted story and players for story_id: ${storyId}`
      );
    } catch (error) {
      Logger.Transaction.error(
        `ROLLBACK: Error deleting story ${storyId} and its players:`,
        error
      );
      throw error;
    }
  }

  /**
   * Deletes the story and its seats only if it is still inactive as of the
   * cutoff: its updated_at and every seat's last_played_at at or before it.
   * The check and the delete are one statement, so a seat opened while the
   * retention job runs keeps its story. Returns whether it was deleted.
   */
  async deleteStoryIfInactive(storyId: string, cutoff: number): Promise<boolean> {
    return withTransaction(getDb(), async (client) => {
      const deleted = await client.query(
        `DELETE FROM stories s
         WHERE s.id = $1 AND s.updated_at <= $2
           AND NOT EXISTS (
             SELECT 1 FROM story_players sp
             WHERE sp.story_id = s.id AND sp.last_played_at > $2
           )`,
        [storyId, cutoff]
      );
      if (deleted.rowCount === 0) return false;
      // ON DELETE CASCADE removes them already; explicit, as deleteStoryWithPlayers
      await client.query("DELETE FROM story_players WHERE story_id = $1", [storyId]);
      return true;
    });
  }

  /**
   * A seat of the story was opened or rejoined: moves updated_at, the
   * story's last activity (storyRetention.ts), and its place in the story lists.
   */
  async recordStoryOpened(storyId: string): Promise<void> {
    await getDb().query("UPDATE stories SET updated_at = $1 WHERE id = $2", [
      Date.now(),
      storyId,
    ]);
  }

  /**
   * Stories whose updated_at is at or before the cutoff, oldest first, with
   * the latest time any of their seats was played (storyRetention.ts).
   */
  async listRetentionCandidates(
    cutoff: number,
    limit: number
  ): Promise<RetentionCandidate[]> {
    const result = await getDb().query<{
      id: string;
      updated_at: string;
      latest_seat_at: string | null;
    }>(
      `SELECT s.id, s.updated_at, MAX(sp.last_played_at) AS latest_seat_at
       FROM stories s
       LEFT JOIN story_players sp ON sp.story_id = s.id
       WHERE s.updated_at <= $1
       GROUP BY s.id, s.updated_at
       ORDER BY s.updated_at ASC
       LIMIT $2`,
      [cutoff, limit]
    );
    return result.rows.map((row) => ({
      id: row.id,
      updatedAt: Number(row.updated_at),
      latestSeatAt: row.latest_seat_at === null ? null : Number(row.latest_seat_at),
    }));
  }

  async updateStoryGeneratedDetails(
    storyId: string,
    title: string | null,
    difficultyTitle: string | null,
    difficultyModifier: number | null
  ): Promise<void> {
    const db = getDb();
    const now = Date.now();
    const updates: string[] = [];
    const values: (string | number | null)[] = [];
    let placeholderIndex = 1;

    if (title !== null && title !== undefined) {
      updates.push(`title = $${placeholderIndex++}`);
      values.push(title);
    }
    if (difficultyTitle !== null && difficultyTitle !== undefined) {
      updates.push(`difficulty_title = $${placeholderIndex++}`);
      values.push(difficultyTitle);
    }
    if (difficultyModifier !== null && difficultyModifier !== undefined) {
      updates.push(`difficulty_modifier = $${placeholderIndex++}`);
      values.push(difficultyModifier);
    }

    if (updates.length === 0) {
      Logger.Transaction.log(
        `No details to update in DB for story: ${storyId}`
      );
      return; // Nothing to update
    }

    values.push(now); // for updated_at
    values.push(storyId); // for WHERE id =

    const query = `
      UPDATE stories
      SET ${updates.join(", ")}, updated_at = $${placeholderIndex++}
      WHERE id = $${placeholderIndex}
    `;

    try {
      await db.query(query, values);
      Logger.Transaction.log(
        `Updated generated details in DB for story: ${storyId}`
      );
    } catch (error) {
      Logger.Transaction.error(
        `Error updating generated details in DB for ${storyId}:`,
        error
      );
      throw error;
    }
  }

  async verifyUserCanUpdateStoryStatus(
    userId: string,
    storyId: string,
    playerSlot: PlayerSlot
  ): Promise<boolean> {
    const db = getDb();
    try {
      // Check if user is the story creator or owns the specific player slot
      const query = `
        SELECT 1 FROM stories s 
        WHERE s.id = $1 AND s.creator_id = $2
        UNION
        SELECT 1 FROM story_players sp
        WHERE sp.story_id = $1 AND sp.player_slot = $3 AND sp.user_id = $2
      `;
      const result = await db.query(query, [storyId, userId, playerSlot]);
      return result.rows.length > 0;
    } catch (error) {
      Logger.Transaction.error(
        `Error verifying user access for story ${storyId}, user ${userId}:`,
        error
      );
      return false;
    }
  }
}

export const storyDbService = new StoryDbService();
