import { storyListView } from "../../../../src/resources/stories/storyListView";
import { StoryListLoadFailed } from "../../../../src/resources/stories/StoryListLoadFailed";
import { accessibleText, namesByRole, openingTag, renderMarkup } from "../../../helpers/staticMarkup";

/*
 * The list of a person's stories (My Stories, the archive): a list that
 * couldn't be loaded says so with a Retry, instead of reading as a list with
 * no stories in it. On the home page, where the list is a section that only
 * shows when it has stories, a failed load still hides it.
 */

describe("storyListView: what the story list shows", () => {
  const base = { embedded: false, loadFailed: false, actionFailed: false, storyCount: 0 };

  it("says the list couldn't load, rather than that there are no stories", () => {
    expect(storyListView({ ...base, loadFailed: true })).toBe("loadFailed");
  });

  it("says the list couldn't load even when an action failed too", () => {
    expect(storyListView({ ...base, loadFailed: true, actionFailed: true })).toBe("loadFailed");
  });

  it("says there are no stories only when the list loaded empty", () => {
    expect(storyListView(base)).toBe("empty");
  });

  it("shows the stories, or a failed action", () => {
    expect(storyListView({ ...base, storyCount: 2 })).toBe("stories");
    expect(storyListView({ ...base, storyCount: 2, actionFailed: true })).toBe("actionFailed");
  });

  it("on the home page, shows its stories or nothing", () => {
    const embedded = { ...base, embedded: true };
    expect(storyListView({ ...embedded, storyCount: 2 })).toBe("stories");
    expect(storyListView(embedded)).toBe("hidden");
    expect(storyListView({ ...embedded, loadFailed: true })).toBe("hidden");
    expect(storyListView({ ...embedded, storyCount: 2, actionFailed: true })).toBe("hidden");
  });
});

describe("StoryListLoadFailed", () => {
  it("says the stories couldn't load, as an alert, with a Retry", () => {
    const html = renderMarkup(<StoryListLoadFailed onRetry={jest.fn()} isRetrying={false} />);

    expect(openingTag(html, "div", "role", "alert")).not.toBe("");
    expect(accessibleText(html)).toContain("We couldn't load your stories");
    expect(accessibleText(html)).not.toMatch(/no .*stories found/i);
    expect(namesByRole(html, "button")).toEqual(["Retry"]);
  });

  it("shows that it is loading again while it retries", () => {
    const html = renderMarkup(<StoryListLoadFailed onRetry={jest.fn()} isRetrying={true} />);

    expect(openingTag(html, "button", "disabled", "")).not.toBe("");
  });
});
