import { GameModes, PublicationStatus } from "core/types";
import type { PlayerCount, TemplateMetadata } from "core/types";
import {
  NO_LIBRARY_FILTERS,
  TURNS_BANDS,
  activeFilterCount,
  filterTemplates,
  libraryFilterParams,
  matchesQuery,
  tagsInTemplates,
  turnsBandById,
} from "../../../src/page/utils/libraryFilters";
import type { LibraryFilters } from "../../../src/page/utils/libraryFilters";

function template(
  id: string,
  playerCountMin: PlayerCount,
  playerCountMax: PlayerCount,
  tags: string[],
  more: Partial<TemplateMetadata> = {}
): TemplateMetadata {
  return {
    id,
    title: id,
    teaser: "",
    gameMode: GameModes.Cooperative,
    tags,
    playerCountMin,
    playerCountMax,
    maxTurnsMin: 10,
    maxTurnsMax: 10,
    publicationStatus: PublicationStatus.Published,
    showOnWelcomeScreen: true,
    order: 0,
    containsImages: false,
    createdAt: "2026-10-26T00:00:00.000Z",
    updatedAt: "2026-10-26T00:00:00.000Z",
    ...more,
  };
}

const LIGHTHOUSE = template("lighthouse", 1, 2, ["Fantasy", "Cozy"]);
const STATION = template("station", 2, 3, ["Sci-Fi", "Tense"]);
const HEIST = template("heist", 3, 3, ["Fantasy", "Tense"]);
const TEMPLATES = [LIGHTHOUSE, STATION, HEIST];

const ids = (templates: TemplateMetadata[]) => templates.map((t) => t.id);
const filters = (set: Partial<LibraryFilters>): LibraryFilters => ({
  ...NO_LIBRARY_FILTERS,
  ...set,
});
const byPlayersAndTags = (players: number | null, tags: string[]) =>
  ids(filterTemplates(TEMPLATES, filters({ players, tags })));

describe("filterTemplates", () => {
  it("returns every template, in order, when no filter is set", () => {
    expect(byPlayersAndTags(null, [])).toEqual(["lighthouse", "station", "heist"]);
  });

  it.each([
    [1, ["lighthouse"]],
    [2, ["lighthouse", "station"]],
    [3, ["station", "heist"]],
    [4, []],
  ])("keeps the templates %i players can play, both ends included", (players, expected) => {
    expect(byPlayersAndTags(players, [])).toEqual(expected);
  });

  it("keeps only templates that carry every selected tag", () => {
    expect(byPlayersAndTags(null, ["Fantasy"])).toEqual(["lighthouse", "heist"]);
    expect(byPlayersAndTags(null, ["Fantasy", "Tense"])).toEqual(["heist"]);
    expect(byPlayersAndTags(null, ["Cozy", "Sci-Fi"])).toEqual([]);
  });

  it("combines the player count with the tags", () => {
    expect(byPlayersAndTags(2, ["Tense"])).toEqual(["station"]);
    expect(byPlayersAndTags(1, ["Tense"])).toEqual([]);
  });

  it("ignores selected tags that no template carries", () => {
    expect(byPlayersAndTags(null, ["Western"])).toEqual(["lighthouse", "station", "heist"]);
    expect(byPlayersAndTags(null, ["Western", "Cozy"])).toEqual(["lighthouse"]);
  });

  it("leaves the list it was given unchanged", () => {
    const templates = [...TEMPLATES];

    filterTemplates(templates, filters({ players: 2, tags: ["Fantasy"], query: "x" }));

    expect(templates).toEqual(TEMPLATES);
  });

  it("combines the search and the story length with the other filters", () => {
    const forum = template("forum", 1, 3, ["History"], {
      title: "The Senate of Rome",
      maxTurnsMin: 5,
      maxTurnsMax: 10,
    });
    const legion = template("legion", 2, 3, ["History"], {
      teaser: "A march across Rome's frontier",
      maxTurnsMin: 15,
      maxTurnsMax: 25,
    });
    const all = [...TEMPLATES, forum, legion];

    expect(ids(filterTemplates(all, filters({ query: "rome" })))).toEqual(["forum", "legion"]);
    expect(ids(filterTemplates(all, filters({ query: "rome", turns: "long" })))).toEqual(["legion"]);
    expect(ids(filterTemplates(all, filters({ query: "rome", players: 1 })))).toEqual(["forum"]);
    expect(ids(filterTemplates(all, filters({ query: "rome", tags: ["Fantasy"] })))).toEqual([]);
  });

  it("ignores a story length band it doesn't know", () => {
    expect(
      ids(filterTemplates(TEMPLATES, filters({ turns: "endless" as LibraryFilters["turns"] })))
    ).toEqual(["lighthouse", "station", "heist"]);
  });
});

