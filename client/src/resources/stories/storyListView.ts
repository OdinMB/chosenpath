/*
 * What a list of a person's stories shows (ResumableStories). A list that
 * couldn't be loaded says so (StoryListLoadFailed), so it isn't mistaken for
 * a list with no stories in it. Embedded in the home page, the list is a
 * section that shows only when it has stories to show.
 */

export type StoryListView =
  /** Nothing: the home page's section stays out of sight */
  | "hidden"
  /** The list couldn't be loaded, with a Retry */
  | "loadFailed"
  /** An archive, resume or delete failed */
  | "actionFailed"
  /** The list loaded, with no stories in it */
  | "empty"
  | "stories";

export interface StoryListState {
  /** On the home page, as a section of its own */
  embedded: boolean;
  /** The stories couldn't be loaded */
  loadFailed: boolean;
  /** An action on a story failed */
  actionFailed: boolean;
  storyCount: number;
}

export function storyListView({
  embedded,
  loadFailed,
  actionFailed,
  storyCount,
}: StoryListState): StoryListView {
  if (embedded) {
    return storyCount > 0 && !loadFailed && !actionFailed ? "stories" : "hidden";
  }
  if (loadFailed) return "loadFailed";
  if (actionFailed) return "actionFailed";
  return storyCount > 0 ? "stories" : "empty";
}
