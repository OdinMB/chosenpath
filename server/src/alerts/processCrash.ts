import { Logger } from "shared/logger.js";
import { notify, type AlertInput } from "./notify.js";

/*
 * The crash handlers (index.ts installs them first thing): an uncaught
 * exception or an unhandled rejection is logged with its stack, raises the
 * process_crash alert (best effort, bounded wait), and exits with 1 so Render
 * restarts the instance, as Node's own crash would. What changes is the alert.
 */

const log = Logger.forService("Process");

/** How long a crash waits for its alert (the database may be the cause) before exiting. */
export const CRASH_EXIT_WAIT_MS = 3000;

export type CrashKind = "uncaughtException" | "unhandledRejection";

/**
 * The alert for a crash. It names the handler and the error's class and code,
 * never its message: an arbitrary error's text can quote a person's data. The
 * stack trace is in the log line written just before.
 */
export function crashAlert(kind: CrashKind, reason: unknown): AlertInput {
  const type = reason instanceof Error ? reason.name || "Error" : typeof reason;
  const rawCode = reason instanceof Error ? (reason as Error & { code?: unknown }).code : undefined;
  const code = typeof rawCode === "string" && /^[A-Z0-9_]+$/.test(rawCode) ? ` (${rawCode})` : "";
  return {
    kind: "process_crash",
    title: "Server crashed",
    message: `${kind}: ${type}${code}. The process exited and Render restarts it; the stack trace is in the server log ("[Process]").`,
    link: "/admin/notices",
    repeatKey: "process-crash",
  };
}

/** Resolves when `work` settles or after `ms`, whichever comes first; never rejects. */
function settleWithin(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
    work.then(
      () => resolve(),
      () => resolve()
    );
  });
}

let handling = false;

/**
 * A fatal process error: log it, raise the alert (bounded wait), exit with 1.
 * A second fatal error while the first is handled exits at once.
 */
export async function handleCrash(
  kind: CrashKind,
  reason: unknown,
  exit: (code: number) => void = (code) => process.exit(code)
): Promise<void> {
  if (handling) {
    log.error(`second fatal error (${kind}) while handling the first, exiting now`, reason);
    exit(1);
    return;
  }
  handling = true;
  log.error(`fatal process error (${kind}), exiting`, reason);
  await settleWithin(notify(crashAlert(kind, reason)), CRASH_EXIT_WAIT_MS);
  exit(1);
}

/** Test-only: forget a crash being handled. */
export function resetCrashState(): void {
  handling = false;
}

/** Registers the process-level handlers; called once, from index.ts. */
export function installCrashHandlers(): void {
  process.on("uncaughtException", (error) => void handleCrash("uncaughtException", error));
  process.on("unhandledRejection", (reason) => void handleCrash("unhandledRejection", reason));
}
