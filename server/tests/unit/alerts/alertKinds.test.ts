import { describe, expect, it } from "@jest/globals";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  ALERT_KIND_IDS,
  isAlertKind,
  isPublicKind,
  kindDailyCap,
  kindDefault,
  kindEntry,
  kindMaxPriority,
} from "../../../src/alerts/alertKinds.js";
import { DAILY_PUSH_CAP } from "../../../src/alerts/pushDays.js";

/*
 * The kind catalog: the owner's defaults (problems on at 4, signs of use on
 * at 2), the recipe's rules on delivery, every kind the public can raise held
 * to its own cap inside the shared one and to priority 2 at most, and every
 * kind still with a caller, the other direction of the type check that makes
 * every caller name a catalogued kind.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, "../../../src");
const CATALOG = path.join(SRC, "alerts", "alertKinds.ts");

describe("push defaults", () => {
  it("start every kind on: problems at 4, signs of use at 2 (the owner's decision of 2026-12-08)", () => {
    for (const kind of ALERT_KIND_IDS) {
      const setting = kindDefault(kind);
      expect(setting.enabled).toBe(true);
      expect(setting.priority).toBe(kindEntry(kind).goodNews ? 2 : 4);
    }
  });

  it("push problems now, and bundle the signs of use between their early pings and milestones", () => {
    for (const kind of ALERT_KIND_IDS) {
      expect(kindDefault(kind).delivery).toBe(kindEntry(kind).goodNews ? "bundled" : "now");
    }
  });

  it("never bundle above priority 2", () => {
    for (const kind of ALERT_KIND_IDS) {
      const setting = kindDefault(kind);
      if (setting.delivery === "bundled") expect(setting.priority).toBeLessThanOrEqual(2);
    }
  });

  it("recognizes only catalogued kinds", () => {
    expect(isAlertKind(ALERT_KIND_IDS[0])).toBe(true);
    expect(isAlertKind("not_a_kind")).toBe(false);
    expect(isAlertKind("toString")).toBe(false);
    expect(isAlertKind(42)).toBe(false);
  });
});

describe("kinds the public can raise", () => {
  const capped = ALERT_KIND_IDS.filter((kind) => kindDailyCap(kind) !== null);

  it("are the signs of use, each held to its own cap below the shared one, so they can't use up the day", () => {
    expect(capped.length).toBeGreaterThan(0);
    for (const kind of ALERT_KIND_IDS) {
      if (kindEntry(kind).severity === "info") expect(kindDailyCap(kind)).not.toBeNull();
    }
    for (const kind of capped) {
      expect(kindDailyCap(kind)).toBeGreaterThan(0);
      expect(kindDailyCap(kind)!).toBeLessThan(DAILY_PUSH_CAP);
    }
    // Together they leave room for the problems
    expect(capped.reduce((sum, kind) => sum + kindDailyCap(kind)!, 0)).toBeLessThan(DAILY_PUSH_CAP * 2);
  });

  it("never push louder than 2, by default or at most", () => {
    for (const kind of capped) {
      expect(isPublicKind(kind)).toBe(true);
      expect(kindMaxPriority(kind)).toBe(2);
      expect(kindDefault(kind).priority).toBeLessThanOrEqual(2);
    }
  });

  it("has no own cap for an unknown kind", () => {
    expect(kindDailyCap("not_a_kind")).toBeNull();
  });
});

function sourceFiles(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".ts") && !name.split(path.sep).includes("evals"))
    .map((name) => path.join(dir, name))
    .filter((file) => file !== CATALOG);
}

describe("every catalogued kind has a caller", () => {
  const sources = sourceFiles(SRC).map((file) => fs.readFileSync(file, "utf8"));
  // An alert's input names its kind as `kind: "<kind>"`
  const raised = (kind: string) => sources.some((source) => source.includes(`kind: "${kind}"`));

  it("scans the source: finds a known caller, skips the catalog, and finds no made-up kind", () => {
    expect(sources.length).toBeGreaterThan(50);
    expect(fs.readFileSync(path.join(SRC, "alerts", "processCrash.ts"), "utf8")).toContain('kind: "process_crash"');
    expect(sources).not.toContain(fs.readFileSync(CATALOG, "utf8"));
    expect(raised("no_such_alert_kind")).toBe(false);
  });

  it.each(ALERT_KIND_IDS.map((kind) => [kind]))("%s appears as a literal outside the catalog", (kind) => {
    expect(raised(kind)).toBe(true);
  });
});