describe("matchesQuery", () => {
  const ethics = template("ethics", 1, 3, ["Philosophy", "Climate Change"], {
    title: "The Trolley Council",
    teaser: "Debate the ethics of a hard choice in a flooded Café",
  });

  it.each(["", "   "])("matches everything for a blank query (%j)", (query) => {
    expect(matchesQuery(ethics, query)).toBe(true);
  });

  it.each([
    ["a word of the title", "trolley"],
    ["a word of the teaser", "ethics"],
    ["a tag", "philosophy"],
    ["part of a word", "counc"],
    ["any letter case", "ETHICS"],
    ["no accents", "cafe"],
    ["several words found in different fields", "climate  council  debate"],
  ])("matches %s", (_, query) => {
    expect(matchesQuery(ethics, query)).toBe(true);
  });

  it("needs every word to appear somewhere", () => {
    expect(matchesQuery(ethics, "ethics rome")).toBe(false);
  });
});

describe("story length bands", () => {
  it.each([
    // [maxTurnsMin, maxTurnsMax, bands it fits]
    [5, 5, ["short"]],
    [10, 10, ["short"]],
    [11, 11, ["medium"]],
    [20, 20, ["medium"]],
    [21, 21, ["long"]],
    [25, 25, ["long"]],
    [8, 15, ["short", "medium"]],
    [5, 25, ["short", "medium", "long"]],
  ])("a World of %i to %i turns fits %j", (maxTurnsMin, maxTurnsMax, expected) => {
    const world = template("world", 1, 1, [], { maxTurnsMin, maxTurnsMax });

    const fits = TURNS_BANDS.filter(
      (band) => filterTemplates([world], filters({ turns: band.id })).length === 1
    ).map((band) => band.id);

    expect(fits).toEqual(expected);
  });

  it("finds a band by its id and nothing for anything else", () => {
    expect(turnsBandById("medium")?.label).toBe("11–20 turns");
    expect(turnsBandById("endless")).toBeNull();
    expect(turnsBandById(null)).toBeNull();
  });

  it("labels every band in turns", () => {
    expect(TURNS_BANDS.map((band) => band.label)).toEqual([
      "Up to 10 turns",
      "11–20 turns",
      "21+ turns",
    ]);
  });
});

describe("libraryFilterParams", () => {
  it("is empty when no filter is set", () => {
    expect(libraryFilterParams(NO_LIBRARY_FILTERS).toString()).toBe("");
  });

  it("keeps the tags and players parameters of existing links, and adds turns and q", () => {
    const params = libraryFilterParams({
      tags: ["Fantasy", "Cozy"],
      players: 2,
      turns: "short",
      query: "  climate ethics ",
    });

    expect(params.get("tags")).toBe("Fantasy,Cozy");
    expect(params.get("players")).toBe("2");
    expect(params.get("turns")).toBe("short");
    expect(params.get("q")).toBe("climate ethics");
  });

  it("leaves out a blank query and an unknown band", () => {
    const params = libraryFilterParams(
      filters({ query: "   ", turns: "endless" as LibraryFilters["turns"] })
    );

    expect(params.toString()).toBe("");
  });
});

describe("activeFilterCount", () => {
  it("counts the player count, each tag, the story length and a non-blank query", () => {
    expect(activeFilterCount(NO_LIBRARY_FILTERS)).toBe(0);
    expect(activeFilterCount(filters({ query: "  " }))).toBe(0);
    expect(
      activeFilterCount({ players: 2, tags: ["Fantasy", "Cozy"], turns: "long", query: "rome" })
    ).toBe(5);
  });
});

describe("tagsInTemplates", () => {
  it("collects each tag once, trimmed, and skips blank ones", () => {
    const tags = tagsInTemplates([
      ...TEMPLATES,
      template("blank", 1, 1, [" Cozy ", "", "  "]),
    ]);

    expect([...tags].sort()).toEqual(["Cozy", "Fantasy", "Sci-Fi", "Tense"]);
  });
});
