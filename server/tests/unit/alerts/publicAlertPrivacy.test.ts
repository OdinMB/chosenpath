import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { PublicationStatus } from "core/types/index.js";
import { sendThrough, type RouterAnswer } from "../../helpers/routerRequests.js";

/*
 * What the public can trigger pushes to ntfy, which keeps a message for 12
 * hours and routes Android delivery through Google: so nothing a person sent
 * may reach a push. Each public kind is raised here end to end, from its route
 * through notify() to the request ntfy would get, with distinctive personal
 * data in the request; none of it may appear in the push. The database counts
 * each as its kind's first, an early ping that pushes at once, and is down for
 * everything else, so every other step takes its fallback and still pushes.
 *
 * The cases come from the catalog: a kind with a daily cap is raised by the
 * public, and a new one without a case here fails the first test.
 */

const PERSONAL = {
  email: "ottoline.brandvik@example.org",
  username: "obrandvik",
  password: "Lighthouse!2026x",
  userId: "user-ottoline-7",
  ip: "203.0.113.77",
  comment: "the lamp at Skjervoy went dark for me",
  contact: "+47 912 34 567",
  storyTitle: "The Brandvik Light",
  storyText: "Ottoline climbs the spiral stair",
};

const WORLD_ID = "3b2f5a1c-7d4e-4f60-8a91-0c2d3e4f5a6b";

const mockQuery = jest.fn<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>>();
jest.unstable_mockModule("../../../src/shared/db.js", () => ({
  getDb: () => ({ query: mockQuery }),
}));
jest.unstable_mockModule("../../../src/users/userService.js", () => ({
  createUser: async () => ({ id: PERSONAL.userId, username: PERSONAL.username, email: PERSONAL.email }),
  authenticateUser: jest.fn(),
  logoutUser: jest.fn(),
  updatePassword: jest.fn(),
  refreshTokenPermissions: jest.fn(),
  verifyToken: async (session: string) =>
    session === "session-of-ottoline"
      ? { id: PERSONAL.userId, username: PERSONAL.username, email: PERSONAL.email, roleId: "role_user", permissions: [] }
      : null,
}));
jest.unstable_mockModule("../../../src/stories/userStoryService.js", () => ({
  getStoryFeed: jest.fn(),
  getStoryPlayerByCode: jest.fn(),
}));
jest.unstable_mockModule("../../../src/stories/StoryDbService.js", () => ({
  storyDbService: { assignUserToPlayerSlot: jest.fn(), getStoryPlayerByCode: jest.fn() },
}));
jest.unstable_mockModule("../../../src/feedback/FeedbackService.js", () => ({
  saveFeedback: async () => "feedback-1",
}));
jest.unstable_mockModule("../../../src/newsletter/newsletterService.js", () => ({
  subscribeToNewsletter: async () => ({ success: true, message: "Subscription successful" }),
}));
jest.unstable_mockModule("../../../src/spend/spendLedger.js", () => ({
  isOverCeiling: async () => false,
}));
type Answering = { status: (code: number) => { json: (body: unknown) => void } };
jest.unstable_mockModule("../../../src/stories/StoryCreationService.js", () => ({
  storyCreationService: {
    createStory: jest.fn(),
    // Answers the start as the real creation does (its seventh argument is the response)
    createStoryFromTemplate: async (...args: unknown[]) => {
      (args[6] as Answering).status(200).json({ status: "success" });
      return true;
    },
  },
}));
jest.unstable_mockModule("../../../src/templates/TemplateDbService.js", () => ({
  templateDbService: {
    findTemplateEntryById: async (id: string) =>
      id === WORLD_ID
        ? { id, creatorId: "someone-else", publicationStatus: PublicationStatus.Published, title: "Harbour Lights" }
        : undefined,
  },
}));

const { default: feedbackRoutes } = await import("../../../src/feedback/feedbackRoutes.js");
const { default: userRoutes } = await import("../../../src/users/userRoutes.js");
const { default: newsletterRoutes } = await import("../../../src/newsletter/newsletterRoutes.js");
const { default: storyRoutes } = await import("../../../src/stories/storyRoutes.js");
const { ALERT_KIND_IDS, kindEntry } = await import("../../../src/alerts/alertKinds.js");
const { resetPushMemory } = await import("../../../src/alerts/pushDays.js");
const { resetPushSettingsCache } = await import("../../../src/alerts/pushSettings.js");

/** Each public kind's trigger, sent as a person would send it, with their data in it. */
const PUBLIC_TRIGGERS: Record<string, () => Promise<RouterAnswer>> = {
  feedback_received: () =>
    sendThrough(feedbackRoutes, "POST", "/submit", {
      session: "session-of-ottoline",
      ip: PERSONAL.ip,
      body: {
        type: "beat",
        rating: "positive",
        comment: PERSONAL.comment,
        storyId: "story-9",
        storyTitle: PERSONAL.storyTitle,
        contactInfo: PERSONAL.contact,
        storyText: PERSONAL.storyText,
      },
    }),
  account_created: () =>
    sendThrough(userRoutes, "POST", "/auth/register", {
      ip: PERSONAL.ip,
      body: { email: PERSONAL.email, username: PERSONAL.username, password: PERSONAL.password },
    }),
  newsletter_signup: () =>
    sendThrough(newsletterRoutes, "POST", "/newsletter/subscribe", { ip: PERSONAL.ip, body: { email: PERSONAL.email } }),
  several_stories_started: () =>
    sendThrough(storyRoutes, "POST", "/stories/template", {
      session: "session-of-ottoline",
      ip: PERSONAL.ip,
      body: { templateId: WORLD_ID, generateImages: false, severalStoriesCount: 4 },
    }),
};

let fetchMock: jest.SpiedFunction<typeof fetch>;

/** Waits until ntfy has been called `count` times in all, or gives up after many turns of the event loop. */
async function pushesReach(count: number): Promise<void> {
  for (let turn = 0; turn < 200 && fetchMock.mock.calls.length < count; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

beforeEach(() => {
  process.env.NTFY_TOPIC = "chosenpath-privacy-test";
  // The database counts each as the kind's first (an early ping, which pushes now) and is down for the rest
  mockQuery.mockImplementation(async (sql) => {
    if (sql.includes("FROM alert_good_news WHERE")) return { rows: [] };
    if (sql.includes("COUNT(*)::int AS n")) return { rows: [{ n: 1 }] };
    if (sql.includes("INSERT INTO alert_good_news ")) return { rows: [{ total: 1, milestone: null }] };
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
  process.env.NTFY_TOPIC = "";
});

describe("pushes the public can trigger", () => {
  it("cover every kind with a daily cap, the catalog's mark of a public kind", () => {
    const publicKinds = ALERT_KIND_IDS.filter((kind) => kindEntry(kind).dailyCap !== undefined);

    expect(Object.keys(PUBLIC_TRIGGERS).sort()).toEqual([...publicKinds].sort());
  });

  it.each(Object.keys(PUBLIC_TRIGGERS))("%s pushes, and carries nothing the person sent or who they are", async (kind) => {
    const answer = await PUBLIC_TRIGGERS[kind]!();
    await pushesReach(1);

    expect(answer.statusCode).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0]!;
    const sent = `${String(init?.body)} ${JSON.stringify(init?.headers ?? {})}`;
    for (const personal of Object.values(PERSONAL)) {
      expect(sent).not.toContain(personal);
    }
  });
});
