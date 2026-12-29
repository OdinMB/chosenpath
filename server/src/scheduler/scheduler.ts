import { Logger } from "shared/logger.js";
import { errorClass } from "server/game/services/retryOnce.js";

/*
 * Scheduled jobs, run in this process (the server runs as one instance).
 * A job is a small module that exports a ScheduledJob; jobs.ts lists them.
 *
 * Each job first runs FIRST_RUN_DELAY_MS after start (unless it says
 * otherwise), then every intervalMs after its previous run ended, so a job
 * never overlaps itself; runNow() skips a job whose run is still going. Each
 * run logs one line: the job's name, how it went, how long it took and the
 * counts it returned. A job that throws is logged by its error's class only
 * (an error's text can quote data), handed to onFailure, and runs again at
 * its next interval; it never stops the other jobs or the server.
 */

/** What a run reports for its log line: counts only, never ids or text. */
export type JobCounts = Record<string, number>;

export interface ScheduledJob {
  /** A short fixed name for the log line, such as "story-retention". */
  readonly name: string;
  /** Time between the end of one run and the start of the next. */
  readonly intervalMs: number;
  /** Time from start() to the first run; FIRST_RUN_DELAY_MS when left out. */
  readonly firstRunDelayMs?: number;
  run(now: number): Promise<JobCounts>;
}

export type RunOutcome =
  | { status: "ok"; counts: JobCounts }
  | { status: "failed"; errorClass: string }
  | { status: "skipped" };

/** Shortly after start, so a deploy's startup work comes first. */
export const FIRST_RUN_DELAY_MS = 2 * 60 * 1000;

type TimerHandle = unknown;

export interface SchedulerDeps {
  now: () => number;
  log: (line: string) => void;
  setTimer: (callback: () => void, delayMs: number) => TimerHandle;
  clearTimer: (timer: TimerHandle) => void;
  /** Told the name of a job whose run threw; its own errors are ignored. */
  onFailure?: (jobName: string, errorClass: string) => void;
}

const logger = Logger.forService("Scheduler");

const defaultDeps: SchedulerDeps = {
  now: Date.now,
  log: (line) => logger.log(line),
  setTimer: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    // A pending job never keeps the process alive
    timer.unref();
    return timer;
  },
  clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

type Entry = { job: ScheduledJob; running: boolean; timer?: TimerHandle };

const formatCounts = (counts: JobCounts): string =>
  Object.entries(counts)
    .map(([name, count]) => `${name}=${count}`)
    .join(" ");

export class JobScheduler {
  private readonly entries = new Map<string, Entry>();
  private started = false;
  private readonly deps: SchedulerDeps;

  constructor(deps: Partial<SchedulerDeps> = {}) {
    this.deps = { ...defaultDeps, ...deps };
  }

  register(job: ScheduledJob): void {
    if (this.entries.has(job.name)) {
      throw new Error(`A job named ${job.name} is already registered`);
    }
    if (!Number.isFinite(job.intervalMs) || job.intervalMs <= 0) {
      throw new Error(`Job ${job.name} needs a positive interval, got ${job.intervalMs}`);
    }
    this.entries.set(job.name, { job, running: false });
    if (this.started) this.schedule(job.name, job.firstRunDelayMs ?? FIRST_RUN_DELAY_MS);
  }

  jobNames(): string[] {
    return [...this.entries.keys()];
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    for (const { job } of this.entries.values()) {
      this.schedule(job.name, job.firstRunDelayMs ?? FIRST_RUN_DELAY_MS);
    }
  }

  stop(): void {
    this.started = false;
    for (const entry of this.entries.values()) {
      if (entry.timer !== undefined) this.deps.clearTimer(entry.timer);
      entry.timer = undefined;
    }
  }

  /** Runs the job now, unless its previous run is still going. Never rejects for a failing job. */
  async runNow(name: string): Promise<RunOutcome> {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`There is no job named ${name}`);
    if (entry.running) {
      this.deps.log(`${name} skipped: the previous run is still going`);
      return { status: "skipped" };
    }

    entry.running = true;
    const startedAt = this.deps.now();
    try {
      const counts = await entry.job.run(startedAt);
      this.deps.log(`${name} ok in ${this.deps.now() - startedAt}ms: ${formatCounts(counts)}`);
      return { status: "ok", counts };
    } catch (error) {
      const failedClass = errorClass(error);
      this.deps.log(`${name} failed in ${this.deps.now() - startedAt}ms (${failedClass})`);
      try {
        this.deps.onFailure?.(name, failedClass);
      } catch {
        // A broken failure hook must not stop the scheduler either
      }
      return { status: "failed", errorClass: failedClass };
    } finally {
      entry.running = false;
    }
  }

  private schedule(name: string, delayMs: number): void {
    const entry = this.entries.get(name);
    if (!entry) return;
    entry.timer = this.deps.setTimer(() => {
      entry.timer = undefined;
      void this.runNow(name).then(() => {
        if (this.started) this.schedule(name, entry.job.intervalMs);
      });
    }, delayMs);
  }
}
