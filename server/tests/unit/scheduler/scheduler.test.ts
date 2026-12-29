import { describe, expect, it, jest } from "@jest/globals";
import {
  FIRST_RUN_DELAY_MS,
  JobScheduler,
  type JobCounts,
  type ScheduledJob,
} from "../../../src/scheduler/scheduler.js";

/*
 * The scheduler runs each registered job on its own interval, in this
 * process: first shortly after start, then every interval after the previous
 * run ended, so a job never overlaps itself. One line is logged per run, and
 * a job that throws is logged and scheduled again without touching the rest.
 */

type Timer = { callback: () => void; delayMs: number; cleared: boolean };

/** Timers the test fires by hand, in place of setTimeout. */
function fakeTimers() {
  const timers: Timer[] = [];
  return {
    timers,
    setTimer: (callback: () => void, delayMs: number) => {
      const timer: Timer = { callback: () => undefined, delayMs, cleared: false };
      // A timer that fired is spent, like a cleared one
      timer.callback = () => {
        timer.cleared = true;
        callback();
      };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer: unknown) => {
      (timer as Timer).cleared = true;
    },
    pending: () => timers.filter((timer) => !timer.cleared),
  };
}

function job(name: string, run: (now: number) => Promise<JobCounts>, intervalMs = 1000): ScheduledJob {
  return { name, intervalMs, run };
}

function scheduler(clock = fakeTimers(), lines: string[] = []) {
  let now = 1_000_000;
  const instance = new JobScheduler({
    now: () => (now += 5),
    log: (line) => lines.push(line),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  return { instance, clock, lines };
}

/** Lets the promises a fired timer started settle. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("JobScheduler", () => {
  it("registers jobs and refuses a second job with the same name", () => {
    const { instance } = scheduler();
    instance.register(job("a", async () => ({})));
    instance.register(job("b", async () => ({})));

    expect(instance.jobNames()).toEqual(["a", "b"]);
    expect(() => instance.register(job("a", async () => ({})))).toThrow(/already registered/);
  });

  it("refuses an interval that is not a positive number of milliseconds", () => {
    const { instance } = scheduler();
    expect(() => instance.register(job("zero", async () => ({}), 0))).toThrow(/interval/);
    expect(() => instance.register(job("nan", async () => ({}), Number.NaN))).toThrow(/interval/);
  });

  it("first runs each job shortly after start, then every interval after its run ended", async () => {
    const { instance, clock } = scheduler();
    const run = jest.fn(async () => ({ deleted: 1 }));
    instance.register({ name: "daily", intervalMs: 86_400_000, run });

    instance.start();
    expect(clock.pending().map((timer) => timer.delayMs)).toEqual([FIRST_RUN_DELAY_MS]);
    expect(run).not.toHaveBeenCalled();

    clock.pending()[0].callback();
    await settle();

    expect(run).toHaveBeenCalledTimes(1);
    expect(clock.pending().map((timer) => timer.delayMs)).toEqual([86_400_000]);
  });

  it("honours a job's own first-run delay", () => {
    const { instance, clock } = scheduler();
    instance.register({ name: "late", intervalMs: 1000, firstRunDelayMs: 7, run: async () => ({}) });
    instance.start();
    expect(clock.pending().map((timer) => timer.delayMs)).toEqual([7]);
  });

  it("logs one line per run with the job's counts", async () => {
    const { instance, lines } = scheduler();
    instance.register(job("story-retention", async () => ({ inactive: 3, deleted: 2, failed: 1 })));

    const outcome = await instance.runNow("story-retention");

    expect(outcome).toEqual({ status: "ok", counts: { inactive: 3, deleted: 2, failed: 1 } });
    expect(lines).toEqual(["story-retention ok in 5ms: inactive=3 deleted=2 failed=1"]);
  });

  it("never runs a job while its previous run is still going", async () => {
    const { instance, lines } = scheduler();
    let finish: () => void = () => undefined;
    const run = jest.fn(
      () =>
        new Promise<JobCounts>((resolve) => {
          finish = () => resolve({ done: 1 });
        })
    );
    instance.register(job("slow", run));

    const first = instance.runNow("slow");
    const second = await instance.runNow("slow");
    expect(second).toEqual({ status: "skipped" });
    expect(run).toHaveBeenCalledTimes(1);

    finish();
    await first;
    expect(lines).toEqual(["slow skipped: the previous run is still going", "slow ok in 5ms: done=1"]);

    const third = instance.runNow("slow");
    finish();
    await third;
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("logs a throwing job by its error class only, schedules it again, and keeps the other jobs running", async () => {
    const failures: string[] = [];
    const clock = fakeTimers();
    const lines: string[] = [];
    const instance = new JobScheduler({
      now: () => 0,
      log: (line) => lines.push(line),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onFailure: (name) => failures.push(name),
    });
    const healthy = jest.fn(async () => ({ checked: 4 }));
    instance.register(
      job("broken", async () => {
        throw new TypeError("story 1234 of someone@example.test");
      })
    );
    instance.register(job("healthy", healthy));

    instance.start();
    for (const timer of clock.pending()) timer.callback();
    await settle();

    expect(healthy).toHaveBeenCalledTimes(1);
    expect(lines).toContain("broken failed in 0ms (TypeError)");
    expect(lines.join("\n")).not.toMatch(/1234|example/);
    expect(failures).toEqual(["broken"]);
    // Both are due again
    expect(clock.pending()).toHaveLength(2);
  });

  it("survives a rejected promise from a job and a throwing failure hook", async () => {
    const clock = fakeTimers();
    const lines: string[] = [];
    const instance = new JobScheduler({
      now: () => 0,
      log: (line) => lines.push(line),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onFailure: () => {
        throw new Error("hook broke");
      },
    });
    instance.register(job("rejects", () => Promise.reject("not an error")));

    await expect(instance.runNow("rejects")).resolves.toEqual({ status: "failed", errorClass: "string" });
    expect(lines).toEqual(["rejects failed in 0ms (string)"]);
  });

  it("stops: clears the timers and schedules nothing after a run that was going", async () => {
    const { instance, clock } = scheduler();
    let finish: () => void = () => undefined;
    instance.register(
      job(
        "slow",
        () =>
          new Promise<JobCounts>((resolve) => {
            finish = () => resolve({});
          })
      )
    );

    instance.start();
    clock.pending()[0].callback();
    instance.stop();
    finish();
    await settle();

    expect(clock.pending()).toHaveLength(0);
  });

  it("refuses to run a job it doesn't know", async () => {
    const { instance } = scheduler();
    await expect(instance.runNow("missing")).rejects.toThrow(/no job named missing/);
  });
});
