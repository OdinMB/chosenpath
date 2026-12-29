import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { AlertInput } from "../../../src/alerts/notify.js";
import { sendThrough } from "../../helpers/routerRequests.js";

/*
 * Sent feedback is saved, then tells the owner that feedback arrived: its
 * kind and rating only. Nothing anyone typed (the comment, the contact, the
 * story's title or text) nor who sent it reaches the alert, and the answer
 * never waits for it.
 */

const saveFeedback = jest.fn<(feedback: Record<string, unknown>) => Promise<string>>();
const notify = jest.fn<(input: AlertInput) => Promise<void>>();

jest.unstable_mockModule("../../../src/feedback/FeedbackService.js", () => ({ saveFeedback }));
jest.unstable_mockModule("../../../src/users/userService.js", () => ({
  verifyToken: async () => ({ id: "user-42", username: "keeper", email: "keeper@example.org", roleId: "role_user" }),
}));
jest.unstable_mockModule("../../../src/alerts/notify.js", () => ({ notify }));

const { default: router } = await import("../../../src/feedback/feedbackRoutes.js");

const SUBMITTED = {
  type: "issue",
  rating: "negative",
  comment: "Ottoline's lighthouse page froze",
  storyId: "story-77",
  storyTitle: "The Brandvik Light",
  contactInfo: "ottoline@example.org",
  storyText: "The lamp went dark over Skjervøy",
};

beforeEach(() => {
  for (const method of ["log", "warn", "error"] as const) {
    jest.spyOn(console, method).mockImplementation(() => undefined);
  }
  saveFeedback.mockResolvedValue("feedback-1");
  notify.mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  saveFeedback.mockReset();
  notify.mockReset();
});

describe("POST /submit", () => {
  it("saves the feedback, then alerts the owner with its kind and rating only", async () => {
    const answer = await sendThrough(router, "POST", "/submit", {
      session: "session-of-keeper",
      body: SUBMITTED,
      ip: "198.51.100.23",
    });

    expect(answer.statusCode).toBe(200);
    expect(saveFeedback).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
    const [alert] = notify.mock.calls[0]!;
    expect(alert).toMatchObject({ kind: "feedback_received", title: "New feedback: issue", message: "Thumbs down" });
    const sent = JSON.stringify(alert);
    for (const personal of [...Object.values(SUBMITTED).filter((v) => v !== "issue" && v !== "negative"), "user-42", "keeper", "198.51.100.23"]) {
      expect(sent).not.toContain(personal);
    }
  });

  it.each([
    ["positive", "Thumbs up"],
    [null, "No rating"],
  ])("says a rating of %s as %s", async (rating, said) => {
    await sendThrough(router, "POST", "/submit", { body: { ...SUBMITTED, type: "general", rating } });

    expect(notify.mock.calls[0]?.[0]).toMatchObject({ title: "New feedback: general", message: said });
  });

  it("raises nothing for feedback that could not be saved or was refused", async () => {
    saveFeedback.mockRejectedValueOnce(new Error("connection refused"));
    const failed = await sendThrough(router, "POST", "/submit", { body: SUBMITTED });
    const invalid = await sendThrough(router, "POST", "/submit", { body: { ...SUBMITTED, type: "spam" } });

    expect(failed.statusCode).toBe(500);
    expect(invalid.statusCode).toBe(400);
    expect(notify).not.toHaveBeenCalled();
  });

  it("answers feedback it can't read in plain words, naming none of its fields or the validator's text", async () => {
    const invalid = await sendThrough(router, "POST", "/submit", { body: { ...SUBMITTED, type: "spam" } });

    const message = String(invalid.body.errorMessage);
    expect(message).toMatch(/feedback/i);
    expect(message).not.toMatch(/type|enum|expected|invalid request/i);
  });

  it("answers without waiting for the alert", async () => {
    notify.mockImplementation(() => new Promise(() => undefined));

    const answer = await sendThrough(router, "POST", "/submit", { body: SUBMITTED });

    expect(answer.statusCode).toBe(200);
  });
});
