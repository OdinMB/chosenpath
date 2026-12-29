import type { ScheduledJob } from "server/scheduler/scheduler.js";
import { cleanupExpiredSessions } from "./userService.js";

/** Removes expired sign-in sessions every hour. */
export const expiredSessionsJob: ScheduledJob = {
  name: "expired-sessions",
  intervalMs: 60 * 60 * 1000,
  run: async () => ({ deleted: await cleanupExpiredSessions() }),
};
