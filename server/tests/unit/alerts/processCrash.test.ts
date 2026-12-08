import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { AlertInput } from "../../../src/alerts/notify.js";

/*
 * A crash (an uncaught exception or an unhandled rejection) raises the
 * process_crash alert, waits for it at most 3 s, and exits with 1 so Render
 * restarts the instance. The alert names the error's class, never its text.
 */

const notify = jest.fn<(input: AlertInput) => Promise<void>>();
jest.unstable_mockModule("../../../src/alerts/notify.js", () => ({ notify }));

const { CRASH_EXIT_WAIT_MS, crashAlert, handleCrash, resetCrashState } = await import(
  "../../../src/alerts/processCrash.js"
);

const PERSONAL_TEXT = "duplicate key for reader@example.org (192.0.2.44)";

beforeEach(() => {
  resetCrashState();
  jest.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  notify.mockReset();
});

describe("crashAlert", () => {
  it("names the handler, the error's class and its code, never its message", () => {
    const error = Object.assign(new TypeError(PERSONAL_TEXT), { code: "ERR_INVALID_ARG_TYPE" });

    const alert = crashAlert("uncaughtException", error);

    expect(alert).toMatchObject({ kind: "process_crash", repeatKey: "process-crash" });
    expect(alert.message).toContain("uncaughtException: TypeError (ERR_INVALID_ARG_TYPE)");
    expect(JSON.stringify(alert)).not.toContain("reader@example.org");
    expect(JSON.stringify(alert)).not.toContain("192.0.2.44");
  });

  it("names a rejection that is no Error by its type only", () => {
    const alert = crashAlert("unhandledRejection", PERSONAL_TEXT);

    expect(alert.message).toContain("unhandledRejection: string");
    expect(JSON.stringify(alert)).not.toContain("reader@example.org");
  });
});

describe("handleCrash", () => {
  it("raises the alert, then exits with 1 once it is done", async () => {
    notify.mockResolvedValue(undefined);
    const exit = jest.fn<(code: number) => void>();

    await handleCrash("uncaughtException", new Error("boom"), exit);

    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ kind: "process_crash" }));
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("exits after the bounded wait when the alert hangs", async () => {
    jest.useFakeTimers();
    notify.mockImplementation(() => new Promise(() => undefined));
    const exit = jest.fn<(code: number) => void>();

    const handled = handleCrash("unhandledRejection", new Error("boom"), exit);
    await jest.advanceTimersByTimeAsync(CRASH_EXIT_WAIT_MS - 1);
    expect(exit).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    await handled;

    expect(exit).toHaveBeenCalledWith(1);
  });

  it("exits at once on a second crash while the first is handled", async () => {
    notify.mockImplementation(() => new Promise(() => undefined));
    const exit = jest.fn<(code: number) => void>();

    void handleCrash("uncaughtException", new Error("first"), exit);
    await handleCrash("uncaughtException", new Error("second"), exit);

    expect(exit).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
