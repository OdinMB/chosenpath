import React from "react";
import { useGameSession } from "game/useGameSession";
import { BeatHistory } from "./BeatHistory";
import { BeatContent } from "./BeatContent";
import { NextBeatPlaceholder } from "./NextBeatPlaceholder";
import { useStoryBeatState } from "../hooks/useStoryBeatState";
import { PlayerInterlude } from "./PlayerInterlude";
import { LoadingSpinner } from "components/ui";
import { AiLabel, AiNotice } from "shared/components/AiNotice";
import { useBeatAiNotice } from "../hooks/useBeatAiNotice";
import { TurnFailedNotice } from "./TurnFailedNotice";
import { StoryRecap } from "./StoryRecap";
import { ChoiceLimitNotice } from "./ChoiceLimitNotice";

interface StoryDisplayProps {
  onChoiceSelected: (index: number) => void;
  /** Leaves the story for a page of the site, from the recap at its end. */
  onLeaveStory: (to: string) => void;
  /** Whether the player has an account, so the recap can offer My Stories. */
  signedIn?: boolean;
}

export function StoryDisplay({
  onChoiceSelected,
  onLeaveStory,
  signedIn = false,
}: StoryDisplayProps) {
  const {
    storyState,
    isRequestPending,
    turnFailure,
    tryAgain,
    choiceLimit,
    clearChoiceLimit,
  } = useGameSession();
  const contentRef = React.useRef<HTMLDivElement>(null);

  // Use our custom hook for beat state management
  const {
    displayedBeatIndex,
    showNextBeatPlaceholder,
    localSelectedChoice,
    beatHistory,
    isViewingLatestBeat,
    navigateToBeat,
    handleChoiceSelected,
    showChoiceSent,
  } = useStoryBeatState({
    storyState,
    isRequestPending,
  });

  // The AI sentence above the beat on screen: the kids notice once per session,
  // and reminders at new Threads. Every beat also carries the short label.
  const aiNotice = useBeatAiNotice(
    storyState?.category,
    beatHistory,
    displayedBeatIndex
  );

  // Forward choice selections to the parent component; a refused choice's notice goes as the new one is sent
  const handleChoiceClick = (index: number) => {
    clearChoiceLimit();
    handleChoiceSelected(index);
    onChoiceSelected(index);
  };

  // "Try again" that sends the player's choice again: the options close on it, as after a click
  const handleTryAgain = () => {
    clearChoiceLimit();
    const sent = tryAgain();
    if (sent?.type === "make_choice") {
      showChoiceSent(sent.optionIndex);
    }
  };

  // Scroll to top when displayed beat changes
  React.useEffect(() => {
    if (displayedBeatIndex !== null) {
      // Try multiple scroll approaches to ensure it works across browsers
      if (contentRef.current) {
        contentRef.current.scrollTop = 0;
      }

      // Also try scrolling the window as a fallback
      window.scrollTo(0, 0);

      // And try with a timeout as a last resort
      setTimeout(() => {
        if (contentRef.current) {
          contentRef.current.scrollTop = 0;
        }
        window.scrollTo(0, 0);
      }, 100);
    }
  }, [displayedBeatIndex]);

  // Get the current beat based on displayed index
  const currentBeat =
    displayedBeatIndex !== null && displayedBeatIndex < beatHistory.length
      ? beatHistory[displayedBeatIndex]
      : null;

  // Get the previous beat index for displaying previous choice
  const previousBeatIndex =
    displayedBeatIndex !== null && displayedBeatIndex > 0
      ? displayedBeatIndex - 1
      : null;

  // Determine if we're currently showing the placeholder
  const isShowingPlaceholder =
    showNextBeatPlaceholder && displayedBeatIndex === beatHistory.length;

  // Check if the latest beat has a confirmed choice
  const hasConfirmedChoice =
    beatHistory.length > 0 && beatHistory[beatHistory.length - 1].choice !== -1;

  // Calculate the total beats count
  // Should include a placeholder beat if the latest beat has a confirmed choice
  const totalBeatsCount = beatHistory.length + (hasConfirmedChoice ? 1 : 0);

  // The story is over and its ending is on screen: the recap follows it
  const isShowingEnding =
    Boolean(storyState?.gameOver) && isViewingLatestBeat && !isShowingPlaceholder;

  // Base case - no story state yet
  if (!storyState) {
    return null;
  }

  // Loading state for initial beat via PlayerInterlude
  if (beatHistory.length === 0) {
    if (!storyState.characterSelectionCompleted) {
      return null;
    }
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-[70vh]">
        {/* No beat counter yet, so the label sits above the interlude */}
        {aiNotice ? (
          <AiNotice variant={aiNotice} className="max-w-2xl mt-8 px-4" />
        ) : (
          <AiLabel className="mt-8" />
        )}
        <PlayerInterlude
          storyState={storyState}
          className="mt-8 mb-4 sm:mb-8"
        />
        {turnFailure ? (
          <TurnFailedNotice
            failure={turnFailure}
            onTryAgain={handleTryAgain}
            className="mt-2 px-4"
          />
        ) : (
          <div className="mt-2">
            <LoadingSpinner
              size="medium"
              message="Setting up the story..."
              messageSize="large"
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="story-display relative flex flex-col h-full font-lora">
      <div className="sticky top-0 bg-white z-10">
        {beatHistory.length > 0 && (
          <BeatHistory
            currentBeatIndex={displayedBeatIndex || 0}
            totalBeats={totalBeatsCount}
            pendingBeat={hasConfirmedChoice}
            onBeatChange={navigateToBeat}
          />
        )}
      </div>

      <div ref={contentRef} className="flex-1 p-4 md:p-6 overflow-y-auto">
        <div className="space-y-4 md:space-y-6">
          {aiNotice && (
            <AiNotice variant={aiNotice} className="max-w-2xl mx-auto" />
          )}
          {isShowingPlaceholder ? (
            <NextBeatPlaceholder
              storyState={storyState}
              previousBeat={beatHistory[beatHistory.length - 1]}
              isWriting={!turnFailure}
            />
          ) : (
            <BeatContent
              storyState={storyState}
              currentBeat={currentBeat}
              previousBeatIndex={previousBeatIndex}
              displayedBeatIndex={displayedBeatIndex}
              beatHistory={beatHistory}
              isViewingLatestBeat={isViewingLatestBeat}
              localSelectedChoice={localSelectedChoice}
              isRequestPending={isRequestPending}
              onChoiceSelected={handleChoiceClick}
              // A choice refused for choosing too fast, above the choices: a live region kept while they are open, so the refusal is announced
              choiceNotice={<ChoiceLimitNotice limit={choiceLimit} />}
            />
          )}
          {isShowingEnding && (
            <StoryRecap
              beats={beatHistory}
              stats={storyState}
              outcomes={storyState.outcomesAtEnd}
              signedIn={signedIn}
              onLeave={onLeaveStory}
            />
          )}
          {/* Where the story waits (the next beat, or a choice that failed on the latest), never below an earlier beat */}
          {turnFailure && (isShowingPlaceholder || isViewingLatestBeat) && (
            <TurnFailedNotice
              failure={turnFailure}
              onTryAgain={handleTryAgain}
            />
          )}
        </div>
      </div>
    </div>
  );
}
