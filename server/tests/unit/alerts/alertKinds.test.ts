import { describe, expect, it } from "@jest/globals";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  ALERT_KIND_IDS,
  ALERT_KINDS,
  isAlertKind,
  kindDailyCap,
  kindDefault,
  severityDefault,
} from "../../../src/alerts/alertKinds.js";
import { DAILY_PUSH_CAP } from "../../../src/alerts/pushDays.js";

/*
 * The kind catalog: a kind's default comes from its severity unless its entry
 * says otherwise; every kind the public can raise is held to its own cap
 * inside the shared one; and every kind still has a caller, the other
 * direction of the type check that makes every caller name a catalogued kind.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, "../../../src");
const CATALOG = path.join(SRC, "alerts", "alertKinds.ts");

type Entry = { severity: "critical" | "warning" | "info"; defaultEnabled?: boolean; defaultPriority?: number; dailyCap?: number };

describe("push defaults", () => {
  it("take each kind's severity default unless its entry sets its own", () => {
    for (const kind of ALERT_KIND_IDS) {
      const entry: Entry = ALERT_KINDS[kind];
      const base = severityDefault(entry.severity);
      expect(kindDefault(kind)).toEqual({
        enabled: entry.defaultEnabled ?? base.enabled,
        priority: entry.defaultPriority ?? base.priority,
      });
    }
  });

  it("start every problem kind on, so a crash or an outage reaches the owner without a setting", () => {
    for (const kind of ALERT_KIND_IDS) {
      const entry: Entry = ALERT_KINDS[kind];
      if (entry.severity !== "info") expect(kindDefault(kind).enabled).toBe(true);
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

  it("are the info kinds, each held to its own cap below the shared one, so they can't use up the day", () => {
    expect(capped.length).toBeGreaterThan(0);
    for (const kind of ALERT_KIND_IDS) {
      const entry: Entry = ALERT_KINDS[kind];
      if (entry.severity === "info") expect(kindDailyCap(kind)).not.toBeNull();
    }
    for (const kind of capped) {
      expect(kindDailyCap(kind)).toBeGreaterThan(0);
      expect(kindDailyCap(kind)!).toBeLessThan(DAILY_PUSH_CAP);
    }
    // Together they leave room for the problems
    expect(capped.reduce((sum, kind) => sum + kindDailyCap(kind)!, 0)).toBeLessThan(DAILY_PUSH_CAP * 2);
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
