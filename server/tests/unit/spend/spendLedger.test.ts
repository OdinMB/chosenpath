import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { SpendBucket } from "core/types/api.js";
import type { DailySpend, SpendKind } from "../../../src/spend/spendStore.js";
import type { StoryOrigin } from "../../../src/stories/storyOrigins.js";
import type { LlmCallRecord } from "../../../src/shared/llm/usageRecorder.js";
import type { AlertInput, RecordOptions } from "../../../src/alerts/notify.js";
import {
  REFUSED_IMAGE_ESTIMATE_USD,
  textCallCostUsd,
} from "../../../src/spend/prices.js";

const addSpend =
  jest.fn<(day: string, bucket: SpendBucket, usd: number, kind: SpendKind) => Promise<number>>();
const bucketTotalOn = jest.fn<(day: string, bucket: SpendBucket) => Promise<number>>();
const totalsSince = jest.fn<(firstDay: string) => Promise<DailySpend[]>>();
const getStoryOrigin = jest.fn<(storyId: string) => Promise<StoryOrigin>>();
const notify = jest.fn<(input: AlertInput, options?: RecordOptions) => Promise<void>>();

jest.unstable_mockModule("../../../src/alerts/notify.js", () => ({ notify }));
jest.unstable_mockModule("../../../src/spend/spendStore.js", () => ({
  addSpend,
  bucketTotalOn,
  totalsSince,
  utcDay: (date: Date) => date.toISOString().slice(0, 10),
}));
jest.unstable_mockModule("../../../src/stories/storyOrigins.js", () => ({
  storyOrigin: getStoryOrigin,
}));

const {
  imagesAllowedFor,
  isOverCeiling,
  recordImageCall,
  recordRefusedImageCall,
  recordTextCall,
  resolveSpendCeilings,
  spendTotals,
} = await import("../../../src/spend/spendLedger.js");
const { resetSpendAlerts, SPEND_NEAR_SHARE } = await import("../../../src/spend/spendAlerts.js");

const METRICS = {
  model: "gpt-6-luna-2026-09-01",
  inputTokens: 4_000,
  cachedTokens: 1_000,
  cacheWriteTokens: 0,
  outputTokens: 900,
  reasoningTokens: 200,
  refusal: false,
};

function textRecord(overrides: Partial<LlmCallRecord> = {}): LlmCallRecord {
  return { model: "gpt-6-luna", ms: 1200, ok: true, metrics: METRICS, ...overrides };
}

const NOW = new Date("2026-10-26T15:00:00Z");
const CEILINGS = { anonymous: 5, account: 20 };

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  addSpend.mockResolvedValue(0.01);
  getStoryOrigin.mockResolvedValue("anonymous");
  notify.mockResolvedValue(undefined);
  resetSpendAlerts();
});

afterEach(() => {
  jest.restoreAllMocks();
  addSpend.mockReset();
  bucketTotalOn.mockReset();
  totalsSince.mockReset();
  getStoryOrigin.mockReset();
  notify.mockReset();
});

const alertsOf = (kind: string) => notify.mock.calls.filter(([input]) => input.kind === kind);

describe("recordTextCall", () => {
  it("books a story's call to its story's bucket", async () => {
    getStoryOrigin.mockResolvedValue("account");

    await recordTextCall(textRecord({ storyId: "story-1" }));

    expect(getStoryOrigin).toHaveBeenCalledWith("story-1");
    expect(addSpend).toHaveBeenCalledWith(
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      "account",
      expect.any(Number),
      "text"
    );
    expect(addSpend.mock.calls[0]![2]).toBeGreaterThan(0);
  });

  it("books a call without a story (editor, content filter) to other", async () => {
    await recordTextCall(textRecord());

    expect(getStoryOrigin).not.toHaveBeenCalled();
    expect(addSpend.mock.calls[0]![1]).toBe("other");
  });

  it("records nothing for a call that failed before a reply (a timeout, an outage)", async () => {
    await recordTextCall(
      textRecord({
        ok: false,
        metrics: undefined,
        storyId: "story-1",
        maxOutputTokens: 8_000,
        promptCharacters: 30_000,
        error: { name: "APIConnectionTimeoutError" },
      })
    );

    expect(addSpend).not.toHaveBeenCalled();
  });

  it.each(["length", "content_filter"])(
    "books a reply that failed with %s after it was billed: the whole output cap and the prompt",
    async (finishReason) => {
      getStoryOrigin.mockResolvedValue("account");

      await recordTextCall(
        textRecord({
          ok: false,
          metrics: undefined,
          storyId: "story-1",
          maxOutputTokens: 8_000,
          promptCharacters: 30_000,
          error: { name: "LengthFinishReasonError", finishReason },
        })
      );

      const expected = textCallCostUsd("gpt-6-luna", {
        inputTokens: 10_000,
        cachedTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 8_000,
      });
      expect(addSpend).toHaveBeenCalledWith(expect.any(String), "account", expected, "text");
      expect(expected).toBeGreaterThan(0);
    }
  );

  it("never throws into the model call when the store fails", async () => {
    addSpend.mockRejectedValue(new Error("connection refused"));

    await expect(recordTextCall(textRecord())).resolves.toBeUndefined();
  });
});

