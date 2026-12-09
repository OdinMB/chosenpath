import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { AlertRecord, RecordOptions } from "../../../src/alerts/alertStore.js";
import type { PushableAlert, PushOptions } from "../../../src/alerts/alertPush.js";
import type { Highlight } from "../../../src/alerts/goodNews.js";

/*
 * notify(): count a sign of use, record the alert, then push it. The steps
 * fail independently and notify() never rejects, so a caller can fire and
 * forget it; an insert-only repeat is neither recorded again nor pushed; an
 * alert whose recording failed still pushes; a crash's recording waits only
 * until its deadline. What goes to the push is the kind's template, never the
 * stored title or message.
 */

const recordAlert = jest.fn<(alert: AlertRecord, options?: RecordOptions) => Promise<{ id: string } | null>>();
const pushAlert = jest.fn<(alert: PushableAlert, alertId: string | null, options?: PushOptions) => Promise<void>>();
const countGoodNews = jest.fn<(kind: string) => Promise<Highlight | null>>();

jest.unstable_mockModule("../../../src/alerts/alertStore.js", () => ({ recordAlert }));
jest.unstable_mockModule("../../../src/alerts/alertPush.js", () => ({
  pushAlert,
  pushDeadline: (kind: string) => (kind === "process_crash" ? Date.now() + 40 : null),
}));
const goodNews = await import("../../../src/alerts/goodNews.js");
jest.unstable_mockModule("../../../src/alerts/goodNews.js", () => ({ ...goodNews, countGoodNews }));

const { notify } = await import("../../../src/alerts/notify.js");

const TURN = {
  kind: "story_turn_failed" as const,
  title: "Story turns failing",
  message: "A turn failed: writing it failed (OutputParserException).",
  repeatKey: "story-turn-failed",
};
const TURN_PUSH: PushableAlert = {
  kind: "story_turn_failed",
  text: {
    title: "Story turns failing",
    message: "A story's turn failed even after it was sent again, so its players see \"Try again\".",
  },
  bundleName: "",
  link: null,
  highlight: null,
};

beforeEach(() => {
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  recordAlert.mockResolvedValue({ id: "alert-1" });
  pushAlert.mockResolvedValue(undefined);
  countGoodNews.mockResolvedValue(null);
});

afterEach(() => {
  jest.restoreAllMocks();
  recordAlert.mockReset();
  pushAlert.mockReset();
  countGoodNews.mockReset();
});

describe("notify", () => {
  it("records the alert as given, then pushes only its kind's template", async () => {
    await notify(TURN);

    expect(recordAlert).toHaveBeenCalledWith(
      {
        kind: "story_turn_failed",
        severity: "warning",
        title: "Story turns failing",
        message: "A turn failed: writing it failed (OutputParserException).",
        link: null,
        repeatKey: "story-turn-failed",
      },
      {}
    );
    expect(pushAlert).toHaveBeenCalledWith(TURN_PUSH, "alert-1", { deadline: null });
    expect(countGoodNews).not.toHaveBeenCalled();
  });

  it("neither pushes nor records again an insert-only repeat", async () => {
    recordAlert.mockResolvedValue(null);

    await notify(TURN, { reopen: false });

    expect(recordAlert.mock.calls[0]?.[1]).toEqual({ reopen: false });
    expect(pushAlert).not.toHaveBeenCalled();
  });

  it("still pushes, unrecorded, when recording fails", async () => {
    recordAlert.mockRejectedValue(new Error("connect ECONNREFUSED"));

    await notify(TURN);

    expect(pushAlert).toHaveBeenCalledWith(TURN_PUSH, null, { deadline: null });
  });

  it("never rejects, even when the push step throws", async () => {
    pushAlert.mockRejectedValue(new Error("unexpected"));

    await expect(notify(TURN)).resolves.toBeUndefined();
  });

  it("stops waiting for a crash's recording at its deadline and pushes it unrecorded", async () => {
    recordAlert.mockImplementation(() => new Promise(() => undefined));
    const crash = { kind: "process_crash" as const, title: "Server crashed", message: "uncaughtException: TypeError." };

    const started = Date.now();
    await notify(crash);

    expect(Date.now() - started).toBeLessThan(1000);
    expect(pushAlert).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "process_crash", text: expect.objectContaining({ title: "Server crashed" }) }),
      null,
      { deadline: expect.any(Number) }
    );
  });
});

describe("signs of use", () => {
  const FEEDBACK = {
    kind: "feedback_received" as const,
    title: "New feedback: issue",
    message: "Thumbs down",
    link: "/admin/feedback",
    push: { type: "issue" as const, rating: "negative" as const },
  };

  it("record an early ping as its own alert under its number, and push it as one", async () => {
    countGoodNews.mockResolvedValue({ type: "ping", number: 3 });

    await notify(FEEDBACK);

    expect(recordAlert.mock.calls[0]?.[0]).toMatchObject({
      title: "New feedback: issue (#3)",
      repeatKey: "feedback_received:ping:3",
    });
    expect(pushAlert.mock.calls[0]?.[0]).toMatchObject({
      text: { title: "New feedback: issue (#3)", message: "Thumbs down" },
      bundleName: "issue",
      highlight: { type: "ping", number: 3 },
    });
  });

  it("record a milestone under its threshold", async () => {
    countGoodNews.mockResolvedValue({ type: "milestone", number: 100 });

    await notify({ kind: "account_created", title: "New account", message: "Someone created an account." });

    expect(recordAlert.mock.calls[0]?.[0]).toMatchObject({
      title: "Milestone: 100 accounts",
      repeatKey: "account_created:milestone:100",
    });
  });

  it("go on as an ordinary alert when the count fails", async () => {
    countGoodNews.mockRejectedValue(new Error("connect ECONNREFUSED"));

    await notify(FEEDBACK);

    expect(recordAlert.mock.calls[0]?.[0]).toMatchObject({ title: "New feedback: issue", repeatKey: null });
    expect(pushAlert.mock.calls[0]?.[0]).toMatchObject({ highlight: null });
  });
});
