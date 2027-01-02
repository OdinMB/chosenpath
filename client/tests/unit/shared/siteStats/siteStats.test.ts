import { createSiteStats } from "../../../../src/shared/siteStats/createSiteStats";
import { reportedPath } from "../../../../src/shared/siteStats/reportedPath";

// Jest has no DOM: a window with only what the module reads
function fakeWindow(
  href: string,
  { referrer = "", dnt = null as string | null, webdriver = false } = {}
) {
  const sent: { url: URL; init: RequestInit }[] = [];
  const win = {
    location: new URL(href),
    document: { referrer, title: "A private title" },
    navigator: { doNotTrack: dnt, webdriver },
    history: {
      pushState(_state: unknown, _unused: string, url: string) {
        win.location = new URL(url, win.location.href);
      },
    },
    addEventListener() {},
    fetch(url: string, init: RequestInit) {
      sent.push({ url: new URL(url), init });
      return Promise.resolve({});
    },
  };
  const stats = createSiteStats(
    { code: "public-code", hostname: "chosenpath.ai", reportedPath },
    win as unknown as Window & typeof globalThis
  );
  return { stats, win, sent };
}

const reported = (request: { url: URL }) => request.url.searchParams.get("url");

describe("visitor statistics", () => {
  it("sends the address without its fragment and with campaign parameters only", () => {
    const { stats, sent } = fakeWindow(
      "https://chosenpath.ai/setup?prompt=my+own+premise&utm_source=news#part"
    );
    stats.start();

    expect(sent.map(reported)).toEqual(["https://chosenpath.ai/setup?utm_source=news"]);
    expect(sent[0].url.href).not.toMatch(/premise|private/);
  });

  it("sends another site as referrer without its query, and its own pages not at all", () => {
    const other = fakeWindow("https://chosenpath.ai/", {
      referrer: "https://other.example/post?user=7",
    });
    other.stats.start();
    const own = fakeWindow("https://chosenpath.ai/", {
      referrer: "https://chosenpath.ai/game/AB12CD",
    });
    own.stats.start();

    expect(other.sent[0].url.searchParams.get("ref")).toBe("https://other.example/post");
    expect(own.sent[0].url.searchParams.get("ref")).toBe("");
  });

  it("never sends a seat's code or a World's id, in page views and events", () => {
    const { stats, win, sent } = fakeWindow("https://chosenpath.ai/game/AB12CD");
    stats.start();
    win.history.pushState(null, "", "/templates/secret-world/configure");
    stats.event("Story started", { kind: "World", players: 2 });
    win.history.pushState(null, "", "/admin/stories");
    stats.event("Anything");

    expect(sent).toHaveLength(3);
    expect(decodeURIComponent(JSON.stringify(sent))).not.toMatch(
      /ab12cd|secret-world|admin/i
    );
  });

  it.each([
    ["Do Not Track", "https://chosenpath.ai/", { dnt: "1" }],
    ["another host", "http://localhost:5173/", {}],
    ["an automated browser", "https://chosenpath.ai/", { webdriver: true }],
  ])("sends nothing for %s", (_case, href, options) => {
    const { stats, win, sent } = fakeWindow(href, options);
    stats.start();
    stats.event("Donate click", { place: "footer button" });
    win.history.pushState(null, "", "/library");

    expect(sent).toEqual([]);
  });
});
