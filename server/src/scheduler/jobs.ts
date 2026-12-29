import { Logger } from "shared/logger.js";
import { scheduledJobsEnabled } from "server/config.js";
import { storyRetentionJob } from "server/stories/storyRetention.js";
import { expiredSessionsJob } from "server/users/expiredSessionsJob.js";
import { JobScheduler, type ScheduledJob } from "./scheduler.js";

/**
 * Every scheduled job. To add one, write a module that exports a
 * ScheduledJob (a name, an interval and a run that returns counts) and list
 * it here.
 */
export const SCHEDULED_JOBS: readonly ScheduledJob[] = [
  expiredSessionsJob,
  storyRetentionJob,
];

const logger = Logger.forService("Scheduler");

/** Starts the jobs, unless SCHEDULED_JOBS=off; returns the running scheduler or null. */
export function startScheduledJobs(
  jobs: readonly ScheduledJob[] = SCHEDULED_JOBS,
  scheduler: JobScheduler = new JobScheduler()
): JobScheduler | null {
  if (!scheduledJobsEnabled()) {
    logger.log("Scheduled jobs are off (SCHEDULED_JOBS=off)");
    return null;
  }
  for (const job of jobs) scheduler.register(job);
  scheduler.start();
  logger.log(`Scheduled jobs started: ${scheduler.jobNames().join(", ")}`);
  return scheduler;
}
