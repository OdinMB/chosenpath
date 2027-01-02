import { readdirSync, readFileSync } from "fs";
import { dirname, join, relative } from "path";
import { fileURLToPath } from "url";
import { STORAGE_PATHS } from "../../../src/config.js";
import { TEXT_MODEL_GROUPS } from "../../../src/shared/llm/textModelSettings.js";

/*
 * Holds render.yaml to the code it deploys: a setting the server reads is named
 * there or left out with a reason, no secret lands in the file, and the disk is
 * mounted where the server writes the stories.
 */

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const sourceRoot = join(serverRoot, "src");
const blueprint = readFileSync(join(serverRoot, "../render.yaml"), "utf8")
  .split("\n")
  .filter((line) => !/^\s*(#|$)/.test(line))
  .join("\n");

const NOT_IN_BLUEPRINT: Record<string, string> = {
  IMAGE_GENERATION_MODEL: "the code default is the owner's rated choice",
  IMAGE_GENERATION_TEMPLATE_MODEL: "the code default is the owner's rated choice",
  NTFY_URL: "defaults to https://ntfy.sh",
  SCHEDULED_JOBS: "production runs the scheduled jobs, the default",
  STORY_RETENTION_DRY_RUN: "production deletes inactive stories, the default",
  SPEND_CEILING_ANONYMOUS_USD_PER_DAY: "optional; the dashboard holds it if the owner set one",
  SPEND_CEILING_ACCOUNT_USD_PER_DAY: "optional; the dashboard holds it if the owner set one",
  ...Object.fromEntries(
    Object.values(TEXT_MODEL_GROUPS).flatMap(({ prefix }) =>
      ["NAME", "REASONING_EFFORT", "TEMPERATURE"].map((suffix) => [
        `${prefix}_${suffix}`,
        "the code defaults are the settled models; an override is temporary",
      ])
    )
  ),
};

/** Files that look a variable up by a computed name, and the names they use. */
const COMPUTED_READS: Record<string, string[]> = {
  "shared/llm/textModelSettings.ts": Object.keys(NOT_IN_BLUEPRINT).filter((name) => name.includes("_MODEL_")),
  "spend/spendLedger.ts": Object.keys(NOT_IN_BLUEPRINT).filter((name) => name.startsWith("SPEND_")),
};

/** The server's source, without the evals and scripts that never run as the service. */
const sources = readdirSync(sourceRoot, { recursive: true, encoding: "utf8" })
  .map((file) => relative(sourceRoot, join(sourceRoot, file)).replace(/\\/g, "/"))
  .filter((file) => file.endsWith(".ts") && !/^(evals|scripts)\//.test(file))
  .map((file) => ({ file, text: readFileSync(join(sourceRoot, file), "utf8") }));

function variablesTheServerReads(): string[] {
  const names = sources.flatMap(({ text }) => [...text.matchAll(/\benv\.([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]));
  return [...new Set([...names, ...Object.values(COMPUTED_READS).flat()])].sort();
}

type Variable = { key: string; setting: string };

/** One service's text, found by its runtime. */
function service(runtime: "node" | "static"): string {
  const found = blueprint.split(/\n\s*- type: web\n/).filter((part) => part.includes(`runtime: ${runtime}\n`));
  expect(found).toHaveLength(1);
  return found[0];
}

/** Throws on an entry that is not a key followed by one value or sync line. */
function variablesOf(text: string): Variable[] {
  const lines = (text.split(/\n\s*envVars:\n/)[1] ?? "").split("\n").map((line) => line.trim());
  const variables: Variable[] = [];
  for (let i = 0; i < lines.length && lines[i] !== ""; i += 2) {
    const key = /^- key: ([A-Z][A-Z0-9_]*)$/.exec(lines[i])?.[1];
    const setting = /^(value: \S.*|sync: false)$/.exec(lines[i + 1] ?? "")?.[1];
    if (!key || !setting) throw new Error(`render.yaml: can't read "${lines[i]}" / "${lines[i + 1]}"`);
    variables.push({ key, setting });
  }
  return variables;
}

describe("render.yaml", () => {
  const api = service("node");
  const apiVariables = variablesOf(api);

  // Fails until the export is filled in: the file must not reach main before.
  it("holds no value that still has to come from Render's export", () => {
    const open = blueprint.split("\n").filter((line) => line.includes("FROM-EXPORT"));
    expect(open.map((line) => line.trim())).toEqual([]);
  });

  it("names every setting the server reads, or leaves it out with a reason", () => {
    const named = apiVariables.map(({ key }) => key);
    expect(variablesTheServerReads().filter((name) => !named.includes(name) && !(name in NOT_IN_BLUEPRINT))).toEqual([]);
  });

  it("names nothing the server doesn't read, nothing it leaves out, and nothing twice", () => {
    const named = apiVariables.map(({ key }) => key);
    const read = variablesTheServerReads();
    expect(named.filter((name) => !read.includes(name) || name in NOT_IN_BLUEPRINT)).toEqual([]);
    expect(new Set(named).size).toBe(named.length);
  });

  it("knows every file that reads a variable by a computed name", () => {
    const files = sources.filter(({ text }) => /\benv\[/.test(text)).map(({ file }) => file);
    expect(files.sort()).toEqual(Object.keys(COMPUTED_READS).sort());
  });

  it("fixes only the production marker and the proxy count", () => {
    const fixed = apiVariables.filter(({ setting }) => setting !== "sync: false");
    expect(fixed).toEqual([
      { key: "NODE_ENV", setting: "value: production" },
      { key: "TRUST_PROXY", setting: expect.stringMatching(/^value: "\d+"$/) },
    ]);
  });

  it("mounts the disk over every folder the server writes in production", () => {
    const mountPath = /\n\s*mountPath: (\S+)\n/.exec(api)?.[1];
    expect(mountPath).toBeDefined();
    for (const folder of Object.values(STORAGE_PATHS.production)) {
      expect(folder.startsWith(`${mountPath}/`)).toBe(true);
    }
  });

  it("creates no database and holds no generated value or credential", () => {
    expect(blueprint).not.toMatch(/\bdatabases:|\bfromDatabase:|\bgenerateValue:/);
    expect(blueprint).not.toMatch(/:\/\/[^\s/:@]+:[^\s/@]+@/);
  });

  it("gives the static site no variables: they would be public", () => {
    expect(service("static")).not.toMatch(/\benvVars:/);
  });
});
