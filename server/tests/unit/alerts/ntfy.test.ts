import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import {
  cutToBytes,
  MAX_MESSAGE_BYTES,
  MAX_TITLE_BYTES,
  ntfyBody,
  publishNtfy,
  pushConfigured,
  type NtfyPush,
} from "../../../src/alerts/ntfy.js";

/*
 * One ntfy publish: the topic travels in the JSON body, never in the URL; the
 * token only as a Bearer header; one retry for a timeout, a dropped
 * connection or a 5xx, none for a 429 or another 4xx (the shared IP's rate
 * bucket refills one request every 5 s); and a failure comes back as a short
 * reason, never as the error's text.
 */

const TOPIC = "chosenpath-topic-under-test-q8z3";
const TOKEN = "tk_token-under-test-7xw2";

const PUSH: NtfyPush = {
  title: "Server crashed",
  message: "uncaughtException: TypeError.",
  priority: 4,
  link: "/admin/notices",
};

type FetchArgs = [input: string | URL | Request, init?: RequestInit];
let fetchMock: jest.SpiedFunction<typeof fetch>;
let logged: string[];

const answer = (status: number) => new Response("echo " + TOPIC + " " + TOKEN, { status });

function sentBodies(): Record<string, unknown>[] {
  return fetchMock.mock.calls.map((call) => JSON.parse(String((call as FetchArgs)[1]?.body)));
}

beforeEach(() => {
  process.env.NTFY_TOPIC = TOPIC;
  process.env.NTFY_TOKEN = TOKEN;
  delete process.env.NTFY_URL;
  fetchMock = jest.spyOn(globalThis, "fetch");
  logged = [];
  for (const method of ["log", "warn", "error"] as const) {
    jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
  }
});

afterEach(() => {
  jest.restoreAllMocks();
  delete process.env.NTFY_TOPIC;
  delete process.env.NTFY_TOKEN;
  delete process.env.NTFY_URL;
});

describe("cutToBytes", () => {
  it("keeps a text within the limit as it is", () => {
    expect(cutToBytes("short", 10)).toBe("short");
  });

  it("cuts to the byte limit, ending in an ellipsis, without splitting a character", () => {
    const text = "ä🙂".repeat(2000);

    const cut = cutToBytes(text, MAX_MESSAGE_BYTES);

    expect(Buffer.byteLength(cut, "utf8")).toBeLessThanOrEqual(MAX_MESSAGE_BYTES);
    expect(cut.endsWith("…")).toBe(true);
    expect(cut).not.toMatch(/�/);
    // No lone surrogate before the ellipsis: every 🙂 is whole
    const body = cut.slice(0, -1);
    expect(body.replace(/ä🙂/g, "").replace(/ä$/, "")).toBe("");
  });
});

describe("ntfyBody", () => {
  it("tags by loudness, and good news with a party popper", () => {
    expect([5, 4, 3, 2, 1].map((priority) => ntfyBody({ ...PUSH, priority: priority as 1 }, TOPIC).tags)).toEqual([
      ["rotating_light"],
      ["rotating_light"],
      ["warning"],
      ["information_source"],
      ["information_source"],
    ]);
    expect(ntfyBody({ ...PUSH, priority: 2, goodNews: true }, TOPIC).tags).toEqual(["tada"]);
  });

  it("carries a sequence id only for the bundle", () => {
    expect(ntfyBody(PUSH, TOPIC)).not.toHaveProperty("sequence_id");
    expect(ntfyBody({ ...PUSH, sequenceId: "chosenpath-2026-12-08" }, TOPIC).sequence_id).toBe("chosenpath-2026-12-08");
  });

  it("carries the topic, the cut title and message, the priority, a tag by priority and the click URL", () => {
    const body = ntfyBody({ ...PUSH, title: "t".repeat(3000), message: "m".repeat(9000) }, TOPIC);

    expect(body.topic).toBe(TOPIC);
    expect(Buffer.byteLength(body.title, "utf8")).toBeLessThanOrEqual(MAX_TITLE_BYTES);
    expect(Buffer.byteLength(body.message, "utf8")).toBeLessThanOrEqual(MAX_MESSAGE_BYTES);
    expect(body.priority).toBe(4);
    expect(body.tags).toEqual(["rotating_light"]);
    expect(body.click).toMatch(/^https?:\/\/[^/]+\/admin\/notices$/);
  });

  it("opens the Notices page when the alert has no link", () => {
    expect(ntfyBody({ ...PUSH, link: null }, TOPIC).click).toMatch(/\/admin\/notices$/);
  });
});

