import { PendingPlayers } from "../../../../src/game/components/PendingPlayers";
import { GameSessionContext } from "../../../../src/game/GameSessionContext";
import { accessibleText, openingTag, renderMarkup } from "../../../helpers/staticMarkup";
import { clientStoryState, gameSession } from "../../../helpers/storyFixtures";

// The real config reads import.meta.env, which Jest cannot parse
jest.mock("../../../../src/config", () =>
  jest.requireActual("../../../__mocks__/client/config")
);

/*
 * Who the turn waits for, and that the next beat is being written, change
 * without the player doing anything: a screen reader hears them as a status.
 */

function render(pendingPlayers: string[]): string {
  return renderMarkup(
    <GameSessionContext.Provider value={gameSession(clientStoryState({}))}>
      <PendingPlayers pendingPlayers={pendingPlayers} currentPlayer="player1" numberOfPlayers={2} />
    </GameSessionContext.Provider>
  );
}

describe("PendingPlayers", () => {
  it("announces that the next beat is being written as a status", () => {
    const html = render([]);

    expect(openingTag(html, "div", "role", "status")).not.toBe("");
    expect(accessibleText(html)).toBe("Generating next story beat...");
  });

  it("announces who the turn is waiting for as a status", () => {
    const html = render(["player1", "player2"]);

    expect(openingTag(html, "div", "role", "status")).not.toBe("");
    expect(accessibleText(html)).toBe("Waiting for You Player 2");
  });
});
