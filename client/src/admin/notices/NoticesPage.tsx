import { useCallback, useEffect, useState } from "react";
import type { OwnerAlert, OwnerAlertList } from "core/types/api";
import { LoadingSpinner, PrimaryButton } from "components/ui";
import { adminNoticesApi } from "../adminApi";
import { AdminLink } from "./AdminLink";
import {
  announceNoticesChanged,
  linkLabel,
  occurrenceLine,
  SEVERITY_LABELS,
} from "./noticeFormat";

/*
 * /admin/notices: the owner's alerts (.context/owner-alerts.md), newest
 * first. A repeat of the same problem raises its count instead of adding a
 * row. Marking one or all seen clears the header's badge; a seen problem that
 * happens again comes back unseen. The push settings are one link away.
 */

const SEVERITY_CHIPS: Record<OwnerAlert["severity"], string> = {
  critical: "bg-red-100 text-red-800",
  warning: "bg-amber-100 text-amber-900",
  info: "bg-slate-100 text-slate-700",
};

type Show = "all" | "unseen";

function NoticeItem({
  alert,
  onSeen,
}: {
  alert: OwnerAlert;
  onSeen: (alert: OwnerAlert) => void;
}) {
  const unseen = alert.seenAt === null;
  return (
    <li
      className={`p-4 rounded-lg border shadow-sm space-y-2 ${
        unseen ? "bg-white border-primary-200" : "bg-slate-50 border-slate-200"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${SEVERITY_CHIPS[alert.severity]}`}
            >
              {SEVERITY_LABELS[alert.severity]}
            </span>
            {unseen && (
              <span className="text-xs font-semibold text-primary-700">Unseen</span>
            )}
          </div>
          <h2 className={`text-base ${unseen ? "font-semibold text-primary" : "font-medium text-slate-700"}`}>
            {alert.title}
          </h2>
        </div>
        {unseen && (
          <PrimaryButton
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onSeen(alert)}
            aria-label={`Mark "${alert.title}" seen`}
          >
            Mark seen
          </PrimaryButton>
        )}
      </div>
      <p className="text-sm text-gray-700 whitespace-pre-line">{alert.message}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600">
        <span>{occurrenceLine(alert)}</span>
        {alert.link && (
          <AdminLink to={alert.link}>{linkLabel(alert.link)}</AdminLink>
        )}
      </div>
    </li>
  );
}

export function NoticesPage() {
  const [show, setShow] = useState<Show>("all");
  const [list, setList] = useState<OwnerAlertList | null>(null);
  const [failed, setFailed] = useState(false);
  const [marking, setMarking] = useState(false);

  const load = useCallback(async (which: Show) => {
    setFailed(false);
    try {
      setList(await adminNoticesApi.getNotices(which === "unseen"));
    } catch {
      // The API client has shown what went wrong
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load(show);
  }, [load, show]);

  const markSeen = async (alert: OwnerAlert) => {
    try {
      const seen = await adminNoticesApi.markSeen(alert.id);
      setList((current) =>
        current && {
          unseen: Math.max(0, current.unseen - 1),
          alerts:
            show === "unseen"
              ? current.alerts.filter((item) => item.id !== alert.id)
              : current.alerts.map((item) => (item.id === alert.id ? seen : item)),
        }
      );
      announceNoticesChanged();
    } catch {
      // The API client has shown what went wrong
    }
  };

  const markAllSeen = async () => {
    setMarking(true);
    try {
      await adminNoticesApi.markAllSeen();
      announceNoticesChanged();
      await load(show);
    } catch {
      // The API client has shown what went wrong
    } finally {
      setMarking(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold text-secondary">Notices</h1>
          <p className="text-sm text-gray-700">
            Problems and signs of use the server reported. They never name anyone.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <AdminLink to="/admin/notices/push">Push settings</AdminLink>
          <PrimaryButton
            type="button"
            size="sm"
            onClick={() => void markAllSeen()}
            disabled={!list || list.unseen === 0 || marking}
            isLoading={marking}
          >
            Mark all seen
          </PrimaryButton>
        </div>
      </div>

      <div role="group" aria-label="Which notices" className="inline-flex rounded-md border border-primary-200 bg-white p-0.5 text-sm">
        {(["all", "unseen"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={show === option}
            onClick={() => setShow(option)}
            className={`px-3 py-1 rounded focus:outline-none focus:ring-2 focus:ring-primary-500 ${
              show === option ? "bg-primary-100 font-semibold text-primary-800" : "text-slate-700 hover:text-primary-700"
            }`}
          >
            {option === "all" ? "All" : `Unseen${list ? ` (${list.unseen})` : ""}`}
          </button>
        ))}
      </div>

      {!list && !failed && <LoadingSpinner message="Loading the notices" />}
      {failed && <p className="text-sm text-gray-700">The notices couldn't be loaded.</p>}
      {list && list.alerts.length === 0 && (
        <p className="text-sm text-gray-700">
          {show === "unseen" ? "Nothing unseen." : "No notices yet."}
        </p>
      )}
      {list && list.alerts.length > 0 && (
        <ul className="space-y-3">
          {list.alerts.map((alert) => (
            <NoticeItem key={alert.id} alert={alert} onSeen={(item) => void markSeen(item)} />
          ))}
        </ul>
      )}
    </div>
  );
}
