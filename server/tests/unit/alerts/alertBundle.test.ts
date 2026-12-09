import { describe, expect, it, jest } from "@jest/globals";

/*
 * The day's bundle as one notification: a line per kind in catalog order
 * under its label, split by its fixed names; at the highest priority among
 * its contents (1 or 2); with the day's sequence id, so each publish replaces
 * the last on the phone.
 */

jest.unstable_mockModule("../../../src/shared/db.js", () => ({ getDb: () => ({ query: jest.fn() }) }));

const { bundlePush } = await import("../../../src/alerts/alertBundle.js");

describe("bundlePush", () => {
  it("lists each kind's count under its label, in catalog order, split by name", () => {
    const push = bundlePush("2026-12-09", [
      { kind: "account_created", name: "", count: 3, priority: 1 },
      { kind: "feedback_received", name: "suggestion", count: 1, priority: 1 },
      { kind: "feedback_received", name: "issue", count: 2, priority: 1 },
    ]);

    expect(push).toEqual({
      title: "Chosen Path on 2026-12-09 (UTC): 6 notices",
      message: "New feedback: 3 (issue 2, suggestion 1)\nNew account: 3\nDetails on the Notices page.",
      priority: 1,
      link: "/admin/notices",
      sequenceId: "chosenpath-2026-12-09",
    });
  });

  it("takes the highest priority among its contents", () => {
    const push = bundlePush("2026-12-09", [
      { kind: "account_created", name: "", count: 1, priority: 1 },
      { kind: "newsletter_signup", name: "", count: 1, priority: 2 },
    ]);

    expect(push?.priority).toBe(2);
    expect(push?.title).toBe("Chosen Path on 2026-12-09 (UTC): 2 notices");
  });

  it("is nothing without catalogued kinds", () => {
    expect(bundlePush("2026-12-09", [])).toBeNull();
    expect(bundlePush("2026-12-09", [{ kind: "retired_kind", name: "", count: 4, priority: 1 }])).toBeNull();
  });
});
