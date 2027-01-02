import { readFileSync } from "fs";
import { join } from "path";
import { reportedPath } from "../../../../src/shared/siteStats/reportedPath";

const sitemap = readFileSync(
  join(__dirname, "../../../../public/sitemap.xml"),
  "utf8"
);
const publicPaths = [
  ...sitemap.matchAll(/<loc>\s*https:\/\/chosenpath\.ai([^<\s]*)\s*<\/loc>/g),
].map(([, path]) => path);

describe("reportedPath", () => {
  it("reports every page in the sitemap under its own address", () => {
    expect(publicPaths.length).toBeGreaterThan(10);
    expect(publicPaths.filter((path) => reportedPath(path) !== path)).toEqual([]);
  });

  it.each([
    ["/game/AB12CD", "/game/…"],
    ["/GAME/AB12CD/", "/game/…"],
    [
      "/templates/0b9e4a52-7a0e-4f0e-9d3a-0c7c5a1f2b3d/configure",
      "/templates/…/configure",
    ],
    ["/users/my-worlds/0b9e4a52-7a0e-4f0e-9d3a-0c7c5a1f2b3d", "/users/my-worlds/…"],
  ])("hides the code or id in %s", (path, expected) => {
    expect(reportedPath(path)).toBe(expected);
  });

  it.each([
    "/admin",
    "/admin/stories",
    "/admin/templates/0b9e4a52",
    "/AB12CD",
    "/game/AB12CD/extra",
    "/templates/0b9e4a52",
    "/users/someone",
  ])("reports nothing for %s", (path) => {
    expect(reportedPath(path)).toBeNull();
  });

  it("treats capitals and a trailing slash as the router does", () => {
    expect(reportedPath("/Library/")).toBe("/library");
  });
});
