import { Tabs } from "../../../src/shared/components/ui/Tabs";
import {
  badgeLabel,
  badgeText,
  capLine,
  lastFailureLine,
  linkLabel,
  noticesBadge,
  occurrenceLine,
} from "../../../src/admin/notices/noticeFormat";
import { accessibleText, renderMarkup } from "../../helpers/staticMarkup";

/*
 * The admin header's Notices tab carries the unseen count, red while a
 * critical notice is unseen, and a screen reader hears what the number means.
 * The Notices pages state counts, times and failures in words.
 */

describe("the Notices tab's badge", () => {
  it("shows nothing while every notice is seen or the count is unknown", () => {
    expect(noticesBadge(null)).toBeUndefined();
    expect(noticesBadge({ unseen: 0, unseenCritical: 0 })).toBeUndefined();
  });

  it("shows the unseen count, urgent while a critical one is unseen", () => {
    expect(noticesBadge({ unseen: 3, unseenCritical: 0 })).toEqual({
      text: "3",
      label: "3 unseen notices",
      tone: "normal",
    });
    expect(noticesBadge({ unseen: 1, unseenCritical: 1 })).toEqual({
      text: "1",
      label: "1 unseen notice, 1 critical",
      tone: "urgent",
    });
  });

  it("caps the number shown at 99+", () => {
    expect(badgeText(100)).toBe("99+");
    expect(badgeText(99)).toBe("99");
    expect(badgeLabel(140, 0)).toBe("140 unseen notices");
  });

  it("is read out as the tab's name and what the number means", () => {
    const html = renderMarkup(
      <Tabs
        items={[
          { id: "system", label: "System" },
          { id: "notices", label: "Notices", badge: { text: "3", label: "3 unseen notices, 1 critical", tone: "urgent" } },
        ]}
        activeTab="system"
        onTabChange={() => undefined}
        variant="submenu"
      />
    );

    expect(accessibleText(html)).toContain("Notices , 3 unseen notices, 1 critical");
    expect(html).toContain("bg-red-700");
  });
});

describe("the Notices pages' words", () => {
  it("say how often a notice happened only when it repeated", () => {
    const once = { count: 1, firstOccurredAt: "2026-12-08T09:00:00Z", lastOccurredAt: "2026-12-08T09:00:00Z" };
    const often = { ...once, count: 4, lastOccurredAt: "2026-12-08T11:30:00Z" };

    expect(occurrenceLine(once)).not.toContain("times");
    expect(occurrenceLine(often)).toMatch(/^4 times, last .+, first .+$/);
  });

  it("name the page a notice links to", () => {
    expect(linkLabel("/admin/system")).toBe("Go to System");
    expect(linkLabel("/admin/stories")).toBe("Go to Stories");
    expect(linkLabel("/somewhere/else")).toBe("Go to the page");
  });

  it("state today's pushes against the cap, and say when critical ones went past it", () => {
    expect(capLine({ sent: 12, limit: 50 })).toBe("12 of 50 today (UTC)");
    expect(capLine({ sent: 52, limit: 50 })).toBe("52 of 50 today (UTC) (critical alerts go past the cap)");
  });

  it("state the last failure by its short reason, or that there was none", () => {
    expect(lastFailureLine(null)).toBe("None in the last 7 days");
    expect(lastFailureLine({ at: "2026-12-08T10:00:00Z", reason: "HTTP 401" })).toMatch(/^HTTP 401, /);
  });
});
