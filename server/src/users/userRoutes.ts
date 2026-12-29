import express from "express";
import {
  createUser,
  authenticateUser,
  logoutUser,
  updatePassword,
  refreshTokenPermissions,
} from "users/userService.js";
import { LOGIN_REFUSED_LINE } from "users/authMessages.js";
import { verifyRegularUser, verifyUser } from "users/authMiddleware.js";
import { Logger } from "shared/logger.js";
import {
  sendSuccess,
  sendError,
  sendBadRequest,
  sendUnauthorized,
  sendRateLimited,
} from "shared/responseUtils.js";
import {
  RegisterUserRequest,
  LoginUserRequest,
  PasswordUpdateRequest,
} from "core/types/api.js";
import {
  getStoryFeed,
  getStoryPlayerByCode,
} from "server/stories/userStoryService.js";
import { storyDbService } from "server/stories/StoryDbService.js";
import { claimRateLimitForRequest } from "shared/rateLimiter.js";
import { API_CONFIG } from "server/config.js";
import { notify } from "server/alerts/notify.js";

const router = express.Router();

// Password criteria utility functions
const MIN_PASSWORD_LENGTH = 8;
const hasMinLength = (pw: string) => pw.length >= MIN_PASSWORD_LENGTH;
const hasLowercase = (pw: string) => /[a-z]/.test(pw);
const hasUppercase = (pw: string) => /[A-Z]/.test(pw);
const hasNumber = (pw: string) => /\d/.test(pw);
const hasSpecialChar = (pw: string) =>
  /[!@#$%^&*()_+\-=[\]{};':"|,.<>/?]/.test(pw);

/**
 * Register a new user
 * POST /auth/register
 */
router.post("/auth/register", async (req, res) => {
  const requestId = req.body?.requestId || "unknown";
  const { email, username, password } = req.body as RegisterUserRequest;

  if (!email || !username || !password) {
    return sendBadRequest(
      res,
      "Email, username, and password are required",
      requestId
    );
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return sendBadRequest(res, "Invalid email format", requestId);
  }

  const passwordCheck = {
    minLength: hasMinLength(password),
    lowercase: hasLowercase(password),
    uppercase: hasUppercase(password),
    number: hasNumber(password),
    specialChar: hasSpecialChar(password),
  };

  const criteriaMetCount = [
    passwordCheck.lowercase,
    passwordCheck.uppercase,
    passwordCheck.number,
    passwordCheck.specialChar,
  ].filter(Boolean).length;

  if (!passwordCheck.minLength || criteriaMetCount < 3) {
    // Construct a detailed message or a generic one
    const errorDetail: string[] = [];
    if (!passwordCheck.minLength)
      errorDetail.push(`be at least ${MIN_PASSWORD_LENGTH} characters`);
    if (criteriaMetCount < 3) {
      const unmetSubCriteria: string[] = [];
      if (!passwordCheck.lowercase) unmetSubCriteria.push("lowercase letter");
      if (!passwordCheck.uppercase) unmetSubCriteria.push("uppercase letter");
      if (!passwordCheck.number) unmetSubCriteria.push("number");
      if (!passwordCheck.specialChar)
        unmetSubCriteria.push("special character");
      errorDetail.push(
        `contain at least 3 of: ${unmetSubCriteria.slice(0, 2).join(", ")}${
          unmetSubCriteria.length > 2 ? "..." : ""
        }`
      ); // Keep it concise
    }

    return sendBadRequest(
      res,
      `Password must be 8+ characters and meet at least 3 of: lowercase, uppercase, number, or special character.`, // Generic message for client
      // `Password validation failed: ${errorDetail.join('; ')}`, // More detailed message for server log or specific client needs
      requestId
    );
  }

  // Counted before the account is written, so parallel sign-ups meet the same cap
  const claim = claimRateLimitForRequest(req, "register");
  if (!claim.claimed) {
    return sendRateLimited(res, claim.rateLimit, requestId);
  }

  try {
    const user = await createUser(email, username, password);
    // Nothing about who: the push leaves for ntfy. Fire and forget
    void notify({ kind: "account_created", title: "New account", message: "Someone created an account.", link: "/admin/users" });
    return sendSuccess(res, { user }, requestId);
  } catch (error) {
    // Only a created account counts: a rejected sign-up created nothing
    claim.refund();
    Logger.Route.error("User registration failed", error);
    const errorMessage =
      error instanceof Error ? error.message : "Registration failed";
    if (errorMessage === "Email already in use") {
      return sendBadRequest(
        res,
        "Email already in use. Please choose a different email.",
        requestId
      );
    }
    if (errorMessage === "Username already taken") {
      return sendBadRequest(
        res,
        "Username already taken. Please choose a different username.",
        requestId
      );
    }
    if (errorMessage.includes("already")) {
      return sendBadRequest(res, errorMessage, requestId);
    }
    return sendError(
      res,
      "An unexpected error occurred during registration.",
      500,
      requestId
    );
  }
});

/**
 * Login user
 * POST /auth/login
 */
router.post("/auth/login", async (req, res) => {
  const requestId = req.body?.requestId || "unknown";
  const { email, password, rememberMe } = req.body as LoginUserRequest;

  if (!email || !password) {
    return sendBadRequest(res, "Email and password are required", requestId);
  }

  // Failed logins per address: counted while the check runs, handed back on success
  const claim = claimRateLimitForRequest(req, "login");
  if (!claim.claimed) {
    return sendRateLimited(res, claim.rateLimit, requestId);
  }

  try {
    const result = await authenticateUser(email, password, rememberMe);
    claim.refund();
    res.cookie("authToken", result.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      expires: new Date(result.expiresAt),
      path: "/",
      domain:
        process.env.NODE_ENV === "production"
          ? `.${API_CONFIG.DEFAULT_DOMAIN}`
          : undefined,
    });
    return sendSuccess(res, { user: result.user }, requestId);
  } catch (error) {
    Logger.Route.warn(`Login failed for email: ${email}`);
    if (error instanceof Error && error.message === LOGIN_REFUSED_LINE) {
      return sendUnauthorized(res, LOGIN_REFUSED_LINE, requestId);
    }
    // Anything else is the server's failure: its text stays in the log
    Logger.Route.error("Login could not be checked", error);
    return sendUnauthorized(
      res,
      "We couldn't sign you in just now. Please try again in a moment.",
      requestId
    );
  }
});

