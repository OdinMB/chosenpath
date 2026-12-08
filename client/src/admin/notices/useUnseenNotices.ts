import { useEffect, useState } from "react";
import type { UnseenAlertCount } from "core/types/api";
import { Logger } from "shared/logger";
import { adminNoticesApi } from "../adminApi";
import { NOTICES_CHANGED_EVENT } from "./noticeFormat";

/**
 * The unseen notices for the admin header's badge: read when the admin pages
 * open, on each move between them (`refreshKey`, the path), and when the
 * Notices page marks some seen. No polling: a failed read shows the API
 * client's pop-up, which a timer would repeat.
 */
export function useUnseenNotices(refreshKey: string): UnseenAlertCount | null {
  const [count, setCount] = useState<UnseenAlertCount | null>(null);

  useEffect(() => {
    let cancelled = false;
    const read = () => {
      adminNoticesApi
        .getUnseenCount()
        .then((result) => {
          if (!cancelled) setCount(result);
        })
        .catch((error) => {
          Logger.Admin.warn("Could not read the unseen notices", error);
        });
    };
    read();
    window.addEventListener(NOTICES_CHANGED_EVENT, read);
    return () => {
      cancelled = true;
      window.removeEventListener(NOTICES_CHANGED_EVENT, read);
    };
  }, [refreshKey]);

  return count;
}
