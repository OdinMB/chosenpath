import { Logger } from "shared/logger.js";
import { connectionManager } from "server/game/ConnectionManager.js";
import { storyDbService } from "./StoryDbService.js";
import { storyRepository } from "./StoryRepository.js";
import { forgetStoryOrigin } from "./storyOrigins.js";

const logger = Logger.forService("StoryDeletion");

export type StoryDeletionResult = {
  /** false only when inactiveAsOf was given and the story was active after it */
  deleted: boolean;
  filesDeleted: boolean;
};

/**
 * Deletes a story everywhere: its seats and row in the database first (a
 * refusal there throws, and nothing else is deleted), then what this process
 * remembers about it (join codes, game session, origin, cached state), then
 * its folder: story file, pregenerations and images. Its World is not
 * touched. A folder that could not be removed is logged and reported as
 * filesDeleted: false, since the story is already gone for every reader.
 *
 * With inactiveAsOf (the retention job), the rows are deleted only if the
 * story had no activity after that time, checked in the delete itself; a
 * story used since is left whole and reported as deleted: false.
 * Used by the admin delete and the story-retention job.
 */
export async function deleteStoryEverywhere(
  storyId: string,
  options: { inactiveAsOf?: number } = {}
): Promise<StoryDeletionResult> {
  if (options.inactiveAsOf === undefined) {
    await storyDbService.deleteStoryWithPlayers(storyId);
  } else if (!(await storyDbService.deleteStoryIfInactive(storyId, options.inactiveAsOf))) {
    return { deleted: false, filesDeleted: false };
  }
  connectionManager.forgetStory(storyId);
  forgetStoryOrigin(storyId);

  try {
    // Also drops the repository's cached state
    await storyRepository.deleteStory(storyId);
    return { deleted: true, filesDeleted: true };
  } catch (error) {
    logger.error(
      `Deleted story ${storyId} from the database, but not its folder. Manual cleanup may be required.`,
      error
    );
    return { deleted: true, filesDeleted: false };
  }
}
