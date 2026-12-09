import { beforeDeadline, DeadlineExceededError } from "shared/deadline.js";
import { Logger } from "shared/logger.js";
import { kindBundleName, kindEntry, kindPushText, type AlertKind, type PushParams } from "./alertKinds.js";
import { pushAlert, pushDeadline, type PushableAlert } from "./alertPush.js";
import { recordAlert, type RecordOptions } from "./alertStore.js";
import { failureReason } from "./failureReason.js";
import { countGoodNews, highlightKey, highlightText, type Highlight } from "./goodNews.js";

/*
 * The one entry point for owner alerts (.context/owner-alerts.md): count a
 * sign of use (goodNews.ts), record the alert for the admin's Notices page,
 * then push it through ntfy when its kind pushes (alertPush.ts). The steps
 * fail independently and none throws, so an alert raised while the database
 * is down still pushes (unless its kind is bundled), and a failed push never
 * loses the stored alert.
 *
 * notify() never rejects, so a caller needs no try/catch; one that must not
 * wait for it (a request handler, a failure path) fires and forgets with
 * `void notify(...)`. A new step must keep this contract.
 *
 * What is pushed comes only from the kind's template and its typed `push`
 * params (alertKinds.ts), never from `title` or `message`. Those are stored
 * for the Notices page and still carry no person's data: no email, username,
 * IP, story or feedback text, nor any text a client sent.
 */

const log = Logger.forService("Alerts");

interface AlertBase<K extends AlertKind> {
  /** What the alert means (alertKinds.ts), which decides how it pushes and what the push says */
  kind: K;
  /** For the Notices page: fixed per kind of alert, or a short phrase from server-side values */
  title: string;
  /** For the Notices page, plain text; stored at most 2,000 characters */
  message: string;
  /** A relative admin path such as "/admin/system" */
  link?: string | null;
  /** A repeat of the key updates its one row instead of adding another; none: every call is its own row */
  repeatKey?: string | null;
}

/** The params of the kind's push template: none for a fixed text, else counts, amounts and names from fixed lists. */
type PushArgument<K extends AlertKind> = [PushParams<K>] extends [void] ? { push?: undefined } : { push: PushParams<K> };

export type AlertInput = { [K in AlertKind]: AlertBase<K> & PushArgument<K> }[AlertKind];

export type { RecordOptions };

/** A sign of use's highlight, or null for none or when the database can't count it. */
async function highlightOf(kind: AlertKind): Promise<Highlight | null> {
  if (!kindEntry(kind).goodNews) return null;
  try {
    return await countGoodNews(kind);
  } catch (error) {
    log.warn(`could not count a ${kind} alert (${failureReason(error)})`);
    return null;
  }
}

/** What the push may say: the kind's template filled from the typed params. */
function pushable(input: AlertInput, highlight: Highlight | null): PushableAlert {
  // The union pairs each kind with its params; the catalog's lookups take them back apart
  const { kind, push } = input as unknown as { kind: AlertKind; push: never };
  const text = kindPushText(kind, push);
  return {
    kind,
    text: highlight ? highlightText(kind, highlight, text) : text,
    bundleName: kindBundleName(kind, push),
    link: input.link ?? null,
    highlight,
  };
}

/** Counts, records and pushes the alert; never rejects and never throws. */
export async function notify(input: AlertInput, options: RecordOptions = {}): Promise<void> {
  try {
    const deadline = pushDeadline(input.kind);
    const highlight = await highlightOf(input.kind);
    const alert = pushable(input, highlight);
    let alertId: string | null = null;
    try {
      const recorded = await beforeDeadline(
        recordAlert(
          {
            kind: input.kind,
            severity: kindEntry(input.kind).severity,
            title: highlight ? alert.text.title : input.title,
            message: input.message,
            link: input.link ?? null,
            repeatKey: highlight ? highlightKey(input.kind, highlight) : input.repeatKey ?? null,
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
    await pushAlert(alert, alertId, { deadline });
  } catch (error) {
    log.warn(`a ${input.kind} alert failed unexpectedly (${failureReason(error)})`);
  }
}
