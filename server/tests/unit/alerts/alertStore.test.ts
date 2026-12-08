import { beforeEach, describe, expect, it, jest } from "@jest/globals";

/*
 * The alert store: a repeat of a repeat key folds into its one row (reopened
 * and unseen again, or skipped when insert-only), old seen rows are pruned,
 * and an alert's push is claimed and released on its marker so a repeat
 * pushes at most once in 24 hours while unseen.
 */

const mockQuery = jest.fn<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>>();
jest.unstable_mockModule("../../../src/shared/db.js", () => ({
  getDb: () => ({ query: mockQuery }),
}));

const {
  ALERT_RETENTION_DAYS,
  claimAlertPush,
  countUnseenAlerts,
  listAlerts,
  markAlertSeen,
  markAllAlertsSeen,
  MAX_ALERT_MESSAGE_LENGTH,
  recordAlert,
  releaseAlertPush,
  truncateAlertMessage,
} = await import("../../../src/alerts/alertStore.js");

const ALERT = {
  kind: "story_turn_failed",
  severity: "warning" as const,
  title: "Story turns failing",
  message: "A turn failed.",
  link: "/admin/stories",
  repeatKey: "story-turn-failed",
};

beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [] });
});

describe("truncateAlertMessage", () => {
  it("keeps a message within the limit as it is", () => {
    expect(truncateAlertMessage("short")).toBe("short");
  });

  it("cuts a long message to the limit with an ellipsis, never splitting a surrogate pair", () => {
    const message = "a".repeat(MAX_ALERT_MESSAGE_LENGTH - 2) + "🙂".repeat(10);

    const cut = truncateAlertMessage(message);

    expect(cut.length).toBeLessThanOrEqual(MAX_ALERT_MESSAGE_LENGTH);
    expect(cut.endsWith("…")).toBe(true);
    const last = cut.charCodeAt(cut.length - 2);
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
  });
});

describe("recordAlert", () => {
  it("upserts on the repeat key, reopening the row and clearing the marker only of an alert seen before", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: "alert-1" }] });

    expect(await recordAlert(ALERT)).toEqual({ id: "alert-1" });

    const [sql, params] = mockQuery.mock.calls[0]!;
    expect(sql).toMatch(/INSERT INTO owner_alerts/);
    expect(sql).toMatch(/ON CONFLICT \(repeat_key\) DO UPDATE SET/);
    expect(sql).toMatch(/count = owner_alerts\.count \+ 1/);
    expect(sql).toMatch(/seen_at = NULL/);
    expect(sql).toMatch(/pushed_at = CASE WHEN owner_alerts\.seen_at IS NOT NULL THEN NULL ELSE owner_alerts\.pushed_at END/);
    expect(params?.slice(1)).toEqual([
      "story_turn_failed",
      "warning",
      "Story turns failing",
      "A turn failed.",
      "/admin/stories",
      "story-turn-failed",
    ]);
  });

  it("skips an insert-only repeat: nothing changes and nothing is returned to push", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    expect(await recordAlert(ALERT, { reopen: false })).toBeNull();
    expect(mockQuery.mock.calls[0]?.[0]).toMatch(/ON CONFLICT \(repeat_key\) DO NOTHING/);
  });

  it("stores the message cut to the limit", async () => {
    await recordAlert({ ...ALERT, message: "x".repeat(MAX_ALERT_MESSAGE_LENGTH * 2) });

    expect(String(mockQuery.mock.calls[0]?.[1]?.[4]).length).toBeLessThanOrEqual(MAX_ALERT_MESSAGE_LENGTH);
  });

  it("prunes seen alerts past the retention, never unseen ones", async () => {
    await recordAlert(ALERT);

    const [sql, params] = mockQuery.mock.calls[1]!;
    expect(sql).toMatch(/DELETE FROM owner_alerts\s+WHERE seen_at IS NOT NULL AND last_occurred_at < now\(\) - make_interval\(days => \$1\)/);
    expect(params).toEqual([ALERT_RETENTION_DAYS]);
  });
});

