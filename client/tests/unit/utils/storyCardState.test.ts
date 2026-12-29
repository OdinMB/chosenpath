import type { ExtendedStoryMetadata, StoryPlayerEntry } from "core/types/api";
import {
  isStoryFinished,
  seatStatusLabel,
  storyCardAction,
  storyProgressLabel,
  storyRemoval,
} from "../../../src/shared/utils/storyCardState";
import { startedForOthersBy } from "../../../src/shared/utils/startedForOthers";

/*
 * What a story card on My Stories shows for the story's state: its progress
 * ("Finished" once the ending is written), its main button, and each seat's
 * Pending/Waiting mark. A story is finished once its beats outnumber its
 * turns: the beat after the last turn is the ending.
 */

const ME = "user-me";
/** This device's marks of codes started for other players: none. */
const NO_MARKS: string[] = [];

function seat(
  playerSlot: string,
  overrides: Partial<StoryPlayerEntry> = {}
): StoryPlayerEntry {
  return {
    storyId: "s1",
    playerSlot,
    code: `${playerSlot.toUpperCase()}-CODE`,
    userId: null,
    lastPlayedAt: null,
    isPending: false,
    isCurrentUser: false,
    status: "active",
    ...overrides,
  };
}

function story(
  players: StoryPlayerEntry[],
  overrides: Partial<ExtendedStoryMetadata> = {}
): ExtendedStoryMetadata {
  return {
    id: "s1",
    title: "The Lighthouse",
    difficultyLevel: { modifier: 0, title: "Normal" },
    createdAt: 1,
    updatedAt: 2,
    maxTurns: 5,
    generateImages: false,
    creatorId: null,
    currentBeat: 2,
    players,
    ...overrides,
  };
}

describe("isStoryFinished", () => {
  it("is finished once the beats outnumber the turns", () => {
    expect(isStoryFinished({ currentBeat: 6, maxTurns: 5 })).toBe(true);
    expect(isStoryFinished({ currentBeat: 9, maxTurns: 5 })).toBe(true);
  });

  it("is not finished on the last turn or before", () => {
    expect(isStoryFinished({ currentBeat: 5, maxTurns: 5 })).toBe(false);
    expect(isStoryFinished({ currentBeat: 0, maxTurns: 5 })).toBe(false);
    expect(isStoryFinished({ currentBeat: undefined, maxTurns: 5 })).toBe(false);
  });
});

describe("storyProgressLabel", () => {
  it("reads Finished, never a count past the turns", () => {
    expect(storyProgressLabel({ currentBeat: 6, maxTurns: 5 })).toBe("Finished");
  });

  it("counts the turns while the story runs", () => {
    expect(storyProgressLabel({ currentBeat: 3, maxTurns: 5 })).toBe("3 / 5 turns");
    expect(storyProgressLabel({ currentBeat: 0, maxTurns: 5 })).toBe("0 / 5 turns");
  });

  it("names only the length when the beat is not known", () => {
    expect(storyProgressLabel({ currentBeat: undefined, maxTurns: 5 })).toBe("5 turns");
  });
});

describe("storyCardAction", () => {
  it("resumes the viewer's own seat", () => {
    const mine = story([
      seat("player1"),
      seat("player2", { userId: ME, isCurrentUser: true }),
    ]);

    expect(storyCardAction(mine, ME, NO_MARKS)).toEqual({ kind: "resume", code: "PLAYER2-CODE" });
  });

  it("offers the ending, not Resume, on a finished story", () => {
    const finished = story([seat("player1", { userId: ME, isCurrentUser: true })], {
      currentBeat: 6,
    });

    expect(storyCardAction(finished, ME, NO_MARKS)).toEqual({
      kind: "ending",
      code: "PLAYER1-CODE",
    });
  });

  it("resumes the only seat of a story this device holds the code of", () => {
    const solo = story([seat("player1")]);

    expect(storyCardAction(solo, undefined, NO_MARKS)).toEqual({
      kind: "resume",
      code: "PLAYER1-CODE",
    });
  });

  it("resumes the viewer's own story they haven't opened yet", () => {
    // Every seat starts without an account until it is opened
    const ownUnopened = story([seat("player1")], { creatorId: ME, currentBeat: 0 });

    expect(storyCardAction(ownUnopened, ME, NO_MARKS)).toEqual({
      kind: "resume",
      code: "PLAYER1-CODE",
    });
  });

  it("opens the seat cards of a story this device marked as started for others", () => {
    const forAClass = story([seat("player1"), seat("player2"), seat("player3")], {
      creatorId: ME,
    });

    expect(storyCardAction(forAClass, ME, ["PLAYER1-CODE", "PLAYER2-CODE", "PLAYER3-CODE"])).toEqual({
      kind: "seat-cards",
    });
  });

  it("never opens a seat of a marked single-seat story", () => {
    // Opening a seat while signed in links the seat to the account
    const forOnePlayer = story([seat("player1")], { creatorId: ME, currentBeat: 6 });

    expect(storyCardAction(forOnePlayer, ME, ["PLAYER1-CODE"])).toEqual({ kind: "seat-cards" });
  });

  it("takes an unmarked story with several seats the viewer started and holds none of as started for others", () => {
    // Codes stored before the marks existed
    const olderStart = story([seat("player1"), seat("player2")], { creatorId: ME });

    expect(storyCardAction(olderStart, ME, NO_MARKS)).toEqual({ kind: "seat-cards" });
  });

  it("never offers seat cards on a story another account started", () => {
    const theirs = story([seat("player1"), seat("player2")], { creatorId: "someone-else" });

    expect(storyCardAction(theirs, ME, ["PLAYER1-CODE", "PLAYER2-CODE"])).toEqual({
      kind: "none",
    });
  });

  it("offers nothing when no seat is the viewer's to open", () => {
    const severalCodes = story([seat("player1"), seat("player2")]);

    expect(storyCardAction(severalCodes, undefined, NO_MARKS)).toEqual({ kind: "none" });
    expect(storyCardAction(severalCodes, ME, NO_MARKS)).toEqual({ kind: "none" });
  });
});

