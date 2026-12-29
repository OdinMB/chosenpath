import type { ExtendedStoryMetadata, StoryPlayerEntry } from "core/types/api";
import { seatCardsFor as seatCardsOnDevice } from "../../../src/users/stories/seatCards";
import type { DeviceCodes } from "../../../src/shared/utils/startedForOthers";

/*
 * Seat cards: one per seat, for the stories the signed-in user picked. A
 * story started together with others from its World carries its number in
 * that batch, oldest first, as My Stories shows it, whichever stories are
 * picked, and the batch's start when its World was started in more than one
 * batch; a story started on its own has no number. Seats are numbered within
 * each story.
 */

/** A device that holds none of the stories' codes, as another device would. */
const NOTHING_STORED: DeviceCodes = { stored: [], startedForOthers: [] };

function seatCardsFor(stories: ExtendedStoryMetadata[], selected: ReadonlySet<string>) {
  return seatCardsOnDevice(stories, selected, NOTHING_STORED);
}

jest.mock("../../../src/shared/utils/codeSetUtils", () => ({
  generateJoinLink: (code: string) => `https://join.example/game/${code}`,
}));

function seat(storyId: string, playerSlot: string, code?: string): StoryPlayerEntry {
  return {
    storyId,
    playerSlot,
    code,
    userId: null,
    lastPlayedAt: null,
    isPending: false,
    isCurrentUser: false,
    status: "active",
  };
}

function story(
  id: string,
  createdAt: number,
  players: StoryPlayerEntry[],
  templateId: string | undefined = "world-1"
): ExtendedStoryMetadata {
  return {
    id,
    templateId,
    title: `Story ${id}`,
    difficultyLevel: { modifier: 0, title: "Normal" },
    createdAt,
    updatedAt: createdAt,
    maxTurns: 10,
    generateImages: false,
    creatorId: "teacher-1",
    currentBeat: 0,
    players,
  };
}

// As the feed returns them: newest first
const STORIES = [
  story("c", 3000, [seat("c", "player1", "CCC111")]),
  story("a", 1000, [
    seat("a", "player2", "AAA222"),
    seat("a", "player1", "AAA111"),
    seat("a", "player3"),
  ]),
  story("b", 2000, [seat("b", "player1", "BBB111"), seat("b", "player2", "BBB222")]),
];

describe("seatCardsFor", () => {
  it("numbers the stories of a batch in the order they were started", () => {
    const cards = seatCardsFor(STORIES, new Set(["a", "b", "c"]));

    expect(cards.map((card) => [card.storyNumber, card.storyId, card.code])).toEqual([
      [1, "a", "AAA111"],
      [1, "a", "AAA222"],
      [2, "b", "BBB111"],
      [2, "b", "BBB222"],
      [3, "c", "CCC111"],
    ]);
  });

  it("numbers each story's seats among its cards, out of how many cards it has", () => {
    const cards = seatCardsFor(STORIES, new Set(["a", "b", "c"]));

    // Story a's third seat has no code, so it has two cards: seat 1 and 2 of 2
    expect(cards.map((card) => [card.storyId, card.seatNumber, card.seatCount])).toEqual([
      ["a", 1, 2],
      ["a", 2, 2],
      ["b", 1, 2],
      ["b", 2, 2],
      ["c", 1, 1],
    ]);
  });

  it("leaves out the stories not selected and keeps the others' numbers", () => {
    const cards = seatCardsFor(STORIES, new Set(["c", "b"]));

    expect(cards.map((card) => [card.storyNumber, card.storyId])).toEqual([
      [2, "b"],
      [2, "b"],
      [3, "c"],
    ]);
    expect(seatCardsFor(STORIES, new Set())).toEqual([]);
  });

  it("gives a story started on its own no number", () => {
    const alone = story("e", 1000, [seat("e", "player1", "EEE111")], "world-2");

    const [card] = seatCardsFor([...STORIES, alone], new Set(["e"]));

    expect(card.storyNumber).toBeNull();
  });

  it("prints each batch's start when the World was started in more than one batch", () => {
    // A second class, an hour after the first
    const HOUR = 60 * 60 * 1000;
    const second = [
      story("f", HOUR, [seat("f", "player1", "FFF111")]),
      story("g", HOUR + 1000, [seat("g", "player1", "GGG111")]),
    ];

    const cards = seatCardsFor([...STORIES, ...second], new Set(["a", "f"]));
    const firstStart = cards.find((card) => card.storyId === "a")?.batchStart;
    const secondStart = cards.find((card) => card.storyId === "f")?.batchStart;

    expect(cards.map((card) => [card.storyId, card.storyNumber])).toContainEqual(["f", 1]);
    expect(firstStart).toEqual(expect.any(String));
    expect(secondStart).toEqual(expect.any(String));
    expect(firstStart).not.toBe(secondStart);
  });

  it("leaves a story this device knows the account started for itself out of the batch", () => {
    // A try-out stored here, unmarked, with one seat, started just before the batch
    const tryOut = story("t", 500, [seat("t", "player1", "TTT111")]);
    const device = { stored: ["TTT111"], startedForOthers: [] };

    const cards = seatCardsOnDevice([...STORIES, tryOut], new Set(["t", "a"]), device);

    expect(cards.find((card) => card.storyId === "t")?.storyNumber).toBeNull();
    expect(cards.find((card) => card.storyId === "a")?.storyNumber).toBe(1);
  });

  it("makes one card per seat with a code, skipping seats without one", () => {
    const cards = seatCardsFor(STORIES, new Set(["a"]));

    expect(cards).toHaveLength(2);
    expect(cards.map((card) => card.code)).not.toContain(undefined);
  });

  it("carries the story's title and the join link of the seat's code", () => {
    const [card] = seatCardsFor(STORIES, new Set(["c"]));

    expect(card).toEqual({
      storyId: "c",
      storyTitle: "Story c",
      storyNumber: 3,
      batchStart: null,
      seatNumber: 1,
      seatCount: 1,
      code: "CCC111",
      joinLink: "https://join.example/game/CCC111",
    });
  });

  it("orders seats as player1, player2, …, player10", () => {
    const players = [10, 2, 1].map((n) => seat("d", `player${n}`, `D${n}`));

    const cards = seatCardsFor([story("d", 1, players)], new Set(["d"]));

    expect(cards.map((card) => card.code)).toEqual(["D1", "D2", "D10"]);
  });
});
