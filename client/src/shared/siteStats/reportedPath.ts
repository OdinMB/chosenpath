/** Pages whose address is the same for everyone. */
const FIXED_PATHS = new Set([
  "/",
  "/setup",
  "/library",
  "/credits",
  "/privacy",
  "/for-storytellers",
  "/for-coaches",
  "/for-educators",
  "/for-therapists",
  "/stewardship",
  "/academy",
  "/users",
  "/users/signin",
  "/users/my-stories",
  "/users/archive",
  "/users/my-worlds",
  "/users/seat-cards",
]);

/** Pages counted together, because their address holds a seat's code or a World's id. */
const MASKED_PATHS: [RegExp, string][] = [
  [/^\/game\/[^/]+$/, "/game/…"],
  [/^\/templates\/[^/]+\/configure$/, "/templates/…/configure"],
  [/^\/users\/my-worlds\/[^/]+$/, "/users/my-worlds/…"],
];

const LECTURE_PATH = /^\/academy\/[a-z0-9-]+$/;

/**
 * The path Pirsch gets for a page, or null for none. A seat's code lets anyone
 * play that seat, and a private World is open to whoever has its id, so neither
 * may leave the browser. Only the addresses named here are sent: the admin
 * pages and every address no page has (a code typed after the domain, say) are not.
 */
export function reportedPath(rawPath: string): string | null {
  // The router ignores capitals and trailing slashes in an address
  const path = rawPath.toLowerCase().replace(/\/+$/, "") || "/";
  if (FIXED_PATHS.has(path) || LECTURE_PATH.test(path)) return path;
  return MASKED_PATHS.find(([pattern]) => pattern.test(path))?.[1] ?? null;
}
