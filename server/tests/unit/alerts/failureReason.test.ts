import { describe, expect, it } from "@jest/globals";
import { failureReason } from "../../../src/alerts/failureReason.js";

/*
 * A failure as words safe to store, log and push: its HTTP status, a timeout,
 * a network code, never the error's text (which can quote a URL, a header, a
 * model's reply or an address).
 */

const SECRET_TEXT = "https://ntfy.sh/chosenpath-secret-topic reader@example.org";

describe("failureReason", () => {
  it("names an HTTP status", () => {
    expect(failureReason(Object.assign(new Error(SECRET_TEXT), { status: 503 }))).toBe("HTTP 503");
  });

  it.each([
    ["a timeout's name", Object.assign(new Error(SECRET_TEXT), { name: "APIConnectionTimeoutError" })],
    ["an abort", Object.assign(new Error(SECRET_TEXT), { name: "AbortError" })],
    ["a timeout code", Object.assign(new Error(SECRET_TEXT), { code: "ETIMEDOUT" })],
    ["a timeout code on its cause", Object.assign(new TypeError(SECRET_TEXT), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } })],
  ])("calls %s a timeout", (_what, error) => {
    expect(failureReason(error)).toBe("timed out");
  });

  it("names a network code, its own or its cause's", () => {
    expect(failureReason(Object.assign(new Error(SECRET_TEXT), { code: "ECONNREFUSED" }))).toBe("ECONNREFUSED");
    expect(failureReason(Object.assign(new TypeError(SECRET_TEXT), { cause: { code: "ENOTFOUND" } }))).toBe("ENOTFOUND");
  });

  it("falls back to a fixed phrase, never the text, for anything else", () => {
    for (const error of [new Error(SECRET_TEXT), SECRET_TEXT, { code: "rate_limit_exceeded" }, null, undefined]) {
      expect(failureReason(error)).toBe("request failed");
    }
  });
});
