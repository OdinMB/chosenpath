/**
 * What the For-… pages' FAQs say about how content is checked. It must stay
 * true to the screened layers in `.context/content-safety.md`: the filter
 * screens premises, AI Draft and Iteration prompts and editor image requests,
 * not hand-written World text or the story text the model writes.
 */
export const CONTENT_CHECK_ANSWER =
  "An AI check refuses premises and AI drafting requests that break the site's rules. It doesn't read the text people write into a World themselves, or the story as the AI writes it. Anyone can stop a story at any point, and we recommend playing a World once yourself before sharing it.";
