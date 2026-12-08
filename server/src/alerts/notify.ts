import { beforeDeadline, DeadlineExceededError } from "shared/deadline.js";
import { Logger } from "shared/logger.js";
import { kindEntry, type AlertKind } from "./alertKinds.js";
import { pushAlert, pushDeadline } from "./alertPush.js";
import { recordAlert, type RecordOptions } from "./alertStore.js";
import { failureReason } from "./failureReason.js";

/*
 * The one entry point for owner alerts (.context/owner-alerts.md): record the
 * alert for the admin's Notices page, then push it through ntfy when its kind
 * pushes (alertPush.ts). The steps fail independently and neither throws, so
 * an alert raised while the database is down still pushes, and a failed push
 * never loses the stored alert.
 *
 * notify() never rejects, so a caller needs no try/catch; one that must not
 * wait for it (a request handler, a failure path) fires and forgets with
 * `void notify(...)`. A new step must keep this contract.
 *
 * No title or message may carry a person's data: no email, username, IP, story
 * or feedback text, nor any text a client sent. ntfy keeps a message for 12
 * hours and routes Android delivery through Google.
 */

const log = Logger.forService("Alerts");

export interface AlertInput {
  /** What the alert means (alertKinds.ts), which decides its severity and how it pushes */
  kind: AlertKind;
  /** Fixed per kind of alert, or a short phrase from server-side values */
  title: string;
  /** Plain text; stored at most 2,000 characters */
  message: string;
  /** A relative admin path such as "/admin/system" */
  link?: string | null;
  /** A repeat of the key updates its one row instead of adding another; none: every call is its own row */
  repeatKey?: string | null;
}

export type { RecordOptions };

/** Records the alert, then pushes it; never rejects and never throws. */
export async function notify(input: AlertInput, options: RecordOptions = {}): Promise<void> {
  try {
    const deadline = pushDeadline(input.kind);
    let alertId: string | null = null;
    try {
      const recorded = await beforeDeadline(
        recordAlert(
          {
            kind: input.kind,
            severity: kindEntry(input.kind).severity,
            title: input.title,
            message: input.message,
            link: input.link ?? null,
            repeatKey: input.repeatKey ?? null,
          },
          options
        ),
        deadline
      );
      // An insert-only repeat that was skipped is no new event: it isn't pushed again
      if (!recorded) return;
      alertId = recorded.id;
    } catch (error) {
      if (error instanceof DeadlineExceededError) {
        log.warn(`recording a ${input.kind} alert is slow: pushing without waiting for it`);
      } else {
        log.warn(`could not record a ${input.kind} alert (${failureReason(error)}): pushing it unrecorded`);
      }
    }
    await pushAlert(input, alertId, { deadline });
  } catch (error) {
    log.warn(`a ${input.kind} alert failed unexpectedly (${failureReason(error)})`);
  }
}