describe("claiming and releasing a push", () => {
  it("claims only an alert never pushed or pushed long enough ago, reading the old marker in the same statement", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ claimed: "2026-12-08 15:00:00.123456+00", previous: "2026-12-07 09:00:00.5+00" }],
    });

    const claim = await claimAlertPush("alert-1", 24);

    expect(claim).toEqual({ id: "alert-1", claimed: "2026-12-08 15:00:00.123456+00", previous: "2026-12-07 09:00:00.5+00" });
    const [sql, params] = mockQuery.mock.calls[0]!;
    expect(sql).toMatch(/a\.pushed_at IS NULL OR a\.pushed_at < now\(\) - make_interval\(hours => \$2\)/);
    expect(sql).toMatch(/FROM owner_alerts AS old/);
    expect(params).toEqual(["alert-1", 24]);
  });

  it("is refused while the alert was pushed within the window", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    expect(await claimAlertPush("alert-1", 24)).toBeNull();
  });

  it("puts the old marker back only while the row still holds the one the claim wrote", async () => {
    await releaseAlertPush({ id: "alert-1", claimed: "2026-12-08 15:00:00.123456+00", previous: null });

    const [sql, params] = mockQuery.mock.calls[0]!;
    expect(sql).toMatch(/SET pushed_at = \$2::timestamptz\s+WHERE id = \$1 AND pushed_at = \$3::timestamptz/);
    expect(params).toEqual(["alert-1", null, "2026-12-08 15:00:00.123456+00"]);
  });
});

describe("the Notices page's reads and marks", () => {
  const row = {
    id: "alert-1",
    kind: "process_crash",
    severity: "critical",
    title: "Server crashed",
    message: "uncaughtException: TypeError.",
    link: null,
    count: 3,
    first_occurred_at: new Date("2026-12-07T10:00:00Z"),
    last_occurred_at: new Date("2026-12-08T10:00:00Z"),
    seen_at: null,
  };

  it("lists the newest first, all or only the unseen, with times as ISO strings", async () => {
    mockQuery.mockResolvedValue({ rows: [row] });

    const [alert] = await listAlerts(true, 200);
    await listAlerts(false, 200);

    expect(alert).toEqual({
      id: "alert-1",
      kind: "process_crash",
      severity: "critical",
      title: "Server crashed",
      message: "uncaughtException: TypeError.",
      link: null,
      count: 3,
      firstOccurredAt: "2026-12-07T10:00:00.000Z",
      lastOccurredAt: "2026-12-08T10:00:00.000Z",
      seenAt: null,
    });
    expect(mockQuery.mock.calls[0]?.[0]).toMatch(/WHERE seen_at IS NULL/);
    expect(mockQuery.mock.calls[1]?.[0]).not.toMatch(/WHERE seen_at IS NULL/);
    expect(mockQuery.mock.calls[0]?.[0]).toMatch(/ORDER BY last_occurred_at DESC/);
  });

  it("counts the unseen alerts and the critical ones among them", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ unseen: 4, unseen_critical: 1 }] });

    expect(await countUnseenAlerts()).toEqual({ unseen: 4, unseenCritical: 1 });
  });

  it("marks one seen, keeping when it was first seen, and answers null for an unknown id", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ ...row, seen_at: new Date("2026-12-08T11:00:00Z") }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    expect((await markAlertSeen("alert-1"))?.seenAt).toBe("2026-12-08T11:00:00.000Z");
    expect(await markAlertSeen("no-such-alert")).toBeNull();
    expect(mockQuery.mock.calls[0]?.[0]).toMatch(/SET seen_at = COALESCE\(seen_at, now\(\)\)/);
  });

  it("marks every unseen alert seen and says how many", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 5 });

    expect(await markAllAlertsSeen()).toBe(5);
    expect(mockQuery.mock.calls[0]?.[0]).toMatch(/WHERE seen_at IS NULL/);
  });
});