/**
 * Logout user
 * POST /auth/logout
 */
router.post("/auth/logout", verifyUser(), async (req, res) => {
  const requestId = req.body?.requestId || "unknown";
  const token = req.cookies.authToken;

  if (!token) {
    return sendUnauthorized(res, "No active session", requestId);
  }

  try {
    await logoutUser(token);
    res.clearCookie("authToken", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "none",
      path: "/",
    });
    return sendSuccess(res, { message: "Logged out successfully" }, requestId);
  } catch (error) {
    Logger.Route.error("Logout failed", error);
    return sendError(res, "Failed to log out", 500, requestId);
  }
});

/**
 * Get current user
 * GET /auth/me
 */
router.get("/auth/me", verifyUser({ required: false }), (req, res) => {
  const requestId = (req.query.requestId as string) || "unknown";

  // User is now always returned with permissions included from verifyToken
  return sendSuccess(res, { user: req.user || null }, requestId);
});

/**
 * Update password
 * POST /auth/password
 */
router.post("/auth/password", verifyRegularUser(), async (req, res) => {
  const requestId = req.body?.requestId || "unknown";
  const { currentPassword, newPassword } = req.body as PasswordUpdateRequest;

  if (!currentPassword || !newPassword) {
    return sendBadRequest(
      res,
      "Current password and new password are required",
      requestId
    );
  }

  if (newPassword.length < 8) {
    return sendBadRequest(
      res,
      "New password must be at least 8 characters long",
      requestId
    );
  }

  try {
    if (!req.user) {
      return sendUnauthorized(res, "Authentication required", requestId);
    }
    await updatePassword(req.user.id, currentPassword, newPassword);
    return sendSuccess(
      res,
      { message: "Password updated successfully" },
      requestId
    );
  } catch (error) {
    Logger.Route.error("Password update failed", error);
    const errorMessage =
      error instanceof Error ? error.message : "Password update failed";
    if (errorMessage.includes("incorrect")) {
      return sendBadRequest(res, errorMessage, requestId);
    }
    return sendError(
      res,
      "We couldn't change your password just now. Please try again in a moment.",
      500,
      requestId
    );
  }
});

/**
 * Get story feed for the current user or based on client story codes
 * GET /users/stories/feed
 * Query params:
 *   - clientStoryCodes (optional, comma-separated string of story codes)
 *   - status (optional, "active" or "archived", defaults to "active")
 * Returns: GetUserStoryFeedResponse
 */
