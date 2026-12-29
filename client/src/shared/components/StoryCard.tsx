import { formatRelativeTime } from "../utils/timeUtils";
import { storyLastPlayed } from "../utils/storyLastPlayed";
import { CoverCard } from "./CoverCard";
import { PrimaryButton, InfoIcon, ConfirmDialog, Icons, Tooltip } from "./ui";
import { ExtendedStoryMetadata, StoryPlayerEntry } from "core/types/api";
import { PlayerCode } from "./PlayerCode";
import { useAuth } from "client/shared/auth/useAuth";
import { useState } from "react";
import { getDifficultyDescription } from "core/utils/difficultyUtils.ts";
import {
  getAllUniqueCodesFromStorage,
  getCodesStartedForOthers,
} from "shared/utils/codeSetUtils";
import { linkableCodes } from "shared/utils/linkableCodes";
import { startedForOthersBy } from "shared/utils/startedForOthers";
import {
  seatStatusLabel,
  storyCardAction,
  storyProgressLabel,
  type StoryCardAction,
} from "shared/utils/storyCardState";
import { userStoriesApi } from "client/shared/apiClient";
import { Logger } from "shared/logger";
import { useSession } from "client/shared/session/useSession";

/** The card's main button for its action, or null when it has none to offer. */
function primaryAction(
  action: StoryCardAction,
  storyId: string,
  onPlay: StoryCardProps["onPlay"],
  onSeatCards: StoryCardProps["onSeatCards"]
): { label: string; onClick: () => void } | null {
  switch (action.kind) {
    case "seat-cards":
      return onSeatCards
        ? { label: "Seat cards", onClick: () => onSeatCards(storyId) }
        : null;
    case "resume":
    case "ending":
      return onPlay
        ? {
            label: action.kind === "ending" ? "See the ending" : "Resume",
            onClick: () => onPlay(storyId, action.code),
          }
        : null;
    case "none":
      return null;
  }
}

type StoryCardProps = {
  story: ExtendedStoryMetadata;
  onPlay?: (storyId: string, code?: string) => void;
  onDelete?: (storyId: string) => void;
  onArchive?: (storyId: string) => void;
  onResume?: (storyId: string) => void;
  /** Opens the seat cards of a story the viewer started for others. */
  onSeatCards?: (storyId: string) => void;
  /** Tells the story apart from others of the same World and title. */
  batchLabel?: string;
  showPlayButton?: boolean;
  size?: "default" | "large";
  className?: string;
  children?: React.ReactNode;
  showArchivedContent?: boolean;
};