describe("publishNtfy", () => {
  it("does nothing without a topic", async () => {
    delete process.env.NTFY_TOPIC;

    expect(pushConfigured()).toBe(false);
    expect(await publishNtfy(PUSH)).toEqual({ ok: false, reason: "not configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts JSON to the server's root with the topic in the body, never the URL, and the token as a Bearer header", async () => {
    fetchMock.mockResolvedValue(answer(200));

    expect(await publishNtfy(PUSH)).toEqual({ ok: true });

    const [url, init] = fetchMock.mock.calls[0] as FetchArgs;
    expect(url).toBe("https://ntfy.sh/");
    expect(String(url)).not.toContain(TOPIC);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(sentBodies()[0]).toMatchObject({ topic: TOPIC, title: PUSH.title, priority: 4 });
  });

  it("sends no Authorization header without a token, and posts to NTFY_URL when set", async () => {
    delete process.env.NTFY_TOKEN;
    process.env.NTFY_URL = "https://ntfy.example.org//";
    fetchMock.mockResolvedValue(answer(200));

    await publishNtfy(PUSH);

    const [url, init] = fetchMock.mock.calls[0] as FetchArgs;
    expect(url).toBe("https://ntfy.example.org/");
    expect((init?.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("retries once after a 5xx", async () => {
    fetchMock.mockResolvedValueOnce(answer(502)).mockResolvedValueOnce(answer(200));

    expect(await publishNtfy(PUSH)).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries once after a timeout or a dropped connection, then gives the short reason", async () => {
    const timeout = Object.assign(new Error(`The operation was aborted: ${TOPIC}`), { name: "TimeoutError" });
    const dropped = Object.assign(new TypeError(`fetch failed for ${TOPIC}`), {
      cause: { code: "ECONNRESET", message: TOKEN },
    });
    fetchMock.mockRejectedValueOnce(timeout).mockRejectedValueOnce(dropped);

    expect(await publishNtfy(PUSH)).toEqual({ ok: false, reason: "ECONNRESET" });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset();
    fetchMock.mockRejectedValue(timeout);
    expect(await publishNtfy(PUSH)).toEqual({ ok: false, reason: "timed out" });
  });

  it.each([429, 400, 401, 403, 413])("never retries an HTTP %i", async (status) => {
    fetchMock.mockResolvedValue(answer(status));

    expect(await publishNtfy(PUSH)).toEqual({ ok: false, reason: `HTTP ${status}` });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("makes one attempt only when told not to retry (a crash's publish)", async () => {
    fetchMock.mockResolvedValue(answer(503));

    expect(await publishNtfy(PUSH, { retry: false, timeoutMs: 2000 })).toEqual({ ok: false, reason: "HTTP 503" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("logs nothing and returns neither the topic nor the token, whatever fails", async () => {
    fetchMock
      .mockResolvedValueOnce(answer(401))
      .mockRejectedValueOnce(Object.assign(new TypeError(`fetch failed ${TOPIC} ${TOKEN}`), { cause: new Error(TOKEN) }))
      .mockRejectedValueOnce(new Error(`${TOPIC} ${TOKEN}`));

    const results = [await publishNtfy(PUSH), await publishNtfy(PUSH)];

    for (const result of results) {
      expect(JSON.stringify(result)).not.toContain(TOPIC);
      expect(JSON.stringify(result)).not.toContain(TOKEN);
    }
    expect(logged.join("\n")).not.toContain(TOPIC);
    expect(logged.join("\n")).not.toContain(TOKEN);
  });
});
