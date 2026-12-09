import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { PublicUser } from "core/types/user.js";
import { sendThrough, type RouterRequestOptions } from "../../helpers/routerRequests.js";

/*
 * The Notices page's API is for admins only: every route under
 * /admin/notices, the push settings included, refuses anyone else before it
 * reads or writes anything. Nothing it answers or logs holds the ntfy topic or
 * token.
 */

const TOPIC = "chosenpath-route-topic-k2v9";
const TOKEN = "tk_route-token-p4m1";

const mockQuery = jest.fn<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>>();
jest.unstable_mockModule("../../../src/shared/db.js", () => ({
  getDb: () => ({ query: mockQuery }),
}));

const verifyToken = jest.fn<(session: string) => Promise<PublicUser | null>>();
jest.unstable_mockModule("../../../src/users/userService.js", () => ({ verifyToken }));

const { default: router } = await import("../../../src/alerts/adminNoticeRoutes.js");
const { resetPushSettingsCache } = await import("../../../src/alerts/pushSettings.js");

function account(id: string, roleId: string): PublicUser {
  return { id, username: id, email: `${id}@example.org`, roleId, createdAt: 0, lastLoginAt: null, permissions: [] };
}

const ADMIN = account("admin-1", "role_admin");
const PLAYER = account("player-1", "role_user");
const WORLDBUILDER = account("builder-1", "role_worldbuilder");
const ACCOUNTS = [ADMIN, PLAYER, WORLDBUILDER];
const sessionOf = (caller: PublicUser) => `session-of-${caller.id}`;

type Method = "GET" | "POST" | "PUT";

/** Sends a request through the router as the app would, with the caller's session cookie. */
const send = (method: Method, url: string, options: RouterRequestOptions = {}) =>
  sendThrough(router, method, url, options);

/** Every route the router holds, with its parameters filled in: a new route is covered the day it is added. */
function everyRoute(): [Method, string][] {
  const routes: [Method, string][] = [];
  for (const layer of router.stack) {
    const route = layer.route as { path: string; methods: Record<string, boolean> } | undefined;
    if (!route) continue;
    const url = route.path.replace(":id", "alert-1").replace(":kind", "story_turn_failed");
    for (const method of Object.keys(route.methods)) routes.push([method.toUpperCase() as Method, url]);
  }
  return routes;
}

function answerQueries(): void {
  mockQuery.mockImplementation(async (sql) => {
    if (sql.includes("COUNT(*)")) return { rows: [{ unseen: 0, unseen_critical: 0 }] };
    if (sql.includes("FROM alert_push_settings")) return { rows: [] };
    if (sql.includes("INSERT INTO alert_push_settings")) {
      return { rows: [{ kind: "story_turn_failed", enabled: false, priority: 2, delivery: "now", updated_at: new Date("2026-12-08T10:00:00Z") }] };
    }
    if (sql.includes("SELECT last_failure_at")) {
      return { rows: [{ last_failure_at: new Date("2026-12-08T09:00:00Z"), last_failure: "HTTP 401" }] };
    }
    if (sql.includes("SET seen_at = now()")) return { rows: [], rowCount: 0 };
    return { rows: [] };
  });
}

let logged: string[];
let fetchMock: jest.SpiedFunction<typeof fetch>;

beforeEach(() => {
  process.env.NTFY_TOPIC = TOPIC;
  process.env.NTFY_TOKEN = TOKEN;
  resetPushSettingsCache();
  answerQueries();
  verifyToken.mockImplementation(async (session) => ACCOUNTS.find((caller) => sessionOf(caller) === session) ?? null);
  fetchMock = jest
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response(`unauthorized for ${TOPIC} with ${TOKEN}`, { status: 401 }));
  logged = [];
  for (const method of ["log", "warn", "error"] as const) {
    jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
  }
});

afterEach(() => {
  jest.restoreAllMocks();
  mockQuery.mockReset();
  verifyToken.mockReset();
  delete process.env.NTFY_TOPIC;
  delete process.env.NTFY_TOKEN;
});

