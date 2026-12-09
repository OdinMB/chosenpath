import type { PushPriority, TestPushResult } from "core/types/api.js";
import { API_CONFIG, isDevelopment } from "server/config.js";
import { failureReason } from "./failureReason.js";

/*
 * One push to ntfy (.context/owner-alerts.md, "Push"): builds the message and
 * posts it as JSON to the server's root, with the topic in the body, never in
 * the URL, so no log line that prints a URL can leak it. A failure comes back
 * as a short reason ("HTTP 401", "timed out", a network code), never as error
 * text or a header: the request's headers hold the token and its body the
 * topic. Only this module speaks ntfy.
 */

const DEFAULT_NTFY_URL = "https://ntfy.sh";
/** Each attempt's limit; a caller waits at most two of these and the pause between them. */
export const PUBLISH_TIMEOUT_MS = 5000;
const RETRY_DELAY_MS = 500;
/** ntfy sends a longer message as a file attachment. */
export const MAX_MESSAGE_BYTES = 4096;
/** ntfy refuses a longer title with HTTP 400. */
export const MAX_TITLE_BYTES = 1024;

/** The one emoji tag: by loudness, or a party popper for good news. */
export function ntfyTag(priority: PushPriority, goodNews = false): string {
  if (goodNews) return "tada";
  if (priority >= 4) return "rotating_light";
  if (priority === 3) return "warning";
  return "information_source";
}

export interface NtfyPush {
  title: string;
  message: string;
  priority: PushPriority;
  /** A sign of use (an early ping or a milestone): tagged as good news */
  goodNews?: boolean;
  /** A relative admin path; the Notices page without one */
  link?: string | null;
  /** The day's bundle: a later publish with the same id replaces the notification on Android and the web app */
  sequenceId?: string;
}

export interface PublishOptions {
  /** Each attempt's limit */
  timeoutMs?: number;
  /** One retry on a timeout, a dropped connection or a 5xx; never on a 429 or another 4xx */
  retry?: boolean;
}

/** Read at call time: NTFY_TOPIC and NTFY_TOKEN are secrets on the host, never stored or returned. */
function ntfySettings(env: NodeJS.ProcessEnv = process.env): { url: string; topic: string; token: string } {
  return {
    url: (env.NTFY_URL?.trim() || DEFAULT_NTFY_URL).replace(/\/+$/, ""),
    topic: env.NTFY_TOPIC?.trim() ?? "",
    token: env.NTFY_TOKEN?.trim() ?? "",
  };
}

/** Whether a topic is set; without one nothing pushes. */
export function pushConfigured(): boolean {
  return ntfySettings().topic !== "";
}

/** Where a push's click opens: the client's origin. */
function clientOrigin(): string {
  return isDevelopment ? "http://localhost:5173" : `https://${API_CONFIG.DEFAULT_DOMAIN}`;
}

const ELLIPSIS = "…";

/** `text` cut to at most `maxBytes` of UTF-8, ending in an ellipsis when cut; never splits a character. */
export function cutToBytes(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  const budget = maxBytes - Buffer.byteLength(ELLIPSIS, "utf8");
  let used = 0;
  let out = "";
  // for…of walks code points, so a surrogate pair is one step
  for (const char of text) {
    used += Buffer.byteLength(char, "utf8");
    if (used > budget) break;
    out += char;
  }
  return out + ELLIPSIS;
}

/** The JSON body of one publish. */
export function ntfyBody(push: NtfyPush, topic: string) {
  return {
    topic,
    title: cutToBytes(push.title, MAX_TITLE_BYTES),
    message: cutToBytes(push.message, MAX_MESSAGE_BYTES),
    priority: push.priority,
    tags: [ntfyTag(push.priority, push.goodNews)],
    click: `${clientOrigin()}${push.link || "/admin/notices"}`,
    ...(push.sequenceId ? { sequence_id: push.sequenceId } : {}),
  };
}

type Attempt = { ok: true } | { ok: false; reason: string; retryable: boolean };

async function postOnce(
  url: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<Attempt> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    // The answer's body is never read: it can echo the request
    await response.body?.cancel().catch(() => undefined);
    if (response.ok) return { ok: true };
    // A 429 means the shared IP's bucket is empty (one request refills every 5 s): retrying spends more of it
    return { ok: false, reason: `HTTP ${response.status}`, retryable: response.status >= 500 };
  } catch (error) {
    // No answer arrived: a timeout or a dropped connection
    return { ok: false, reason: failureReason(error), retryable: true };
  }
}

/**
 * Publishes one push: one attempt, and with `retry` one more after a timeout,
 * a dropped connection or a 5xx, each bounded by the timeout. A retried
 * timeout can deliver twice, which is harmless. Never throws.
 */
export async function publishNtfy(
  push: NtfyPush,
  { timeoutMs = PUBLISH_TIMEOUT_MS, retry = true }: PublishOptions = {}
): Promise<TestPushResult> {
  const { url, topic, token } = ntfySettings();
  if (!topic) return { ok: false, reason: "not configured" };

  const body = JSON.stringify(ntfyBody(push, topic));
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  let attempt = await postOnce(`${url}/`, body, headers, timeoutMs);
  if (!attempt.ok && attempt.retryable && retry) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    attempt = await postOnce(`${url}/`, body, headers, timeoutMs);
  }
  return attempt.ok ? { ok: true } : { ok: false, reason: attempt.reason };
}
