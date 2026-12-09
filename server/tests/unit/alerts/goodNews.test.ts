import { beforeEach, describe, expect, it, jest } from "@jest/globals";

/*
 * Signs of use: one statement counts an event and claims a milestone under its
 * unique key, so the first few are early pings, then only milestones, each
 * once, and two processes crossing a milestone together fire it once. A new
 * total starts from the record where there is one (real users only), so an
 * older site doesn't start again at #1.
 *
 * The database here plays the two tables by the statement's rules: the total
 * rises by one per call, and a milestone already in the milestones table is
 * not returned again.
 */

const mockQuery = jest.fn<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>>();
jest.unstable_mockModule("../../../src/shared/db.js", () => ({
  getDb: () => ({ query: mockQuery }),
}));

const { countGoodNews, highlightKey, highlightText, MILESTONES } = await import("../../../src/alerts/goodNews.js");

let totals: Map<string, number>;
let reached: Set<string>;
let onRecord: number;

beforeEach(() => {
  totals = new Map();
  reached = new Set();
  onRecord = 1;
  mockQuery.mockReset();
  mockQuery.mockImplementation(async (sql, params = []) => {
    const kind = params[0] as string;
    if (sql.startsWith("SELECT 1 FROM alert_good_news")) return { rows: totals.has(kind) ? [{ "?column?": 1 }] : [] };
    if (sql.includes("COUNT(*)::int AS n")) return { rows: [{ n: onRecord }] };
    if (sql.includes("WITH counted")) {
      const total = totals.has(kind) ? totals.get(kind)! + 1 : (params[1] as number);
      totals.set(kind, total);
      const milestones = params[2] as number[];
      let milestone: number | null = null;
      if (milestones.includes(total) && !reached.has(`${kind}:${total}`)) {
        reached.add(`${kind}:${total}`);
        milestone = total;
      }
      return { rows: [{ total, milestone }] };
    }
    throw new Error(`unexpected query: ${sql}`);
  });
});

async function countTimes(kind: "account_created" | "newsletter_signup", times: number) {
  const results = [];
  for (let i = 0; i < times; i++) results.push(await countGoodNews(kind));
  return results;
}

describe("countGoodNews", () => {
  it("pings the first 10 one by one, then only the milestones, each once", async () => {
    const results = await countTimes("newsletter_signup", 120);

    expect(results.slice(0, 10)).toEqual(Array.from({ length: 10 }, (_, i) => ({ type: "ping", number: i + 1 })));
    const later = results.slice(10).filter((result) => result !== null);
    expect(later).toEqual([
      { type: "milestone", number: 25 },
      { type: "milestone", number: 50 },
      { type: "milestone", number: 100 },
    ]);
  });

  it("starts a new total from the accounts on record, excluding admins, so the next one is not #1", async () => {
    onRecord = 40;

    expect(await countGoodNews("account_created")).toBeNull();
    const seed = mockQuery.mock.calls.find(([sql]) => sql.includes("COUNT(*)::int AS n"));
    expect(seed?.[0]).toMatch(/FROM users WHERE role_id <> 'role_admin'/);
    expect(totals.get("account_created")).toBe(40);
  });

  it("starts a kind with no record of its own at 1, without counting anything", async () => {
    expect(await countGoodNews("newsletter_signup")).toEqual({ type: "ping", number: 1 });
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes("COUNT(*)"))).toBe(false);
  });

  it("fires a milestone once when two processes reach it together", async () => {
    totals.set("account_created", 23);

    const results = await Promise.all([1, 2, 3].map(() => countGoodNews("account_created")));

    expect(results.filter((result) => result?.type === "milestone")).toEqual([{ type: "milestone", number: 25 }]);
    // A milestone another process already claimed is not fired again
    totals.set("account_created", 49);
    reached.add("account_created:50");
    expect(await countGoodNews("account_created")).toBeNull();
  });

  it("says nothing for a kind that is no sign of use, without asking the database", async () => {
    expect(await countGoodNews("story_turn_failed")).toBeNull();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("lists the milestones in rising order", () => {
    expect([...MILESTONES].sort((a, b) => a - b)).toEqual(MILESTONES);
    expect(MILESTONES.slice(0, 3)).toEqual([25, 50, 100]);
  });
});

describe("a highlight's text and key", () => {
  const base = { title: "New account", message: "Someone created an account." };

  it("numbers an early ping and names a milestone's total", () => {
    expect(highlightText("account_created", { type: "ping", number: 3 }, base)).toEqual({
      title: "New account (#3)",
      message: "Someone created an account.",
    });
    expect(highlightText("account_created", { type: "milestone", number: 1000 }, base)).toEqual({
      title: "Milestone: 1,000 accounts",
      message: "Chosen Path has reached 1,000 accounts.",
    });
  });

  it("gives each highlight its own repeat key", () => {
    expect(highlightKey("account_created", { type: "ping", number: 3 })).toBe("account_created:ping:3");
    expect(highlightKey("account_created", { type: "milestone", number: 25 })).toBe("account_created:milestone:25");
  });
});
