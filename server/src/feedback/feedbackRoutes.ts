import express, { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { saveFeedback } from "server/feedback/FeedbackService.js";
import { sendSuccess, sendError } from "shared/responseUtils.js";
import { SubmitFeedbackRequest } from "core/types/api.js";
import { Logger } from "shared/logger.js";
import { isAdminUser, verifyUser } from "users/authMiddleware.js";
import { notify } from "server/alerts/notify.js";

const router = express.Router();

const submitFeedbackSchema = z.object({
  type: z.enum(["beat", "general", "issue", "suggestion"]),
  rating: z.enum(["positive", "negative"]).nullable(),
  comment: z.string(),
  storyId: z.string().optional(),
  storyTitle: z.string().optional(),
  contactInfo: z.string().optional(),
  storyText: z.string().optional(),
  requestId: z.string().optional(),
});

const RATING_SAID: Record<"positive" | "negative", string> = {
  positive: "Thumbs up",
  negative: "Thumbs down",
};

/**
 * Tells the owner feedback arrived (.context/owner-alerts.md): its kind and
 * rating only, never the comment, contact, story or who sent it, since the
 * push leaves for ntfy. Fire and forget: the answer never waits for it.
 */
function alertFeedbackReceived(
  type: SubmitFeedbackRequest["type"],
  rating: SubmitFeedbackRequest["rating"]
): void {
  void notify({
    kind: "feedback_received",
    title: `New feedback: ${type}`,
    message: rating ? RATING_SAID[rating] : "No rating",
    link: "/admin/feedback",
    push: { type, rating },
  });
}

const FEEDBACK_UNREADABLE =
  "We couldn't send your feedback. Please reload the page and try again.";

// Custom validation middleware
function validateRequest(schema: z.ZodSchema) {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      const validatedData = schema.parse(req.body);
      req.body = validatedData;
      next();
    } catch (error) {
      if (error instanceof z.ZodError) {
        const errorMessage = error.errors
          .map((e) => `${e.path.join(".")}: ${e.message}`)
          .join(", ");
        Logger.Route.error(`Validation error: ${errorMessage}`);
      } else {
        Logger.Route.error("Feedback could not be read", error);
      }
      // The validator's text names fields the person never sees: it stays in the log
      return sendError(res, FEEDBACK_UNREADABLE, 400, req.body?.requestId);
    }
  };
}

// Submit feedback endpoint
router.post(
  "/submit",
  verifyUser({ required: false }),
  validateRequest(submitFeedbackSchema),
  async (req, res) => {
    try {
      const {
        type,
        rating,
        comment,
        storyId,
        storyTitle,
        contactInfo,
        storyText,
        requestId,
      } = req.body as SubmitFeedbackRequest;

      // Get user id if authenticated
      const userId = req.user?.id || null;

      if (userId) {
        Logger.Route.log(`Feedback submitted by authenticated user: ${userId}`);
      }

      const feedbackId = await saveFeedback({
        type,
        rating,
        comment,
        storyId,
        storyTitle,
        contactInfo,
        storyText,
        userId,
      });

      // The owner's own feedback is no sign of use
      if (!isAdminUser(req.user)) alertFeedbackReceived(type, rating);
      return sendSuccess(res, { feedbackId }, requestId);
    } catch (error) {
      return sendError(
        res,
        "Failed to submit feedback",
        500,
        req.body.requestId,
        error
      );
    }
  }
);

export default router;
