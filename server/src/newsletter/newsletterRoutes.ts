import express from "express";
import { subscribeToNewsletter } from "server/newsletter/newsletterService.js";
import { Logger } from "shared/logger.js";
import { notify } from "server/alerts/notify.js";
import {
  sendError,
  sendSuccess,
  sendBadRequest,
} from "shared/responseUtils.js";
import {
  NewsletterSubscriptionRequest,
  NewsletterSubscriptionResponse,
} from "core/types/api.js";

const router = express.Router();

/**
 * Subscribe user to newsletter
 * POST /newsletter/subscribe
 * Body: { email: string }
 */
router.post("/newsletter/subscribe", async (req, res) => {
  const requestId =
    (req.query.requestId as string) ||
    (req.body && req.body.requestId) ||
    "unknown";

  const request = req.body as NewsletterSubscriptionRequest;
  const { email } = request;

  if (!email || typeof email !== "string") {
    Logger.Route.error("Newsletter subscription failed: Email is required");
    return sendBadRequest(res, "Email is required", requestId);
  }

  try {
    const result = await subscribeToNewsletter(email);

    if (result.success) {
      if (!result.alreadySubscribed) {
        // Never the address: the push leaves for ntfy. Fire and forget
        void notify({ kind: "newsletter_signup", title: "Newsletter signup", message: "Someone subscribed to the newsletter." });
      }
      const response: NewsletterSubscriptionResponse = {
        message: result.message,
      };
      return sendSuccess(res, response, requestId);
    } else {
      return sendBadRequest(res, result.message, requestId);
    }
  } catch (error) {
    // The detail stays in the server log; the user gets a plain sentence
    Logger.Route.error("Newsletter subscription failed", error);
    return sendError(res, "Failed to subscribe to newsletter", 500, requestId);
  }
});

export default router;