describe("who may use the Notices API", () => {
  const REFUSED: [string, string | undefined, number][] = [
    ["nobody signed in", undefined, 401],
    ["an expired session", "expired-session", 401],
    ["a signed-in user", sessionOf(PLAYER), 403],
    ["a worldbuilder", sessionOf(WORLDBUILDER), 403],
  ];

  it("covers the inbox and the push settings", () => {
    const urls = everyRoute().map(([method, url]) => `${method} ${url}`);
    expect(urls).toEqual(
      expect.arrayContaining([
        "GET /admin/notices",
        "GET /admin/notices/count",
        "POST /admin/notices/seen",
        "POST /admin/notices/alert-1/seen",
        "GET /admin/notices/push",
        "PUT /admin/notices/push/kinds/story_turn_failed",
        "POST /admin/notices/push/test",
      ])
    );
  });

  describe.each(everyRoute())("%s %s", (method, url) => {
    it.each(REFUSED)("refuses %s before touching anything", async (_who, session, status) => {
      const answer = await send(method, url, { session, body: { enabled: false, priority: 2, delivery: "now" } });

      expect(answer.statusCode).toBe(status);
      expect(answer.body.data).toBeUndefined();
      expect(mockQuery).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("answers an admin, uncached", async () => {
      const answer = await send(method, url, { session: sessionOf(ADMIN), body: { enabled: false, priority: 2, delivery: "now" } });

      expect([200, 404]).toContain(answer.statusCode);
      expect(answer.headers["cache-control"]).toBe("private, no-store");
    });
  });
});

describe("the push settings", () => {
  it("say whether push is configured, never the topic or the token, in an answer or a log line", async () => {
    const status = await send("GET", "/admin/notices/push", { session: sessionOf(ADMIN) });
    const saved = await send("PUT", "/admin/notices/push/kinds/story_turn_failed", {
      session: sessionOf(ADMIN),
      body: { enabled: false, priority: 2, delivery: "now" },
    });
    const test = await send("POST", "/admin/notices/push/test", { session: sessionOf(ADMIN) });

    expect(status.statusCode).toBe(200);
    expect(status.body.data).toMatchObject({ configured: true, cap: { sent: 0, limit: 50 }, lastFailure: { reason: "HTTP 401" } });
    expect(saved.body.data).toMatchObject({ kind: "story_turn_failed", enabled: false, priority: 2, isDefault: false });
    expect(test.body.data).toEqual({ ok: false, reason: "HTTP 401" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const answer of [status, saved, test]) {
      expect(JSON.stringify(answer.body)).not.toContain(TOPIC);
      expect(JSON.stringify(answer.body)).not.toContain(TOKEN);
    }
    expect(logged.join("\n")).not.toContain(TOPIC);
    expect(logged.join("\n")).not.toContain(TOKEN);
  });

  it("refuses the test push with 400 while no topic is set", async () => {
    delete process.env.NTFY_TOPIC;

    const answer = await send("POST", "/admin/notices/push/test", { session: sessionOf(ADMIN) });

    expect(answer.statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 404 for a kind outside the catalog and 400 for a setting out of range, saving nothing", async () => {
    const unknown = await send("PUT", "/admin/notices/push/kinds/no_such_kind", {
      session: sessionOf(ADMIN),
      body: { enabled: true, priority: 3, delivery: "now" },
    });
    const outOfRange = await send("PUT", "/admin/notices/push/kinds/story_turn_failed", {
      session: sessionOf(ADMIN),
      body: { enabled: true, priority: 9, delivery: "now" },
    });

    expect(unknown.statusCode).toBe(404);
    expect(outOfRange.statusCode).toBe(400);
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes("INSERT INTO alert_push_settings"))).toBe(false);
  });

  it.each(["feedback_received", "account_created", "newsletter_signup", "several_stories_started"])(
    "refuses a priority above 2 for %s, which the public can raise, saving nothing",
    async (kind) => {
      const answer = await send("PUT", `/admin/notices/push/kinds/${kind}`, {
        session: sessionOf(ADMIN),
        body: { enabled: true, priority: 3, delivery: "now" },
      });

      expect(answer.statusCode).toBe(400);
      expect(String(answer.body.message ?? answer.body.error ?? JSON.stringify(answer.body))).toMatch(/priority 2 at most/);
      expect(mockQuery.mock.calls.some(([sql]) => sql.includes("INSERT INTO alert_push_settings"))).toBe(false);
    }
  );

  it("refuses bundling above priority 2, saving nothing", async () => {
    const answer = await send("PUT", "/admin/notices/push/kinds/story_turn_failed", {
      session: sessionOf(ADMIN),
      body: { enabled: true, priority: 3, delivery: "bundled" },
    });

    expect(answer.statusCode).toBe(400);
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes("INSERT INTO alert_push_settings"))).toBe(false);
  });
});

describe("the inbox", () => {
  it("answers 404 when marking an unknown alert seen", async () => {
    const answer = await send("POST", "/admin/notices/no-such-alert/seen", { session: sessionOf(ADMIN) });

    expect(answer.statusCode).toBe(404);
  });

  it("lists only the unseen alerts when asked", async () => {
    await send("GET", "/admin/notices?show=unseen", { session: sessionOf(ADMIN) });

    const list = mockQuery.mock.calls.find(([sql]) => sql.includes("ORDER BY last_occurred_at"));
    expect(list?.[0]).toMatch(/WHERE seen_at IS NULL/);
  });
});
