import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { PlayerSlot } from "core/types/index.js";
import { fakePool, type FakePool } from "../../helpers/fakePool.js";

/*
 * The story writes that span several statements are all or nothing: BEGIN,
 * every statement and COMMIT (or ROLLBACK) run on one checked-out connection,
 * which goes back to the pool afterwards. Sent through the pool instead, each
 * statement may take another connection and autocommit, so a ROLLBACK there
 * undoes nothing (a story row survives without its player rows).
 */

let db: FakePool;
jest.unstable_mockModule("../../../src/shared/db.js", () => ({
  getDb: () => db.pool,
}));

const { storyDbService } = await import("../../../src/stories/StoryDbService.js");

const STORY = "story-1";
const P1 = "player1" as PlayerSlot;
const P2 = "player2" as PlayerSlot;

beforeEach(() => {
  db = fakePool();
});

/** The connection every statement ran on, and the statements' leading words. */
function statements(): Array<[string, string]> {
  return db.log.map(({ on, sql }) => [on, sql.trim().split(/\s+/).slice(0, 3).join(" ")]);
}

interface Case {
  name: string;
  run: () => Promise<unknown>;
  /** The leading words of each statement in order, BEGIN and COMMIT included */
  committed: string[];
  /** A statement after the first write, made to fail */
  failOn: string;
  /** What has run once the failing statement is reached, ROLLBACK included */
  rolledBack: string[];
}

const cases: Case[] = [
  {
    name: "updatePlayerStatus",
    run: () => storyDbService.updatePlayerStatus(STORY, P1, "archived"),
    committed: ["BEGIN", "UPDATE story_players SET", "UPDATE stories SET", "COMMIT"],
    failOn: "UPDATE stories",
    rolledBack: ["BEGIN", "UPDATE story_players SET", "UPDATE stories SET", "ROLLBACK"],
  },
  {
    name: "updatePlayerPendingStatus",
    run: () => storyDbService.updatePlayerPendingStatus(STORY, P1, false),
    committed: ["BEGIN", "UPDATE story_players SET", "UPDATE stories SET", "COMMIT"],
    failOn: "UPDATE stories",
    rolledBack: ["BEGIN", "UPDATE story_players SET", "UPDATE stories SET", "ROLLBACK"],
  },
  {
    name: "setAllPlayersPending",
    run: () => storyDbService.setAllPlayersPending(STORY, [P1, P2]),
    committed: [
      "BEGIN",
      "UPDATE story_players SET",
      "UPDATE story_players SET",
      "UPDATE stories SET",
      "COMMIT",
    ],
    failOn: "UPDATE stories",
    rolledBack: [
      "BEGIN",
      "UPDATE story_players SET",
      "UPDATE story_players SET",
      "UPDATE stories SET",
      "ROLLBACK",
    ],
  },
  {
    name: "deleteStoryWithPlayers",
    run: () => storyDbService.deleteStoryWithPlayers(STORY),
    committed: ["BEGIN", "DELETE FROM story_players", "DELETE FROM stories", "COMMIT"],
    failOn: "DELETE FROM stories",
    rolledBack: ["BEGIN", "DELETE FROM story_players", "DELETE FROM stories", "ROLLBACK"],
  },
  {
    name: "createStoryWithPlayers",
    run: () =>
      storyDbService.createStoryWithPlayers(
        {
          id: STORY,
          title: "A title",
          templateId: null,
          maxTurns: 10,
          generateImages: false,
          pregenerateBeats: true,
          creatorId: undefined,
          difficultyTitle: "Balanced",
          difficultyModifier: 0,
        },
        { player1: "AAAAAA", player2: "BBBBBB" }
      ),
    committed: [
      "BEGIN",
      "INSERT INTO stories",
      "INSERT INTO story_players",
      "INSERT INTO story_players",
      "COMMIT",
    ],
    failOn: "INSERT INTO story_players",
    rolledBack: ["BEGIN", "INSERT INTO stories", "INSERT INTO story_players", "ROLLBACK"],
  },
];

describe.each(cases)("StoryDbService.$name", ({ run, committed, failOn, rolledBack }) => {
  it("runs BEGIN, every statement and COMMIT on one connection, then releases it", async () => {
    await run();

    expect(statements()).toEqual(committed.map((sql) => ["client1", sql]));
    expect(db.pool.query).not.toHaveBeenCalled();
    expect(db.clients).toHaveLength(1);
    expect(db.clients[0].release).toHaveBeenCalledTimes(1);
  });

  it("rolls back on the connection that ran BEGIN and the earlier writes, and rethrows", async () => {
    const failure = new Error("write failed");
    db.failOn(failOn, failure);

    await expect(run()).rejects.toBe(failure);

    expect(statements()).toEqual(rolledBack.map((sql) => ["client1", sql]));
    expect(db.pool.query).not.toHaveBeenCalled();
    expect(db.clients[0].release).toHaveBeenCalledTimes(1);
  });
});

describe("StoryDbService.createStoryWithPlayers", () => {
  it("writes the story row and one active, pending player row per code with the same values as before", async () => {
    await storyDbService.createStoryWithPlayers(
      {
        id: STORY,
        title: "A title",
        templateId: "template-1",
        maxTurns: 12,
        generateImages: true,
        pregenerateBeats: false,
        creatorId: "user-1",
        difficultyTitle: "Hard",
        difficultyModifier: -10,
      },
      { player1: "AAAAAA", player2: "BBBBBB" }
    );

    const [, storyInsert, firstPlayer, secondPlayer] = db.log;
    const storyParams = storyInsert.params as unknown[];
    expect(storyParams[0]).toBe(STORY);
    expect(storyParams[1]).toBe("A title");
    expect(storyParams[2]).toBe("template-1");
    expect(storyParams[3]).toBe(storyParams[4]); // created_at = updated_at
    expect(storyParams.slice(5)).toEqual([12, true, false, "user-1", 0, "Hard", -10]);
    expect(firstPlayer.params).toEqual([STORY, "player1", "AAAAAA", null, null, true, "active"]);
    expect(secondPlayer.params).toEqual([STORY, "player2", "BBBBBB", null, null, true, "active"]);
  });
});
