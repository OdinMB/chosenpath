import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { AlertInput } from "../../../src/alerts/notify.js";

/*
 * A push carries only its kind's template: for every kind, an alert whose
 * stored title and message hold submitted text, an email address, a client
 * IP and a log line pushes none of them, nor does the day's bundle it is
 * counted into. The database answers the settings (every kind now, or every
 * kind bundled), takes the bundle's counts, and is down for the rest.
 */

const DIRTY = [
  "ottoline.brandvik@example.org",
  "203.0.113.77",
  "the lamp at Skjervoy went dark for me",
  "Error: connect ECONNREFUSED 10.0.0.5:5432 at TCPConnectWrap.afterConnect",
];
const DIRTY_TEXT = DIRTY.join(" | ");

const mockQuery = jest.fn<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>>();
jest.unstable_mockModule("../../../src/shared/db.js", () => ({
  getDb: () => ({ query: mockQuery }),
}));

const { notify } = await import("../../../src/alerts/notify.js");
const { ALERT_KIND_IDS } = await import("../../../src/alerts/alertKinds.js");
const { bundlePush } = await import("../../../src/alerts/alertBundle.js");
const { resetPushMemory } = await import("../../../src/alerts/pushDays.js");
const { resetPushSettingsCache } = await import("../../../src/alerts/pushSettings.js");

/** One alert of every kind, its stored text full of what must never reach a push. */
const EVERY_KIND: AlertInput[] = [
  { kind: "process_crash", title: DIRTY_TEXT, message: DIRTY_TEXT },
  { kind: "content_filter_unavailable", title: DIRTY_TEXT, message: DIRTY_TEXT },
  { kind: "spend_ceiling_reached", title: DIRTY_TEXT, message: DIRTY_TEXT, push: { bucket: "anonymous", ceilingUsd: 20 } },
  {
    kind: "spend_ceiling_near",
    title: DIRTY_TEXT,
    message: DIRTY_TEXT,
    push: { bucket: "account", spentUsd: 16.5, ceilingUsd: 20 },
  },
  { kind: "story_turn_failed", title: DIRTY_TEXT, message: DIRTY_TEXT },
  { kind: "image_generation_failed", title: DIRTY_TEXT, message: DIRTY_TEXT },
  { kind: "feedback_received", title: DIRTY_TEXT, message: DIRTY_TEXT, push: { type: "issue", rating: "negative" } },
  { kind: "account_created", title: DIRTY_TEXT, message: DIRTY_TEXT },
  { kind: "newsletter_signup", title: DIRTY_TEXT, message: DIRTY_TEXT },
  { kind: "several_stories_started", title: DIRTY_TEXT, message: DIRTY_TEXT, push: { count: 4 } },
];

let fetchMock: jest.SpiedFunction<typeof fetch>;
let bundleRows: { kind: string; name: string; count: number; priority: number }[];

function answer(delivery: "now" | "bundled"): void {
  mockQuery.mockImplementation(async (sql, params = []) => {
    if (sql.includes("FROM alert_push_settings")) {
      const rows = ALERT_KIND_IDS.map((kind) => ({ kind, enabled: true, priority: 2, delivery, updated_at: new Date() }));
      return { rows };
    }
    if (sql.includes("INSERT INTO owner_alerts")) return { rows: [{ id: "alert-1" }] };
    if (sql.includes("DELETE FROM owner_alerts")) return { rows: [] };
    if (sql.includes("INSERT INTO alert_bundle_counts")) {
      bundleRows.push({ kind: params[1] as string, name: params[2] as string, count: 1, priority: params[3] as number });
      return { rows: [] };
    }
    if (sql.includes("INSERT INTO alert_push_days (day, bundle_changed_at)")) return { rows: [] };
    throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" });
  });
}

beforeEach(() => {
  process.env.NTFY_TOPIC = "chosenpath-template-test";
  bundleRows = [];
  resetPushMemory();
  resetPushSettingsCache();
  fetchMock = jest.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("", { status: 200 }));
  for (const method of ["log", "warn", "error"] as const) {
    jest.spyOn(console, method).mockImplementation(() => undefined);
  }
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env.NTFY_TOPIC = "";
});

function expectClean(text: string): void {
  for (const dirty of DIRTY) expect(text).not.toContain(dirty);
  // Not even a fragment: the address, the IP or the log line's error code
  expect(text).not.toMatch(/@example\.org|203\.0\.113|ECONNREFUSED|Skjervoy/);
}

it("covers every catalogued kind", () => {
  expect(EVERY_KIND.map((alert) => alert.kind).sort()).toEqual([...ALERT_KIND_IDS].sort());
});

describe("a push", () => {
  it.each(EVERY_KIND.map((alert) => [alert.kind, alert] as const))(
    "of %s says only its template",
    async (_kind, alert) => {
      answer("now");

      await notify(alert);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expectClean(String(fetchMock.mock.calls[0]?.[1]?.body));
    }
  );
});

describe("the day's bundle", () => {
  it("counts every kind under its label and fixed names only, and says nothing the alerts stored", async () => {
    answer("bundled");

    for (const alert of EVERY_KIND) await notify(alert);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(bundleRows).toHaveLength(ALERT_KIND_IDS.length);
    const push = bundlePush("2026-12-09", bundleRows);
    expect(push).not.toBeNull();
    expectClean(`${push!.title} ${push!.message}`);
    expect(push!.message).toContain("New feedback: 1 (issue 1)");
  });
});
