import { jest } from "@jest/globals";
import { productionCallLimits } from "../../../../src/shared/llm/chatModel.js";
import type {
  ContentClassifier,
  ContentFilterVerdict,
} from "../../../../src/game/services/ContentFilterService.js";
import type { AlertInput } from "../../../../src/alerts/notify.js";
import { PROHIBITED_CONTENT_RULES } from "../../../../src/shared/contentSafetyRules.js";

const notify = jest.fn<(input: AlertInput) => Promise<void>>();
jest.unstable_mockModule("../../../../src/alerts/notify.js", () => ({ notify }));

const {
  CONTENT_FILTER_ATTEMPTS,
  contentFilterClassifier,
  ContentFilterService,
  ContentFilterUnavailableError,
} = await import("../../../../src/game/services/ContentFilterService.js");

const ALLOWED: ContentFilterVerdict = { isAppropriate: true, reason: "" };
const BLOCKED: ContentFilterVerdict = {
  isAppropriate: false,
  reason: "Real person in an intimate context",
};

function classifierAnswering(...answers: Array<ContentFilterVerdict | Error>) {
  const classify = jest.fn<ContentClassifier>();
  for (const answer of answers) {
    if (answer instanceof Error) {
      classify.mockRejectedValueOnce(answer);
    } else {
      classify.mockResolvedValueOnce(answer);
    }
  }
  return classify;
}

let logs: string[];
beforeEach(() => {
  // The filter logs every check and every failure; keep test output readable
  logs = [];
  const capture = (...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  };
  jest.spyOn(console, "log").mockImplementation(capture);
  jest.spyOn(console, "error").mockImplementation(capture);
});

afterEach(() => {
  jest.restoreAllMocks();
  notify.mockReset();
});

describe("ContentFilterService.isAppropriatePrompt", () => {
  it("passes on the classifier's verdict", async () => {
    const filter = new ContentFilterService(classifierAnswering(BLOCKED));

    await expect(filter.isAppropriatePrompt("a premise")).resolves.toEqual(
      BLOCKED
    );
  });

  it("asks once more when the first attempt fails", async () => {
    const classify = classifierAnswering(new Error("timeout"), ALLOWED);
    const filter = new ContentFilterService(classify);

    await expect(filter.isAppropriatePrompt("a premise")).resolves.toEqual(
      ALLOWED
    );
    expect(classify).toHaveBeenCalledTimes(2);
  });

  it("fails closed when every attempt fails", async () => {
    const classify = classifierAnswering(
      new Error("timeout"),
      new Error("rate limited"),
      ALLOWED
    );
    const filter = new ContentFilterService(classify);

    await expect(filter.isAppropriatePrompt("a premise")).rejects.toBeInstanceOf(
      ContentFilterUnavailableError
    );
    expect(classify).toHaveBeenCalledTimes(CONTENT_FILTER_ATTEMPTS);
  });

  it("alerts the owner when it fails closed, under one key and without the text or the error's words", async () => {
    const premise = "A lighthouse keeper named Ottoline Brandvik hides a letter";
    const filter = new ContentFilterService(
      classifierAnswering(
        new Error("timeout"),
        Object.assign(new Error(`429 for request about ${premise}`), { status: 429 })
      ),
      { alertOwner: true }
    );

    await expect(filter.isAppropriatePrompt(premise)).rejects.toBeInstanceOf(ContentFilterUnavailableError);

    expect(notify).toHaveBeenCalledTimes(1);
    const [alert] = notify.mock.calls[0]!;
    expect(alert).toMatchObject({ kind: "content_filter_unavailable", repeatKey: "content-filter-unavailable" });
    expect(alert.message).toContain("HTTP 429");
    expect(JSON.stringify(alert)).not.toContain("Ottoline");
  });

  it("raises no alert when the retry answers", async () => {
    const filter = new ContentFilterService(classifierAnswering(new Error("timeout"), ALLOWED), { alertOwner: true });

    await filter.isAppropriatePrompt("a premise");

    expect(notify).not.toHaveBeenCalled();
  });

  it("leaves the owner alone when a filter built around its own classifier (the eval's) fails", async () => {
    const filter = new ContentFilterService(classifierAnswering(new Error("timeout"), new Error("timeout")));

    await expect(filter.isAppropriatePrompt("a premise")).rejects.toBeInstanceOf(ContentFilterUnavailableError);

    expect(notify).not.toHaveBeenCalled();
  });

  it("screens the premise for every prohibited-content rule", async () => {
    const classify = classifierAnswering(ALLOWED);
    const filter = new ContentFilterService(classify);

    await filter.isAppropriatePrompt("a premise");

    const filterPrompt = classify.mock.calls[0][0];
    expect(filterPrompt).toContain("a premise");
    for (const rule of PROHIBITED_CONTENT_RULES) {
      expect(filterPrompt).toContain(rule);
    }
  });

  it("logs the premise's length, never its text", async () => {
    const premise = "A lighthouse keeper named Ottoline Brandvik hides a letter";
    const filter = new ContentFilterService(classifierAnswering(ALLOWED));

    await filter.isAppropriatePrompt(premise);

    expect(logs.some((line) => line.includes(`prompt of ${premise.length} characters`))).toBe(true);
    expect(logs.some((line) => line.includes("Ottoline") || line.includes("lighthouse"))).toBe(false);
  });
});

