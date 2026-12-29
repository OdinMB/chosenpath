import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";

/*
 * The registry of scheduled jobs, and the switch: SCHEDULED_JOBS=off starts
 * none; unset, every registered job is scheduled.
 */

const mockQuery = jest.fn(async () => ({ rows: [], rowCount: 0 }));
jest.unstable_mockModule("../../../src/shared/db.js", () => ({
  getDb: () => ({ query: mockQuery }),
}));
const cleanupExpiredSessions = jest.fn(async () => 3);
jest.unstable_mockModule("../../../src/users/userService.js", () => ({ cleanupExpiredSessions }));

const { SCHEDULED_JOBS, startScheduledJobs } = await import("../../../src/scheduler/jobs.js");
const { JobScheduler } = await import("../../../src/scheduler/scheduler.js");
const { expiredSessionsJob } = await import("../../../src/users/expiredSessionsJob.js");

const HOUR_MS = 60 * 60 * 1000;

function idleScheduler() {
  const timers: number[] = [];
  const scheduler = new JobScheduler({
    log: () => undefined,
    setTimer: (_callback, delayMs) => timers.push(delayMs),
    clearTimer: () => undefined,
  });
  return { scheduler, timers };
}

beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
  delete process.env.SCHEDULED_JOBS;
  jest.restoreAllMocks();
});

describe("SCHEDULED_JOBS", () => {
  it("holds the session cleanup and the story retention, each once", () => {
    expect(SCHEDULED_JOBS.map((job) => job.name)).toEqual(["expired-sessions", "story-retention"]);
  });
});

describe("startScheduledJobs", () => {
  it("registers and schedules every job", () => {
    const { scheduler, timers } = idleScheduler();

    expect(startScheduledJobs(SCHEDULED_JOBS, scheduler)).toBe(scheduler);
    expect(scheduler.jobNames()).toEqual(["expired-sessions", "story-retention"]);
    expect(timers).toHaveLength(2);
  });

  it("starts nothing when SCHEDULED_JOBS is off", () => {
    process.env.SCHEDULED_JOBS = "off";
    const { scheduler, timers } = idleScheduler();

    expect(startScheduledJobs(SCHEDULED_JOBS, scheduler)).toBeNull();
    expect(scheduler.jobNames()).toEqual([]);
    expect(timers).toHaveLength(0);
  });
});

describe("expiredSessionsJob", () => {
  it("removes expired sessions every hour and reports how many", async () => {
    expect(expiredSessionsJob.intervalMs).toBe(HOUR_MS);
    await expect(expiredSessionsJob.run(0)).resolves.toEqual({ deleted: 3 });
    expect(cleanupExpiredSessions).toHaveBeenCalledTimes(1);
  });
});
