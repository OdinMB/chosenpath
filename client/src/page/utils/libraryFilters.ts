import { TemplateMetadata } from "core/types";

/** A band of story lengths, in turns, that the library filters on */
export type TurnsBand = {
  id: "short" | "medium" | "long";
  label: string;
  min: number;
  max: number;
};

export type TurnsBandId = TurnsBand["id"];

/** The story-length bands, shortest first; together they cover every length */
export const TURNS_BANDS: readonly TurnsBand[] = [
  { id: "short", label: "Up to 10 turns", min: 0, max: 10 },
  { id: "medium", label: "11–20 turns", min: 11, max: 20 },
  { id: "long", label: "21+ turns", min: 21, max: Number.POSITIVE_INFINITY },
];

/** The band with this id, or null for anything else (a missing or stale URL value) */
export function turnsBandById(id: string | null | undefined): TurnsBand | null {
  return TURNS_BANDS.find((band) => band.id === id) ?? null;
}

/** What the library is filtered by; each part also lives in the page's URL */
export type LibraryFilters = {
  players: number | null;
  tags: string[];
  /** Free text; every word must appear in a World's title, teaser or tags */
  query: string;
  turns: TurnsBandId | null;
};

export const NO_LIBRARY_FILTERS: LibraryFilters = {
  players: null,
  tags: [],
  query: "",
  turns: null,
};

/** Lower case, without accents, so "Café" and "cafe" match */
function foldForSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

/** The words of a search query, folded; empty for a blank query */
export function queryWords(query: string): string[] {
  return foldForSearch(query).split(/\s+/).filter(Boolean);
}

/** Whether every word of the query appears somewhere in the template's title, teaser or tags */
export function matchesQuery(template: TemplateMetadata, query: string): boolean {
  const words = queryWords(query);
  if (words.length === 0) return true;

  const searchable = foldForSearch(
    [template.title, template.teaser, ...(template.tags ?? [])].join(" ")
  );
  return words.every((word) => searchable.includes(word));
}

/** Whether a story of the template can be set to a length within the band */
export function fitsTurnsBand(template: TemplateMetadata, band: TurnsBand): boolean {
  return template.maxTurnsMin <= band.max && template.maxTurnsMax >= band.min;
}

/** Every tag the templates carry, trimmed */
export function tagsInTemplates(templates: TemplateMetadata[]): Set<string> {
  const uniqueTags = new Set<string>();
  templates.forEach((template) => {
    if (template.tags && Array.isArray(template.tags)) {
      template.tags.forEach((tag) => {
        if (typeof tag === "string" && tag.trim()) {
          uniqueTags.add(tag.trim());
        }
      });
    }
  });
  return uniqueTags;
}

/**
 * The templates that match every filter that is set: playable by `players`,
 * carrying every one of `tags`, matching the query and settable to a length in
 * the `turns` band. Tags no template carries and unknown bands are ignored.
 */
export function filterTemplates(
  templates: TemplateMetadata[],
  { players, tags, query, turns }: LibraryFilters
): TemplateMetadata[] {
  let result = [...templates];

  if (players !== null) {
    result = result.filter(
      (template) =>
        players >= template.playerCountMin &&
        players <= template.playerCountMax
    );
  }

  const validTags = tagsInTemplates(templates);
  const validSelectedTags = tags.filter((tag) => validTags.has(tag));

  if (validSelectedTags.length > 0) {
    result = result.filter(
      (template) =>
        template.tags &&
        validSelectedTags.every((tag) => template.tags.includes(tag))
    );
  }

  const band = turnsBandById(turns);
  if (band) {
    result = result.filter((template) => fitsTurnsBand(template, band));
  }

  return result.filter((template) => matchesQuery(template, query));
}

/** The URL search parameters that carry the filters; unset filters are left out */
export function libraryFilterParams({
  players,
  tags,
  query,
  turns,
}: LibraryFilters): URLSearchParams {
  const params = new URLSearchParams();

  if (tags.length > 0) {
    params.set("tags", tags.join(","));
  }
  if (players !== null && !isNaN(players)) {
    params.set("players", String(players));
  }
  if (turnsBandById(turns)) {
    params.set("turns", turns as TurnsBandId);
  }
  if (query.trim()) {
    params.set("q", query.trim());
  }

  return params;
}

/** The number of filters set, counting each tag; a blank query counts as none */
export function activeFilterCount({
  players,
  tags,
  query,
  turns,
}: LibraryFilters): number {
  return (
    (players !== null ? 1 : 0) +
    tags.length +
    (turns !== null ? 1 : 0) +
    (query.trim() ? 1 : 0)
  );
}
