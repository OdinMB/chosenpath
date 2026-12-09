import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";

/*
 * The daily push cap: 50 pushes a UTC day, counted in the database so it
 * survives a crash loop's restarts; alerts at priority 3 and above count but are
 * never turned away; a kind the public can raise is held to its own smaller cap; the
 * first alert the full cap turns away sends one "paused" message. While the
 * database can't answer, each process counts by the same rules.
 */

const mockQuery = jest.fn<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>>();
jest.unstable_mockModule("../../../src/shared/db.js", () => ({
  getDb: () => ({ query: mockQuery }),
}));

const { claimPushPause, DAILY_PUSH_CAP, readPushDay, recordPushFailure, resetPushMemory, takePushSlot } =
  await import("../../../src/alerts/pushDays.js");
const { kindDailyCap } = await import("../../../src/alerts/alertKinds.js");

const NOW = new Date("2026-12-08T15:00:00Z");
const NEXT_DAY = new Date("2026-12-09T00:00:01Z");
const WARNING = { exempt: false, kind: "story_turn_failed" };
const LOUD = { exempt: true, kind: "process_crash" };
const FEEDBACK = { exempt: false, kind: "feedback_received" };

beforeEach(() => {
  mockQuery.mockReset();
  resetPushMemory();
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("takePushSlot against the database", () => {
  it("creates the day's row, then takes a slot with one conditional update carrying the caps", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ sent: 1 }] });

    expect(await takePushSlot(NOW, FEEDBACK)).toBe(true);

    const [insert, update] = mockQuery.mock.calls;
    expect(insert?.[0]).toMatch(/INSERT INTO alert_push_days \(day\) VALUES \(\$1\) ON CONFLICT \(day\) DO NOTHING/);
    expect(insert?.[1]).toEqual(["2026-12-08"]);
    expect(update?.[0]).toMatch(/UPDATE alert_push_days/);
    expect(update?.[0]).toMatch(/\$3::boolean\s+OR \(sent < \$4::int AND COALESCE\(\(kind_sent ->> \$2::text\)::int, 0\) < \$5::int\)/);
    expect(update?.[1]).toEqual(["2026-12-08", "feedback_received", false, DAILY_PUSH_CAP, kindDailyCap("feedback_received")]);
  });

  it("holds a kind without its own cap to the shared one, and says a push at priority 3 or above may pass it", async () => {
    mockQuery.mockResolvedValue({ rows: [{ sent: 51 }] });

    await takePushSlot(NOW, LOUD);

    const update = mockQuery.mock.calls.find(([sql]) => sql.startsWith("UPDATE"));
    expect(update?.[1]).toEqual(["2026-12-08", "process_crash", true, DAILY_PUSH_CAP, DAILY_PUSH_CAP]);
  });

  it("is refused when the update takes no row", async () => {
    mockQuery.mockResolvedValue({ rows: [] });

    expect(await takePushSlot(NOW, WARNING)).toBe(false);
  });
});

describe("the cap while the database can't answer", () => {
  beforeEach(() => {
    mockQuery.mockRejectedValue(new Error("connect ECONNREFUSED"));
  });

  async function take(times: number, request: { exempt: boolean; kind: string }, now = NOW): Promise<boolean[]> {
    const results: boolean[] = [];
    for (let i = 0; i < times; i++) results.push(await takePushSlot(now, request));
    return results;
  }

  it("lets 50 pushes through a day, then turns the rest away", async () => {
    const results = await take(DAILY_PUSH_CAP + 3, WARNING);

    expect(results.filter(Boolean)).toHaveLength(DAILY_PUSH_CAP);
    expect(results.slice(-3)).toEqual([false, false, false]);
  });

  it("still lets a push at priority 3 or above through past the cap", async () => {
    await take(DAILY_PUSH_CAP, WARNING);

    expect(await takePushSlot(NOW, WARNING)).toBe(false);
    expect(await takePushSlot(NOW, LOUD)).toBe(true);
    expect(await takePushSlot(NOW, LOUD)).toBe(true);
  });

  it("holds a public kind to its own cap and leaves the rest of the day for other kinds", async () => {
    const cap = kindDailyCap("feedback_received")!;
    const feedback = await take(cap + 5, FEEDBACK);

    expect(feedback.filter(Boolean)).toHaveLength(cap);
    expect((await take(DAILY_PUSH_CAP - cap, WARNING)).every(Boolean)).toBe(true);
    expect(await takePushSlot(NOW, WARNING)).toBe(false);
  });

  it("starts a new count on the next UTC day", async () => {
    await take(DAILY_PUSH_CAP, WARNING);

    expect(await takePushSlot(NEXT_DAY, WARNING)).toBe(true);
  });

  it("sends the pause message once, only once the shared cap is full, never for a kind's own cap", async () => {
    await take(kindDailyCap("feedback_received")!, FEEDBACK);
    expect(await takePushSlot(NOW, FEEDBACK)).toBe(false);
    expect(await claimPushPause(NOW)).toBe(false);

    await take(DAILY_PUSH_CAP, WARNING);
    expect(await claimPushPause(NOW)).toBe(true);
    expect(await claimPushPause(NOW)).toBe(false);
  });
});

describe("the pause message against the database", () => {
  it("is claimed by one conditional update: not sent yet and the cap full", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ day: "2026-12-08" }] }).mockResolvedValueOnce({ rows: [] });

    expect(await claimPushPause(NOW)).toBe(true);
    expect(await claimPushPause(NOW)).toBe(false);
    expect(mockQuery.mock.calls[0]?.[0]).toMatch(/SET pause_sent = TRUE\s+WHERE day = \$1 AND NOT pause_sent AND sent >= \$2::int/);
    expect(mockQuery.mock.calls[0]?.[1]).toEqual(["2026-12-08", DAILY_PUSH_CAP]);
  });
});

describe("failures and the day's count", () => {
  it("keeps a failure's short reason on today's row, and never throws when it can't", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error("down"));

    await recordPushFailure("HTTP 401", NOW);
    await expect(recordPushFailure("timed out", NOW)).resolves.toBeUndefined();

    expect(mockQuery.mock.calls[0]?.[1]).toEqual(["2026-12-08", NOW, "HTTP 401"]);
  });

  it("reads today's count and the newest failure of the week", async () => {
    mockQuery.mockImplementation(async (sql) =>
      sql.includes("SELECT sent")
        ? { rows: [{ sent: 7 }] }
        : { rows: [{ last_failure_at: new Date("2026-12-07T10:00:00Z"), last_failure: "HTTP 429" }] }
    );

    expect(await readPushDay(NOW)).toEqual({
      sent: 7,
      lastFailure: { at: "2026-12-07T10:00:00.000Z", reason: "HTTP 429" },
    });
  });
});
