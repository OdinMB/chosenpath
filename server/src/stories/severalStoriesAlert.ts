import { PublicationStatus } from "core/types/index.js";
import { notify } from "server/alerts/notify.js";
import { templateDbService } from "server/templates/TemplateDbService.js";

/*
 * The several_stories_started alert (.context/owner-alerts.md): the first
 * start of "Start several stories at once" sends how many it starts
 * (CreateStoryFromTemplateRequest.severalStoriesCount), and once that story is
 * created the owner hears how many and from which World. A published World is
 * named by its title, which the public sees anyway; any other only by its
 * status, since its title is a person's own text. Never who started them.
 * The push says only how many (its kind's template); the World is named on
 * the Notices page only.
 */

/** The counts a several-stories start can send, as the client's form allows them. */
export const SEVERAL_STORIES_MIN = 2;
export const SEVERAL_STORIES_MAX = 12;

/** The count a start sent when it is a whole number from 2 to 12, else null. */
export function severalStoriesCountFrom(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= SEVERAL_STORIES_MIN &&
    value <= SEVERAL_STORIES_MAX
    ? value
    : null;
}

/** How the alert names the World: a published one by its title, any other (or one that can't be read) without it. */
async function worldNamed(templateId: string): Promise<string> {
  try {
    const world = await templateDbService.findTemplateEntryById(templateId);
    if (!world) return "a World";
    return world.publicationStatus === PublicationStatus.Published ? `the World "${world.title}"` : "an unpublished World";
  } catch {
    return "a World";
  }
}

/** Raises the alert; never rejects, so a caller fires and forgets it. */
export async function alertSeveralStoriesStarted(templateId: string, count: number): Promise<void> {
  const world = await worldNamed(templateId);
  await notify({
    kind: "several_stories_started",
    title: `${count} stories starting at once`,
    message: `A signed-in account is starting ${count} stories at once from ${world}.`,
    link: "/admin/stories",
    push: { count },
  });
}