router.get(
  "/users/stories/feed",
  verifyUser({ required: false }),
  async (req, res) => {
    const requestId = (req.query.requestId as string) || "unknown";
    const clientStoryCodesQuery = req.query.clientStoryCodes as
      | string
      | undefined;
    const statusQuery = req.query.status as "active" | "archived" | undefined;
    const playerStatus = statusQuery === "archived" ? "archived" : "active";

    const clientStoryCodes = clientStoryCodesQuery
      ? clientStoryCodesQuery
          .split(",")
          .map((code) => code.trim())
          .filter((code) => code.length > 0)
      : undefined;

    try {
      const authUserId = req.user?.id;

      const stories = await getStoryFeed(
        authUserId,
        clientStoryCodes,
        playerStatus
      );
      return sendSuccess(res, { stories }, requestId);
    } catch (error) {
      Logger.Route.error("Failed to get user story feed", error);
      return sendError(
        res,
        "We couldn't load your stories just now. Please try again in a moment.",
        500,
        requestId
      );
    }
  }
);

/**
 * The signed-in user's newest created stories with every seat code, so a
 * teacher can print seat cards on any device (/users/seat-cards)
 * GET /users/stories/created
 * Returns: GetUserStoryFeedResponse
 */
router.get("/users/stories/created", verifyUser(), async (req, res) => {
  const requestId = (req.query.requestId as string) || "unknown";
  const userId = req.user?.id;
  if (!userId) {
    return sendUnauthorized(res, "Authentication required", requestId);
  }

  try {
    const stories = await getStoryFeed(userId, undefined, "active", {
      createdOnly: true,
    });
    return sendSuccess(res, { stories }, requestId);
  } catch (error) {
    Logger.Route.error("Failed to get the user's created stories", error);
    return sendError(res, "Failed to get your stories", 500, requestId);
  }
});

/**
 * Link a story code to the authenticated user
 * POST /users/stories/link
 * body: { code: string }
 */
router.post("/users/stories/link", verifyUser(), async (req, res) => {
  const requestId = req.body?.requestId || "unknown";
  const code = (req.body?.code as string) || "";
  if (!code || typeof code !== "string") {
    return sendBadRequest(res, "Missing or invalid code", requestId);
  }

  try {
    const userId = req.user?.id;
    if (!userId) {
      return sendUnauthorized(res, "Authentication required", requestId);
    }

    const player = await getStoryPlayerByCode(code);
    if (!player) {
      return sendBadRequest(res, "Invalid code", requestId);
    }

    await storyDbService.assignUserToPlayerSlot(
      player.storyId,
      player.playerSlot,
      userId
    );

    return sendSuccess(
      res,
      { success: true, storyId: player.storyId, playerSlot: player.playerSlot },
      requestId
    );
  } catch (error) {
    Logger.Route.error("Failed to link story code to user", error);
    const errorMessage =
      error instanceof Error ? error.message : "Failed to link story code";
    
    // Handle specific case where code is already linked to another account
    if (errorMessage === "Story code is already linked to another account") {
      return sendBadRequest(res, errorMessage, requestId);
    }

    return sendError(
      res,
      "We couldn't add this story to your account just now. Please try again in a moment.",
      500,
      requestId
    );
  }
});

/**
 * Refresh user permissions in JWT token
 * POST /auth/refresh-permissions
 */
router.post("/auth/refresh-permissions", verifyUser(), async (req, res) => {
  const requestId = req.body?.requestId || "unknown";
  const token = req.cookies.authToken;

  if (!token) {
    return sendUnauthorized(res, "No active session", requestId);
  }

  try {
    const result = await refreshTokenPermissions(token);

    if (!result) {
      return sendUnauthorized(res, "Unable to refresh permissions", requestId);
    }

    // Update the cookie with the new token
    res.cookie("authToken", result.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      expires: new Date(result.expiresAt),
      path: "/",
      domain:
        process.env.NODE_ENV === "production"
          ? `.${API_CONFIG.DEFAULT_DOMAIN}`
          : undefined,
    });

    return sendSuccess(res, { user: result.user }, requestId);
  } catch (error) {
    Logger.Route.error("Permission refresh failed", error);
    return sendError(res, "Failed to refresh permissions", 500, requestId);
  }
});

export default router;