describe("storyRemoval", () => {
  it("archives or deletes the viewer's own seat", () => {
    const mine = story(
      [seat("player1"), seat("player2", { userId: ME, isCurrentUser: true })],
      { creatorId: ME }
    );

    expect(storyRemoval(mine, ME, NO_MARKS)).toEqual({ kind: "seat", playerSlot: "player2" });
  });

  it("archives or deletes the only seat of the viewer's own story they haven't opened", () => {
    const ownUnopened = story([seat("player1")], { creatorId: ME });

    expect(storyRemoval(ownUnopened, ME, NO_MARKS)).toEqual({
      kind: "seat",
      playerSlot: "player1",
    });
  });

  it("only forgets on this device a story started for others", () => {
    // Its seats are its players': changing them would take it from their lists too
    const forAClass = story([seat("player1"), seat("player2", { userId: "a-player" })], {
      creatorId: ME,
    });

    expect(storyRemoval(forAClass, ME, ["PLAYER1-CODE", "PLAYER2-CODE"])).toEqual({
      kind: "this-device",
      codes: ["PLAYER1-CODE", "PLAYER2-CODE"],
    });
  });

  it("removes nothing from a story that is neither the viewer's seat nor their start", () => {
    const theirs = story([seat("player1"), seat("player2")], { creatorId: "someone-else" });

    expect(storyRemoval(theirs, ME, NO_MARKS)).toBeNull();
  });
});

describe("startedForOthersBy", () => {
  it("is never true while the viewer holds a seat, marked or not", () => {
    const joined = story([seat("player1", { userId: ME, isCurrentUser: true }), seat("player2")], {
      creatorId: ME,
    });

    expect(startedForOthersBy(joined, ME, ["PLAYER1-CODE", "PLAYER2-CODE"])).toBe(false);
  });

  it("is false for the viewer's own single-seat story without marks", () => {
    expect(startedForOthersBy(story([seat("player1")], { creatorId: ME }), ME, NO_MARKS)).toBe(
      false
    );
  });
});

describe("seatStatusLabel", () => {
  it("marks a seat whose choice is awaited as Pending, and the others as Waiting", () => {
    const running = story([seat("player1", { isPending: true }), seat("player2")]);

    expect(seatStatusLabel(running, running.players[0])).toBe("Pending");
    expect(seatStatusLabel(running, running.players[1])).toBe("Waiting");
  });

  it("marks the viewer's seat Waiting only while someone else is pending", () => {
    const mineDone = story([
      seat("player1", { userId: ME, isCurrentUser: true }),
      seat("player2", { isPending: true }),
    ]);
    const allDone = story([
      seat("player1", { userId: ME, isCurrentUser: true }),
      seat("player2"),
    ]);

    expect(seatStatusLabel(mineDone, mineDone.players[0])).toBe("Waiting");
    expect(seatStatusLabel(allDone, allDone.players[0])).toBeNull();
  });

  it("marks no seat once the story is finished", () => {
    const finished = story([seat("player1", { isPending: true }), seat("player2", { isPending: true })], {
      currentBeat: 6,
    });

    expect(seatStatusLabel(finished, finished.players[0])).toBeNull();
    expect(seatStatusLabel(finished, finished.players[1])).toBeNull();
  });

  it("marks no seat of a single-seat story, nor a seat that left or was archived", () => {
    const solo = story([seat("player1", { isPending: true })]);
    const left = story([
      seat("player1", { isPending: true, status: "deleted" }),
      seat("player2", { status: "archived" }),
    ]);

    expect(seatStatusLabel(solo, solo.players[0])).toBeNull();
    expect(seatStatusLabel(left, left.players[0])).toBeNull();
    expect(seatStatusLabel(left, left.players[1])).toBeNull();
  });
});