describe("recordImageCall", () => {
  it("books an in-game image to its story's bucket and an editor image to other", async () => {
    getStoryOrigin.mockResolvedValue("anonymous");
    const usage = { inputTextTokens: 500, inputImageTokens: 0, outputTokens: 439 };

    await recordImageCall({ storyId: "story-2" }, "gpt-image-2.5-flare", usage);
    await recordImageCall({ bucket: "other" }, "gpt-image-2.5-sunburst", usage);

    expect(addSpend.mock.calls.map((call) => [call[1], call[3]])).toEqual([
      ["anonymous", "image"],
      ["other", "image"],
    ]);
  });

  it("books an image the API's moderation refused at the conservative estimate", async () => {
    getStoryOrigin.mockResolvedValue("anonymous");

    await recordRefusedImageCall({ storyId: "story-2" });

    expect(addSpend).toHaveBeenCalledWith(
      expect.any(String),
      "anonymous",
      REFUSED_IMAGE_ESTIMATE_USD,
      "image"
    );
  });
});

describe("isOverCeiling", () => {
  it("only records while no ceiling is set", async () => {
    expect(await isOverCeiling("anonymous", { anonymous: null, account: null }, NOW)).toBe(false);
    expect(bucketTotalOn).not.toHaveBeenCalled();
  });

  it("is false under the ceiling and true at or over it", async () => {
    bucketTotalOn.mockResolvedValueOnce(4.99);
    expect(await isOverCeiling("anonymous", CEILINGS, NOW)).toBe(false);

    bucketTotalOn.mockResolvedValueOnce(5);
    expect(await isOverCeiling("anonymous", CEILINGS, NOW)).toBe(true);

    bucketTotalOn.mockResolvedValueOnce(25);
    expect(await isOverCeiling("account", CEILINGS, NOW)).toBe(true);
    expect(bucketTotalOn).toHaveBeenLastCalledWith("2026-10-26", "account");
  });

  it("refuses everything in a bucket whose ceiling is 0", async () => {
    bucketTotalOn.mockResolvedValueOnce(0);

    expect(await isOverCeiling("account", { anonymous: null, account: 0 }, NOW)).toBe(true);
  });

  it("never ceilings other", async () => {
    expect(await isOverCeiling("other", { anonymous: 0, account: 0 }, NOW)).toBe(false);
  });

  it("lets requests through when the store can't be read", async () => {
    bucketTotalOn.mockRejectedValueOnce(new Error("connection refused"));

    expect(await isOverCeiling("anonymous", CEILINGS, NOW)).toBe(false);
  });
});

