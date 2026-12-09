import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";

/*
 * The cap end to end, through notify(): after the day's 50 pushes below
 * priority 3 the next alert sends "Push paused until tomorrow (UTC)" in its
 * place, later ones send nothing, and an alert at priority 3 or above still
 * pushes. Here the database answers only the push settings (the owner set
 * turn failures and feedback to 2, now) and is down for everything else, so
 * every other step takes its fallback (unrecorded, unclaimed, the in-process
 * count): the case push exists for.
 */

const mockQuery = jest.fn<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>>();
jest.unstable_mockModule("../../../src/shared/db.js", () => ({
  getDb: () => ({ query: mockQuery }),
}));

const { notify } = await import("../../../src/alerts/notify.js");
const { DAILY_PUSH_CAP, resetPushMemory } = await import("../../../src/alerts/pushDays.js");
const { resetPushSettingsCache } = await import("../../../src/alerts/pushSettings.js");

const OVERRIDES = ["story_turn_failed", "feedback_received"].map((kind) => ({
  kind,
  enabled: true,
  priority: 2,
  delivery: "now",
  updated_at: new Date("2026-12-08T09:00:00Z"),
}));

let fetchMock: jest.SpiedFunction<typeof fetch>;

function titlesPushed(): string[] {
  return fetchMock.mock.calls.map((call) => JSON.parse(String(call[1]?.body)).title as string);
}

beforeEach(() => {
  process.env.NTFY_TOPIC = "chosenpath-cap-test";
  mockQuery.mockImplementation(async (sql) => {
    if (sql.includes("FROM alert_push_settings")) return { rows: OVERRIDES };
    throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" });
  });
  resetPushMemory();
  resetPushSettingsCache();
  fetchMock = jest.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("", { status: 200 }));
  for (const method of ["log", "warn", "error"] as const) {
    jest.spyOn(console, method).mockImplementation(() => undefined);
  }
});

afterEach(() => {
  jest.restoreAllMocks();
  delete process.env.NTFY_TOPIC;
});

const turnFailed = (n: number) =>
  notify({ kind: "story_turn_failed", title: "Story turns failing", message: `Turn failure ${n}.` });

describe("the daily cap", () => {
  it("sends the pause message once past 50, then nothing, and a crash alert at 4 still pushes", async () => {
    for (let n = 1; n <= DAILY_PUSH_CAP + 3; n++) await turnFailed(n);
    await notify({ kind: "process_crash", title: "Server crashed", message: "uncaughtException: TypeError." });

    const titles = titlesPushed();
    expect(titles.slice(0, DAILY_PUSH_CAP)).toEqual(Array.from({ length: DAILY_PUSH_CAP }, () => "Story turns failing"));
    expect(titles.slice(DAILY_PUSH_CAP)).toEqual(["Push paused until tomorrow (UTC)", "Server crashed"]);
  });

  it("holds a public kind to its own cap without pausing the rest", async () => {
    for (let n = 1; n <= 15; n++) {
      await notify({
        kind: "feedback_received",
        title: "New feedback: issue",
        message: "No rating",
        push: { type: "issue", rating: null },
      });
    }
    await turnFailed(1);

    const titles = titlesPushed();
    expect(titles.filter((title) => title === "New feedback: issue")).toHaveLength(10);
    expect(titles).not.toContain("Push paused until tomorrow (UTC)");
    expect(titles.at(-1)).toBe("Story turns failing");
  });
});