export const StoryCard = ({
  story,
  onPlay,
  onDelete,
  onArchive,
  onResume,
  onSeatCards,
  batchLabel,
  showPlayButton = true,
  size = "default",
  className = "",
  children,
  showArchivedContent = false,
}: StoryCardProps) => {
  const { user } = useAuth();
  const { fetchStoryFeed } = useSession();
  const [isConfirmDialogOpen, setIsConfirmDialogOpen] = useState(false);
  const [isArchiveDialogOpen, setIsArchiveDialogOpen] = useState(false);

  const players = story.players;

  const sortedPlayers = [...players].sort(
    (a: StoryPlayerEntry, b: StoryPlayerEntry) => {
      if (a.isCurrentUser && !b.isCurrentUser) {
        return -1;
      }
      if (!a.isCurrentUser && b.isCurrentUser) {
        return 1;
      }
      return 0;
    }
  );

  const sizeClasses = {
    title: size === "large" ? "text-xl" : "text-lg",
    info: size === "large" ? "text-sm" : "text-xs",
  };

  // A story started for others is only the viewer's list entry: no seat of it is theirs
  const codesStartedForOthers = getCodesStartedForOthers();
  const startedForOthers = user
    ? startedForOthersBy(story, user.id, codesStartedForOthers)
    : false;
  const primary = primaryAction(
    storyCardAction(story, user?.id, codesStartedForOthers),
    story.id,
    onPlay,
    onSeatCards
  );
  const progressLabel = storyProgressLabel(story);

  // Any seat's play counts, so a story others played never reads "Never played"
  const lastPlayed = storyLastPlayed(story);
  const lastPlayedTime =
    lastPlayed.kind === "played" ? formatRelativeTime(lastPlayed.at) : null;
  const playedLine = lastPlayedTime
    ? `Played ${lastPlayedTime}`
    : lastPlayed.kind === "never"
      ? "Never played"
      : null;
  const createdTime = formatRelativeTime(story.createdAt);

  const infoTooltip = (
    <div className="space-y-1 p-1">
      <p>Created: {createdTime}</p>
      {lastPlayedTime && <p>Last played: {lastPlayedTime}</p>}
      {lastPlayed.kind === "never" && <p>Never played</p>}
    </div>
  );

  const handleDelete = () => {
    setIsConfirmDialogOpen(true);
  };

  const confirmDelete = () => {
    if (onDelete) {
      onDelete(story.id);
    }
    setIsConfirmDialogOpen(false);
  };

  const handleArchive = () => {
    setIsArchiveDialogOpen(true);
  };

  const confirmArchive = () => {
    if (onArchive) {
      onArchive(story.id);
    }
    setIsArchiveDialogOpen(false);
  };

  const handleResume = () => {
    if (onResume) {
      onResume(story.id);
    }
  };

  const shouldShowImage = story.generateImages === true || story.templateId;
  const imageSource = story.templateId ? "template" : "story";
  const imageSourceId = story.templateId || story.id;

  const getPlayerCodeLabel = (player: StoryPlayerEntry) => {
    if (player.isCurrentUser) {
      return "You";
    }
    if (player.username) {
      return player.username;
    }
    const playerNumber = player.playerSlot.replace("player", "");
    return `Player ${playerNumber.trim()}`;
  };

  // Archive, Delete and (archived) Resume, for the story's creator or a seat it shows
  const showsActions =
    (onDelete ||
      (onArchive && user && !showArchivedContent) ||
      (onResume && showArchivedContent)) &&
    (story.creatorId === user?.id ||
      (user &&
        story.players.some(
          (p) =>
            p.userId === user.id &&
            (showArchivedContent
              ? p.status === "archived"
              : p.status === "active")
        )));
  const deleteLabel = startedForOthers ? "Remove from My Stories" : "Delete story";

  const renderActions = (iconClassName: string) =>
    showsActions && (
      <div className="flex gap-2">
        {showArchivedContent && onResume && user && (
          <Tooltip content="Resume story" position="top">
            <button
              onClick={handleResume}
              className="text-green-600 hover:text-green-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500 rounded p-1 flex items-center"
              aria-label="Resume story"
            >
              <Icons.Refresh className={iconClassName} />
            </button>
          </Tooltip>
        )}
        {/* A story started for others has no seat of the viewer's to archive */}
        {!showArchivedContent && onArchive && user && !startedForOthers && (
          <Tooltip content="Archive story" position="top">
            <button
              onClick={handleArchive}
              className="text-orange-600 hover:text-orange-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-orange-500 rounded p-1 flex items-center"
              aria-label="Archive story"
            >
              <Icons.Download className={iconClassName} />
            </button>
          </Tooltip>
        )}
        {onDelete && (
          <Tooltip content={deleteLabel} position="top">
            <button
              onClick={handleDelete}
              className="text-red-600 hover:text-red-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500 rounded p-1 flex items-center"
              aria-label={deleteLabel}
            >
              <Icons.Trash className={iconClassName} />
            </button>
          </Tooltip>
        )}
      </div>
    );

  return (
    <>
      <ConfirmDialog
        isOpen={isConfirmDialogOpen}
        onClose={() => setIsConfirmDialogOpen(false)}
        onConfirm={confirmDelete}
        title={startedForOthers ? "Remove from My Stories" : "Delete Story"}
        message={
          startedForOthers
            ? "Remove this story from My Stories on this device? Its players keep their codes and can go on playing, and its seat cards stay available."
            : "Are you sure you want to delete this story? This action cannot be undone."
        }
        confirmText={startedForOthers ? "Remove" : "Delete"}
        cancelText="Cancel"
      />
      <ConfirmDialog
        isOpen={isArchiveDialogOpen}
        onClose={() => setIsArchiveDialogOpen(false)}
        onConfirm={confirmArchive}
        title="Archive Story"
        message="Are you sure you want to archive this story? You can restore it later from your archived stories."
        confirmText="Archive"
        cancelText="Cancel"
      />
      <CoverCard
        sourceId={shouldShowImage ? imageSourceId : undefined}
        source={imageSource}
        title={story.title}
        size={size}
        onClick={showPlayButton && primary ? undefined : primary?.onClick}
        className={`${className} relative`}
      >
        <div className="hidden md:flex md:justify-between md:items-start mb-2">
          <h3 className={`${sizeClasses.title} text-primary-800 pr-2`}>
            {story.title}
          </h3>
          {showPlayButton && primary && (
            <PrimaryButton
              onClick={primary.onClick}
              className="ml-4 w-auto flex-shrink-0"
            >
              {primary.label}
            </PrimaryButton>
          )}
        </div>

        <h3 className={`${sizeClasses.title} text-primary-800 mb-2 md:hidden`}>
          {story.title}
        </h3>

        {batchLabel && (
          <p className={`${sizeClasses.info} text-primary-600 -mt-1 mb-2`}>
            {batchLabel}
          </p>
        )}

        <div className="flex flex-col gap-2 text-primary-500 mb-3">
          {/* Mobile layout - separate rows */}
          <div className="flex items-center justify-between sm:hidden">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`${sizeClasses.info} font-semibold`}>
                {progressLabel}
              </span>
              {story.difficultyLevel && (
                <span className="flex items-center">
                  <span className={`${sizeClasses.info} font-semibold mr-1`}>
                    {story.difficultyLevel.title}
                  </span>
                  <InfoIcon
                    label="About this difficulty"
                    tooltipText={getDifficultyDescription(
                      story.difficultyLevel.modifier
                    )}
                    position="top"
                    className="mb-1"
                  />
                </span>
              )}
            </div>
          </div>
          
          {/* Mobile: Show last played as text and actions */}
          <div className="flex items-center justify-between sm:hidden">
            <span className={`${sizeClasses.info} text-primary-400`}>
              {playedLine}
            </span>
            {renderActions("h-5 w-5")}
          </div>

          {/* Desktop/tablet layout - single row */}
          <div className="hidden sm:flex sm:items-center sm:justify-between">
            <div className="flex items-center flex-wrap gap-x-3 gap-y-1">
              <span className={`${sizeClasses.info} font-semibold`}>
                {progressLabel}
              </span>
              {story.difficultyLevel && (
                <span className="flex items-center">
                  <span className={`${sizeClasses.info} font-semibold mr-2`}>
                    {story.difficultyLevel.title}
                  </span>
                  <InfoIcon
                    label="About this difficulty"
                    tooltipText={getDifficultyDescription(
                      story.difficultyLevel.modifier
                    )}
                    position="top"
                    className="mb-1"
                  />
                </span>
              )}
              <InfoIcon
                label="When this story was created and last played"
                tooltipText={infoTooltip}
                position="top"
                className="mb-1"
                icon={Icons.Clock}
              />
            </div>

            {renderActions("h-4 w-4")}
          </div>
        </div>

        {showPlayButton && primary && (
          <PrimaryButton onClick={primary.onClick} className="w-full mb-3 md:hidden">
            {primary.label}
          </PrimaryButton>
        )}

        {players.length > 0 && (
          <div className="mt-3 flex flex-col gap-2">
            {sortedPlayers.map((player: StoryPlayerEntry) => {
              const nameLabel = getPlayerCodeLabel(player);
              const nameFontSizeClass =
                nameLabel.length >= 8 ? "text-xs sm:text-sm" : "text-sm";
              const seatStatus = seatStatusLabel(story, player);

              return (
                <div
                  key={player.playerSlot}
                  className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-2 sm:gap-x-3 items-center"
                >
                  <span
                    className={`font-medium text-primary-600 ${nameFontSizeClass} truncate`}
                  >
                    {nameLabel}
                    {player.status === "archived" && (
                      <span className="text-orange-600 text-xs ml-1">
                        (archived)
                      </span>
                    )}
                    {player.status === "deleted" && (
                      <span className="text-red-600 text-xs ml-1">(left)</span>
                    )}
                  </span>
                  <div className="text-xs text-left w-[65px] sm:w-[70px]">
                    {seatStatus === "Pending" && (
                      <span className="text-yellow-600 font-semibold">
                        Pending
                      </span>
                    )}
                    {seatStatus === "Waiting" && (
                      <span className="text-primary-500 font-semibold">
                        Waiting
                      </span>
                    )}
                  </div>
                  <div className="sm:pl-1 md:pl-2">
                    <PlayerCode
                      code={player.code}
                      size="sm"
                      showShareLink={!!player.code}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Link to my account: seat codes stored on this device, never seats started for other players */}
        {user &&
          !showArchivedContent &&
          (() => {
            const codesToLink = linkableCodes(
              story,
              user.id,
              getAllUniqueCodesFromStorage(),
              codesStartedForOthers
            );
            if (codesToLink.length === 0) return null;
            return (
              <div className="mt-3 flex justify-center">
                <Tooltip
                  content="The story code is stored on your device, but not yet linked to your account."
                  position="top"
                >
                  <PrimaryButton
                    type="button"
                    size="sm"
                    onClick={async () => {
                      try {
                        for (const code of codesToLink) {
                          try {
                            await userStoriesApi.linkStoryToAccount(code);
                          } catch (e) {
                            Logger.App.warn("Failed to link code", code, e);
                          }
                        }
                        await fetchStoryFeed();
                      } catch (e) {
                        Logger.App.error("Failed to link story to account", e);
                      }
                    }}
                  >
                    Link to my account
                  </PrimaryButton>
                </Tooltip>
              </div>
            );
          })()}
        {children}
        <div className="flex-grow"></div>
      </CoverCard>
    </>
  );
};