describe("the spend alerts", () => {
  const NEAR = CEILINGS.anonymous * SPEND_NEAR_SHARE;

  it("raise spend_ceiling_near once, insert-only per bucket and day, when a booking crosses 80% of the ceiling", async () => {
    addSpend.mockResolvedValueOnce(NEAR + REFUSED_IMAGE_ESTIMATE_USD / 2);
    addSpend.mockResolvedValueOnce(NEAR + REFUSED_IMAGE_ESTIMATE_USD * 1.5);

    await recordRefusedImageCall({ storyId: "story-2" }, CEILINGS);
    await recordRefusedImageCall({ storyId: "story-2" }, CEILINGS);

    expect(alertsOf("spend_ceiling_near")).toHaveLength(1);
    const [input, options] = alertsOf("spend_ceiling_near")[0]!;
    expect(input.repeatKey).toMatch(/^spend-ceiling-near:anonymous:\d{4}-\d{2}-\d{2}$/);
    expect(input.message).toContain("US$5.00");
    expect(options).toEqual({ reopen: false });
  });

  it("raise nothing for a booking below 80%, for other, or without a ceiling", async () => {
    addSpend.mockResolvedValueOnce(NEAR - 0.01);
    await recordRefusedImageCall({ storyId: "story-2" }, CEILINGS);

    addSpend.mockResolvedValueOnce(100);
    await recordRefusedImageCall({ bucket: "other" }, CEILINGS);

    addSpend.mockResolvedValueOnce(NEAR + 0.01);
    await recordRefusedImageCall({ storyId: "story-2" }, { anonymous: null, account: null });

    expect(notify).not.toHaveBeenCalled();
  });

  it("raise spend_ceiling_reached once per bucket and day while the ceiling turns requests away", async () => {
    bucketTotalOn.mockResolvedValue(5.2);

    await isOverCeiling("anonymous", CEILINGS, NOW);
    await isOverCeiling("anonymous", CEILINGS, NOW);
    await isOverCeiling("anonymous", CEILINGS, new Date("2026-10-27T01:00:00Z"));

    const reached = alertsOf("spend_ceiling_reached");
    expect(reached.map(([input]) => input.repeatKey)).toEqual([
      "spend-ceiling-reached:anonymous:2026-10-26",
      "spend-ceiling-reached:anonymous:2026-10-27",
    ]);
    expect(reached[0]![1]).toEqual({ reopen: false });
    expect(reached[0]![0].message).toContain("SPEND_CEILING_ANONYMOUS_USD_PER_DAY");
  });

  it("raise nothing while the bucket is under its ceiling", async () => {
    bucketTotalOn.mockResolvedValue(4.99);

    await isOverCeiling("anonymous", CEILINGS, NOW);

    expect(notify).not.toHaveBeenCalled();
  });
});

describe("imagesAllowedFor", () => {
  it("allows a story's images only while its bucket is under its ceiling", async () => {
    getStoryOrigin.mockResolvedValue("account");
    bucketTotalOn.mockResolvedValueOnce(20);

    expect(await imagesAllowedFor("story-3", CEILINGS, NOW)).toBe(false);

    bucketTotalOn.mockResolvedValueOnce(19);
    expect(await imagesAllowedFor("story-3", CEILINGS, NOW)).toBe(true);
  });
});

describe("resolveSpendCeilings", () => {
  it("reads unset as no ceiling and a number of dollars as the ceiling", () => {
    expect(resolveSpendCeilings({})).toEqual({ anonymous: null, account: null });
    expect(
      resolveSpendCeilings({
        SPEND_CEILING_ANONYMOUS_USD_PER_DAY: "5",
        SPEND_CEILING_ACCOUNT_USD_PER_DAY: "0",
      })
    ).toEqual({ anonymous: 5, account: 0 });
  });

  it.each(["abc", "-1"])("refuses %s, naming the setting", (raw) => {
    expect(() => resolveSpendCeilings({ SPEND_CEILING_ACCOUNT_USD_PER_DAY: raw })).toThrow(
      /SPEND_CEILING_ACCOUNT_USD_PER_DAY/
    );
  });
});

describe("spendTotals", () => {
  it("sums today and this month per bucket, with each ceiling", async () => {
    totalsSince.mockResolvedValue([
      { day: "2026-10-02", bucket: "anonymous", usd: 1.5, textCalls: 10, imageCalls: 2 },
      { day: "2026-10-26", bucket: "anonymous", usd: 0.25, textCalls: 3, imageCalls: 1 },
      { day: "2026-10-26", bucket: "other", usd: 2, textCalls: 4, imageCalls: 0 },
    ]);

    const totals = await spendTotals(CEILINGS, NOW);

    expect(totalsSince).toHaveBeenCalledWith("2026-10-01");
    expect(totals.today).toBe("2026-10-26");
    expect(totals.buckets.anonymous.today).toEqual({ usd: 0.25, textCalls: 3, imageCalls: 1 });
    expect(totals.buckets.anonymous.month).toEqual({ usd: 1.75, textCalls: 13, imageCalls: 3 });
    expect(totals.buckets.account.month).toEqual({ usd: 0, textCalls: 0, imageCalls: 0 });
    expect(totals.buckets.other.today.usd).toBe(2);
    expect(totals.buckets.anonymous.ceilingUsdPerDay).toBe(5);
    expect(totals.buckets.other.ceilingUsdPerDay).toBeNull();
  });
});
