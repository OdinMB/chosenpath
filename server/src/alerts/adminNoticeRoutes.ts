import { Router, type NextFunction, type Request, type Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { z } from "zod";
import type {
  AlertKindPushSetting,
  AlertPushStatus,
  MarkedSeen,
  OwnerAlert,
  OwnerAlertList,
  TestPushResult,
  UnseenAlertCount,
} from "core/types/api.js";
import { verifyAdmin } from "users/authMiddleware.js";
import { sendError, sendSuccess } from "shared/responseUtils.js";
import { Logger } from "shared/logger.js";
import { countUnseenAlerts, listAlerts, markAlertSeen, markAllAlertsSeen } from "./alertStore.js";
import { pushStatus, sendTestPush } from "./alertPush.js";
import { failureReason } from "./failureReason.js";
import { pushConfigured } from "./ntfy.js";
import { updatePushSetting } from "./pushSettings.js";

/*
 * The admin Notices page's API (.context/owner-alerts.md): the alert inbox
 * (list, unseen count, mark seen) and its push settings (status, one kind's
 * override, a test push). Admins only: one guard covers every path under
 * /admin/notices, so a route added here is guarded too. Nothing answers with
 * the ntfy topic or token, and failures are logged by a short reason only.
 */

const router = Router();
const log = Logger.forService("Alerts");

/** The most alerts the page lists. */
const LIST_LIMIT = 200;

function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.set("Cache-Control", "private, no-store");
  next();
}

router.use("/admin/notices", verifyAdmin(), noStore);

const requestIdOf = (req: Request): string =>
  (req.query.requestId as string) || (req.body as { requestId?: string } | undefined)?.requestId || uuidv4();

/** A failed read or write: the reason in the log, a plain sentence in the answer. */
function failed(res: Response, message: string, requestId: string, error: unknown): void {
  log.warn(`${message} (${failureReason(error)})`);
  sendError(res, message, 500, requestId);
}

// The inbox

router.get("/admin/notices", async (req, res) => {
  const requestId = requestIdOf(req);
  try {
    const [alerts, { unseen }] = await Promise.all([
      listAlerts(req.query.show === "unseen", LIST_LIMIT),
      countUnseenAlerts(),
    ]);
    sendSuccess<OwnerAlertList>(res, { alerts, unseen }, requestId);
  } catch (error) {
    failed(res, "Failed to load the notices", requestId, error);
  }
});

router.get("/admin/notices/count", async (req, res) => {
  const requestId = requestIdOf(req);
  try {
    sendSuccess<UnseenAlertCount>(res, await countUnseenAlerts(), requestId);
  } catch (error) {
    failed(res, "Failed to count the notices", requestId, error);
  }
});

router.post("/admin/notices/seen", async (req, res) => {
  const requestId = requestIdOf(req);
  try {
    sendSuccess<MarkedSeen>(res, { marked: await markAllAlertsSeen() }, requestId);
  } catch (error) {
    failed(res, "Failed to mark the notices seen", requestId, error);
  }
});

router.post("/admin/notices/:id/seen", async (req, res) => {
  const requestId = requestIdOf(req);
  try {
    const alert = await markAlertSeen(req.params.id);
    if (!alert) {
      sendError(res, "Notice not found", 404, requestId);
      return;
    }
    sendSuccess<OwnerAlert>(res, alert, requestId);
  } catch (error) {
    failed(res, "Failed to mark the notice seen", requestId, error);
  }
});

// Push settings

router.get("/admin/notices/push", async (req, res) => {
  const requestId = requestIdOf(req);
  try {
    sendSuccess<AlertPushStatus>(res, await pushStatus(), requestId);
  } catch (error) {
    failed(res, "Failed to load the push settings", requestId, error);
  }
});

const kindSettingSchema = z.object({
  enabled: z.boolean(),
  priority: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  delivery: z.enum(["now", "bundled"]),
});

router.put("/admin/notices/push/kinds/:kind", async (req, res) => {
  const requestId = requestIdOf(req);
  const parsed = kindSettingSchema.safeParse(req.body);
  if (!parsed.success) {
    sendError(res, "Send enabled (true or false), a priority from 1 to 5 and a delivery (now or bundled)", 400, requestId);
    return;
  }
  try {
    const result = await updatePushSetting(req.params.kind, parsed.data);
    if ("refused" in result) {
      if (result.refused === "unknown kind") sendError(res, "Unknown alert kind", 404, requestId);
      else sendError(res, result.reason, 400, requestId);
      return;
    }
    sendSuccess<AlertKindPushSetting>(res, result.saved, requestId);
  } catch (error) {
    failed(res, "Failed to save the push setting", requestId, error);
  }
});

router.post("/admin/notices/push/test", async (req, res) => {
  const requestId = requestIdOf(req);
  if (!pushConfigured()) {
    sendError(res, "Push is not configured: set NTFY_TOPIC and NTFY_TOKEN on the API service.", 400, requestId);
    return;
  }
  sendSuccess<TestPushResult>(res, await sendTestPush(), requestId);
});

export default router;
