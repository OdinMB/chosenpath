import { useCallback, useEffect, useState } from "react";
import {
  PUSH_PRIORITIES,
  type AlertKindPushSetting,
  type AlertPushStatus,
  type PushPriority,
  type TestPushResult,
} from "core/types/api";
import { Checkbox, LoadingSpinner, PrimaryButton } from "components/ui";
import { adminNoticesApi } from "../adminApi";
import { AdminLink } from "./AdminLink";
import {
  capLine,
  lastFailureLine,
  PRIORITY_LABELS,
  SEVERITY_LABELS,
} from "./noticeFormat";

/*
 * /admin/notices/push: which notices reach the owner's phone through ntfy, and
 * how loudly. Whether push is set up (never the topic or token, which only
 * the API service holds), today's pushes against the daily cap, the last
 * failure, a test push, and each kind's switch and priority, saved at once.
 */

function StatusPanel({
  status,
  onTested,
}: {
  status: AlertPushStatus;
  onTested: () => void;
}) {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestPushResult | null>(null);

  const sendTest = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await adminNoticesApi.sendTestPush());
      onTested();
    } catch {
      // The API client has shown what went wrong
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="p-4 bg-white rounded-lg border border-primary-100 shadow-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-medium text-primary">Push</h2>
        <PrimaryButton
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void sendTest()}
          disabled={!status.configured || testing}
          isLoading={testing}
        >
          Send a test push
        </PrimaryButton>
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
        <dt className="font-medium text-primary">Set up</dt>
        <dd>
          {status.configured
            ? "Yes: pushes go to the topic set on the API service"
            : "No: set NTFY_TOPIC (and NTFY_TOKEN for a reserved topic) on the API service in Render"}
        </dd>
        <dt className="font-medium text-primary">Pushes today</dt>
        <dd>{capLine(status.cap)}</dd>
        <dt className="font-medium text-primary">Last failure</dt>
        <dd>{lastFailureLine(status.lastFailure)}</dd>
      </dl>
      {result && (
        <p role="status" className="text-sm text-gray-700">
          {result.ok
            ? "Test push sent. Check the phone."
            : `The test push failed: ${result.reason}.`}
        </p>
      )}
    </section>
  );
}

/**
 * The columns the heads and every kind share: stacked below lg, then the
 * notice and three fixed columns (fixed, so the heads' grid lines up with
 * each kind's; the priority column fits the longest priority's name).
 */
const KIND_COLUMNS = "gap-2 lg:grid-cols-[minmax(0,1fr)_5rem_19rem_4.5rem] lg:gap-x-4 lg:items-start";

function KindRow({
  setting,
  onChange,
}: {
  setting: AlertKindPushSetting;
  onChange: (kind: string, next: { enabled: boolean; priority: PushPriority }) => void;
}) {
  const switchId = `push-${setting.kind}-enabled`;
  const priorityId = `push-${setting.kind}-priority`;
  return (
    <li className={`grid ${KIND_COLUMNS} border-t border-primary-100 py-3`}>
      <div>
        <h3 className="font-medium text-primary">{setting.label}</h3>
        <div className="text-xs text-gray-600">
          {SEVERITY_LABELS[setting.severity]}
          {setting.severity === "critical" && " · always pushes, even past the daily cap"}
          {setting.dailyCap !== null && ` · at most ${setting.dailyCap} a day`}
        </div>
        <p className="mt-1 text-sm text-gray-700">{setting.description}</p>
      </div>
      {/* A row of its own under the description on narrower screens; its three cells take the grid's columns from lg up */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 lg:contents">
        <label htmlFor={switchId} className="inline-flex items-center gap-2 text-sm lg:pt-1">
          <Checkbox
            id={switchId}
            checked={setting.enabled}
            onChange={(event) => onChange(setting.kind, { enabled: event.target.checked, priority: setting.priority })}
          />
          Push<span className="sr-only">{` ${setting.label}`}</span>
        </label>
        <div className="min-w-0 max-w-full">
          <label htmlFor={priorityId} className="sr-only">
            {`Priority for ${setting.label}`}
          </label>
          <select
            id={priorityId}
            value={setting.priority}
            disabled={!setting.enabled}
            onChange={(event) =>
              onChange(setting.kind, { enabled: setting.enabled, priority: Number(event.target.value) as PushPriority })
            }
            className="max-w-full lg:w-full rounded-md border border-gray-300 bg-white py-1 pl-2 pr-8 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:text-gray-400"
          >
            {PUSH_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {PRIORITY_LABELS[priority]}
              </option>
            ))}
          </select>
        </div>
        <span className="text-xs text-gray-600 lg:pt-1.5">
          {setting.isDefault ? "Default" : "Changed"}
        </span>
      </div>
    </li>
  );
}

export function NoticePushPage() {
  const [status, setStatus] = useState<AlertPushStatus | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setStatus(await adminNoticesApi.getPushStatus());
    } catch {
      // The API client has shown what went wrong
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const replaceKind = (saved: AlertKindPushSetting) =>
    setStatus((current) =>
      current && { ...current, kinds: current.kinds.map((kind) => (kind.kind === saved.kind ? saved : kind)) }
    );

  const changeKind = async (kind: string, next: { enabled: boolean; priority: PushPriority }) => {
    const before = status?.kinds.find((entry) => entry.kind === kind);
    if (!before) return;
    // Shown at once; put back if the save fails
    replaceKind({ ...before, ...next });
    try {
      replaceKind(await adminNoticesApi.updatePushSetting(kind, next));
    } catch {
      // The API client has shown what went wrong
      replaceKind(before);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <AdminLink to="/admin/notices">Back to Notices</AdminLink>
        <h1 className="text-xl font-semibold text-secondary">Push settings</h1>
        <p className="text-sm text-gray-700">
          Notices also reach your phone through ntfy. A kind switched off still shows on the Notices page.
        </p>
      </div>
      {!status && !failed && <LoadingSpinner message="Loading the push settings" />}
      {failed && <p className="text-sm text-gray-700">The push settings couldn't be loaded.</p>}
      {status && (
        <>
          <StatusPanel status={status} onTested={() => void load()} />
          <section className="p-4 bg-white rounded-lg border border-primary-100 shadow-sm space-y-3">
            <h2 className="text-lg font-medium text-primary">Kinds</h2>
            <div aria-hidden="true" className={`hidden lg:grid ${KIND_COLUMNS} text-sm font-medium text-primary`}>
              <span>Notice</span>
              <span>On</span>
              <span>Priority</span>
              <span>Setting</span>
            </div>
            <ul>
              {status.kinds.map((setting) => (
                <KindRow key={setting.kind} setting={setting} onChange={(kind, next) => void changeKind(kind, next)} />
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