describe("contentFilterClassifier", () => {
  it("sends the filter's request with its role limits and returns the parsed verdict", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      const content = JSON.stringify(BLOCKED);
      const completion = {
        id: "chatcmpl-test",
        object: "chat.completion",
        created: 0,
        model: "gpt-6-luna",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content, refusal: null } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      };
      return new Response(JSON.stringify(completion), { status: 200, headers: { "content-type": "application/json" } });
    };
    const classify = contentFilterClassifier(
      { model: "gpt-6-luna", reasoningEffort: "low" },
      { configuration: { fetch } }
    );

    await expect(classify("a filter prompt")).resolves.toEqual(BLOCKED);
    expect(bodies).toHaveLength(1);
    expect(bodies[0].reasoning_effort).toBe("low");
    expect(bodies[0].max_completion_tokens).toBe(
      productionCallLimits("contentFilter", 1).maxCompletionTokens
    );
    const format = bodies[0].response_format as { json_schema: { strict: boolean } };
    expect(format.json_schema.strict).toBe(true);
  });
});

describe("ContentFilterService.isAppropriateImageRequest", () => {
  it("screens the image request for every prohibited-content rule", async () => {
    const classify = classifierAnswering(ALLOWED);
    const filter = new ContentFilterService(classify);

    await filter.isAppropriateImageRequest("a portrait of the innkeeper", 0);

    const filterPrompt = classify.mock.calls[0][0];
    expect(filterPrompt).toContain("a portrait of the innkeeper");
    for (const rule of PROHIBITED_CONTENT_RULES) {
      expect(filterPrompt).toContain(rule);
    }
  });

  it("tells the classifier when reference images come with the request", async () => {
    const classify = classifierAnswering(ALLOWED, ALLOWED);
    const filter = new ContentFilterService(classify);

    await filter.isAppropriateImageRequest("the same person, at the beach", 2);
    await filter.isAppropriateImageRequest("the same person, at the beach", 0);

    const [withReferences, withoutReferences] = classify.mock.calls.map(
      (call) => call[0]
    );
    expect(withReferences).not.toEqual(withoutReferences);
  });

  it("logs the request's length and reference count, never its text", async () => {
    const request = "a portrait of the innkeeper Ottoline Brandvik";
    const filter = new ContentFilterService(classifierAnswering(ALLOWED));

    await filter.isAppropriateImageRequest(request, 2);

    expect(
      logs.some((line) => line.includes(`request of ${request.length} characters with 2 reference image(s)`))
    ).toBe(true);
    expect(logs.some((line) => line.includes("Ottoline") || line.includes("innkeeper"))).toBe(false);
  });

  it("fails closed when every attempt fails", async () => {
    const filter = new ContentFilterService(
      classifierAnswering(new Error("timeout"), new Error("timeout"))
    );

    await expect(
      filter.isAppropriateImageRequest("a portrait", 1)
    ).rejects.toBeInstanceOf(ContentFilterUnavailableError);
  });
});
