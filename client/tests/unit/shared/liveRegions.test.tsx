import { LoadingSpinner } from "../../../src/shared/components/ui/LoadingSpinner";
import { NotificationDisplay } from "../../../src/shared/notifications/NotificationDisplay";
import { accessibleText, attribute, openingTag, renderMarkup } from "../../helpers/staticMarkup";

const mockNotifications: { current: unknown[] } = { current: [] };

jest.mock("../../../src/shared/notifications/notifications", () => ({
  useNotifications: () => ({
    notifications: mockNotifications.current,
    removeNotification: () => undefined,
  }),
}));

/*
 * Status that changes on its own (notifications, loading) sits in a polite live
 * region, so a screen reader announces it without moving focus. First paint.
 */

describe("NotificationDisplay", () => {
  it("is a polite live region even while empty, so a notification is announced when it arrives", () => {
    mockNotifications.current = [];
    const html = renderMarkup(<NotificationDisplay />);

    expect(attribute(html.slice(0, html.indexOf(">") + 1), "aria-live")).toBe("polite");
  });

  it("announces each notification's text inside that region", () => {
    mockNotifications.current = [
      { id: "1", type: "error", title: "Couldn't save", message: "Try again." },
    ];
    const html = renderMarkup(<NotificationDisplay />);

    expect(html.startsWith('<div aria-live="polite"')).toBe(true);
    expect(accessibleText(html)).toContain("Couldn't save Try again.");
  });
});

describe("LoadingSpinner", () => {
  it("is a status that reads its message", () => {
    const html = renderMarkup(<LoadingSpinner message="Setting up the story..." />);

    expect(openingTag(html, "div", "role", "status")).not.toBe("");
    expect(accessibleText(html)).toBe("Setting up the story...");
  });

  it("reads a hidden label when it shows no message", () => {
    const html = renderMarkup(<LoadingSpinner message="" label="Writing the story..." />);

    expect(accessibleText(html)).toBe("Writing the story...");
    expect(html).toContain('<span class="sr-only">Writing the story...</span>');
  });

  it("reads 'Loading...' when it has neither message nor label", () => {
    const html = renderMarkup(<LoadingSpinner />);

    expect(accessibleText(html)).toBe("Loading...");
  });

  it("hides the spinning ring from screen readers", () => {
    const html = renderMarkup(<LoadingSpinner />);

    expect(html).toMatch(/<div aria-hidden="true" class="animate-spin/);
  });
});
