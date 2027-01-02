import axios, {
  AxiosRequestConfig,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from "axios";
import { v4 as uuidv4 } from "uuid";
import { API_CONFIG } from "client/config";
import {
  CSRF_FAILURE_MESSAGE,
  ResponseStatus,
  BaseServerResponse,
  ErrorResponse,
  CreateStoryRequest,
  CreateStoryResponse,
  CreateStoryFromTemplateRequest,
  RateLimitedResponse,
  ModerationBlockedResponse,
  CreateStoryInfo,
  ExtendedStoryMetadata,
  GetUserStoryFeedResponse,
  SubmitFeedbackRequest,
  SubmitFeedbackResponse,
  UpdateStoryStatusRequest,
  UpdateStoryStatusResponse,
  LinkStoryToUserResponse,
  CheckStoryStatusResponse,
  StoryStatusInfo,
  CodeExistsResponse,
  StartsLeftInfo,
  StartsLeftResponse,
} from "core/types/api";
import { Logger } from "./logger";
import { countEvent } from "./siteStats";
import {
  ModerationNotification,
  RateLimitNotification,
} from "./notifications/notifications";
import { notificationService } from "./notifications/notificationService";
import { MODERATION_MESSAGE } from "./notifications/moderationMessage";
import { describeApiError } from "./notifications/apiErrorMessages";

// Extend axios request config to include adminAuth property
export interface AdminRequestConfig extends AxiosRequestConfig {
  adminAuth?: boolean;
}

// Type for our transformed API client
type TransformedApiClient = {
  get: <T>(url: string, config?: AxiosRequestConfig) => Promise<T>;
  post: <T>(
    url: string,
    data: unknown,
    config?: AxiosRequestConfig
  ) => Promise<T>;
  put: <T>(
    url: string,
    data: unknown,
    config?: AxiosRequestConfig
  ) => Promise<T>;
  delete: <T>(url: string, config?: AxiosRequestConfig) => Promise<T>;
  head: (url: string, config?: AxiosRequestConfig) => Promise<AxiosResponse>;
};

// Create axios instance with default config
const axiosInstance = axios.create({
  baseURL: API_CONFIG.DEFAULT_API_URL,
  withCredentials: true, // Enable sending cookies
  // headers: { // Removing default Content-Type to let Axios handle it dynamically
  //   "Content-Type": "application/json",
  // },
});

// Special timeout for AI operations that take longer
export const LONG_OPERATION_TIMEOUT = 180000; // 3 minutes

// The server sets the CSRF token in this cookie and checks it against the header
const CSRF_COOKIE = "XSRF-TOKEN";
const CSRF_HEADER = "X-CSRF-TOKEN";

/** The CSRF token in the server's cookie, if there is one. */
function readCsrfToken(): string | undefined {
  const prefix = `${CSRF_COOKIE}=`;
  return document.cookie
    .split(";")
    .map((row) => row.trim())
    .find((row) => row.startsWith(prefix))
    ?.slice(prefix.length);
}

/** Request headers as JSON for the debug log, without the CSRF token's value. */
function headersForLog(headers: unknown): string {
  return JSON.stringify(headers, (key: string, value: unknown) =>
    key.toLowerCase() === CSRF_HEADER.toLowerCase() ? "[redacted]" : value
  );
}

// A request already sent a second time after a CSRF rejection
interface CsrfRetryConfig extends InternalAxiosRequestConfig {
  csrfRetried?: boolean;
}

function isCsrfFailureBody(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    "errorMessage" in body &&
    body.errorMessage === CSRF_FAILURE_MESSAGE
  );
}

/**
 * The request to send again after the server rejected its CSRF token, or
 * undefined. A request is sent again once at most, and only when the cookie
 * now holds a different token: the server sets a fresh cookie on its
 * rejection when the browser had none, so reading the cookie is the refresh.
 */
function csrfRetryFor(error: unknown): CsrfRetryConfig | undefined {
  if (!axios.isAxiosError(error) || error.response?.status !== 403) {
    return undefined;
  }
  const config = error.config as CsrfRetryConfig | undefined;
  if (!config || config.csrfRetried || !isCsrfFailureBody(error.response.data)) {
    return undefined;
  }
  const token = readCsrfToken();
  if (!token || token === config.headers[CSRF_HEADER]) return undefined;
  return { ...config, csrfRetried: true };
}

// Add request interceptor to include auth token and CSRF token
axiosInstance.interceptors.request.use(
  async (config) => {
    // Log all requests
    Logger.API?.info?.(
      `Request: ${config.method?.toUpperCase() || "UNKNOWN"} ${
        config.baseURL || ""
      }${config.url || ""}`
    );

    // Only add CSRF token for non-GET requests
    const csrfToken = readCsrfToken();
    if (csrfToken && config.method !== "get") {
      config.headers[CSRF_HEADER] = csrfToken;
    }

    // Add requestId to all requests
    let requestId = uuidv4();
    if (config.method === "get") {
      // For GET requests, add requestId as query parameter
      const url = config.url || "";
      const separator = url.includes("?") ? "&" : "?";
      config.url = `${url}${separator}requestId=${requestId}`;
    } else if (config.data && typeof config.data === "object") {
      // For other requests, add requestId to request body if not present
      // Skip for FormData objects
      if (!(config.data instanceof FormData) && !("requestId" in config.data)) {
        requestId = uuidv4();
        config.data = {
          ...config.data,
          requestId,
        };
      } else if (config.data instanceof FormData) {
        // Don't modify FormData but we can log it
        Logger.API?.debug?.("Request contains FormData");
      }
    }

    // Log request details including the generated requestId
    Logger.API?.debug?.(
      `Request details - ID: ${requestId}, Headers: ${headersForLog(
        config.headers
      )}`
    );

    // Log request payload for non-GET requests if it's not too large
    if (config.data && config.method !== "get") {
      const dataToLog =
        config.data instanceof FormData
          ? "[FormData]"
          : JSON.stringify(config.data).substring(0, 500) +
            (JSON.stringify(config.data).length > 500 ? "..." : "");
      Logger.API?.debug?.(`Request payload: ${dataToLog}`);
    }

    return config;
  },
  (error) => {
    // Log request errors
    Logger.API?.error?.(`Request error: ${error.message}`);
    return Promise.reject(error);
  }
);

// Add response interceptor to handle common response tasks
axiosInstance.interceptors.response.use(
  (response) => {
    const responseUrl = response.config.url || "";

    if (
      response.config.responseType === "blob" &&
      response.data instanceof Blob
    ) {
      Logger.API?.info?.(
        `Response from ${responseUrl}: ${response.status} ${response.statusText} - Blob data received (type: ${response.data.type}, size: ${response.data.size})`
      );
      return response.data;
    }

    Logger.API?.info?.(
      `Response from ${responseUrl}: ${response.status} ${
        response.statusText
      }: ${JSON.stringify(response.data).substring(0, 500)}`
    );

    if (responseUrl.includes("/health")) {
      return response;
    }

    // For successful (2xx) responses, if it's our standard API structure with data.status === SUCCESS,
    // we return response.data.data. Other 2xx responses that don't fit this (e.g. plain JSON object not wrapped)
    // would be handled by the final else block in this success handler.
    if (
      response.data &&
      typeof response.data === "object" &&
      "status" in response.data &&
      response.data.status === ResponseStatus.SUCCESS
    ) {
      Logger.API?.debug?.(
        `Transformed data (SUCCESS): ${JSON.stringify(
          response.data.data
        ).substring(0, 500)}${
          JSON.stringify(response.data.data).length > 500 ? "..." : ""
        }`
      );
      return response.data.data; // Return just the nested 'data' payload
    } else {
      // This handles 2xx responses that are not our standard {status: "success", data: ...} format
      // OR if somehow a non-SUCCESS status (like ERROR) was sent with a 2xx HTTP code (which would be unusual).
      Logger.API?.debug?.(
        `Non-standard successful response structure or unexpected status in 2xx from ${responseUrl}: ${typeof response.data}`
      );
      // If it has a status field but it's not SUCCESS, it's an issue for a 2xx response.
      if (
        response.data &&
        response.data.status &&
        response.data.status !== ResponseStatus.SUCCESS
      ) {
        Logger.API?.error?.(
          `Unexpected API status '${response.data.status}' in a successful HTTP response from ${responseUrl}`
        );
        notificationService.addNotification({
          type: "error",
          ...describeApiError({ response }),
          duration: 7000,
        });
        return Promise.reject(response.data); // Reject with the problematic data.
      }
      // If it's a 2xx but not our expected wrapper, return the data as is.
      // This could be for endpoints that return direct JSON objects/arrays without the status wrapper.
      return response.data;
    }
  },
  async (error) => {
    Logger.API?.error?.(`API Error: ${error.message}`);

    const csrfRetry = csrfRetryFor(error);
    if (csrfRetry) {
      Logger.API?.info?.("CSRF token rejected; retrying once with a refreshed token");
      // A failed retry has already been through this handler and shown its pop-up
      return axiosInstance(csrfRetry);
    }

    if (error.response) {
      Logger.API?.error?.(
        `Status: ${error.response.status}, URL: ${
          error.config?.url || "unknown"
        }`
      );

      const apiResponse = error.response.data as BaseServerResponse; // Type assertion

      if (apiResponse && apiResponse.status) {
        switch (apiResponse.status) {
          case ResponseStatus.MODERATION_BLOCKED: {
            const moderationError = apiResponse as ModerationBlockedResponse;
            notificationService.addNotification({
              type: "error",
              title: "Content Moderation",
              // NotificationDisplay shows the reason on its own line below
              message: MODERATION_MESSAGE,
              reason: moderationError.moderation.reason, // Keep for potential richer display
              // moderationInfo: moderationError.moderation, // To use ContentModerationNotification.tsx directly
              autoClose: false,
            } as ModerationNotification);
            return Promise.reject(apiResponse); // Reject with the structured API error
          }
          case ResponseStatus.RATE_LIMITED: {
            const rateLimitError = apiResponse as RateLimitedResponse;
            notificationService.addNotification({
              type: "warning",
              ...describeApiError(error),
              timeRemaining: rateLimitError.rateLimit.timeRemaining,
              autoClose: false,
            } as RateLimitNotification);
            return Promise.reject(apiResponse);
          }
          case ResponseStatus.ERROR:
          case ResponseStatus.INVALID: {
            const errorResponse = apiResponse as ErrorResponse;
            
            // Skip creating generic notifications for image generation errors
            // These are handled by the specific useImageGeneration hook
            if ('imageGenerationError' in errorResponse) {
              // Reject with the original error structure that the hook expects
              return Promise.reject(error);
            }
            
            notificationService.addNotification({
              type: "error",
              ...describeApiError(error),
              duration: 5000,
            });
            // The body alone doesn't tell a missing resource (404) from a
            // server failure (500), so the status travels with it
            const rejection: ErrorResponse & { httpStatus: number } = {
              ...errorResponse,
              httpStatus: error.response.status,
            };
            return Promise.reject(rejection);
          }
          default: {
            // This case handles situations where error.response.data exists and has a 'status'
            // field, but that status isn't one of the known handled cases.
            Logger.API?.error?.(`Unknown API status '${apiResponse.status}'`);
            notificationService.addNotification({
              type: "error",
              ...describeApiError(error),
              duration: 5000,
            });
            return Promise.reject(apiResponse);
          }
        }
      }
    }

    // Generic fallback notification if none of the above specific handlers caught it.
    // This handles cases like network errors (error.response is undefined), or if error.response.data
    // isn't in the expected {status: ..., ...} format. The raw error text is logged above.
    notificationService.addNotification({
      type: "error",
      ...describeApiError(error),
      duration: 7000,
    });

    return Promise.reject(error); // Reject with the original Axios error if not handled by specific cases above
  }
);

// Cast the axios instance to our transformed type
export const apiClient = axiosInstance as unknown as TransformedApiClient;

// User story API functions
export const userStoriesApi = {
  /**
   * Get the story feed for the current user and/or specified story codes.
   * @param clientStoryCodes Optional array of story codes (story IDs) to fetch.
   * @param status Optional status filter ("active" or "archived"). Defaults to "active".
   */
  getUserStoryFeed: async (
    clientStoryCodes?: string[],
    status: "active" | "archived" = "active"
  ): Promise<{ stories: ExtendedStoryMetadata[] }> => {
    const params = new URLSearchParams();

    if (clientStoryCodes && clientStoryCodes.length > 0) {
      params.append("clientStoryCodes", clientStoryCodes.join(","));
    }

    if (status !== "active") {
      params.append("status", status);
    }

    const url = params.toString()
      ? `/users/stories/feed?${params.toString()}`
      : "/users/stories/feed";

    // apiClient.get<T> is typed to return Promise<T> (the unwrapped data from the interceptor).
    // We want T to be GetUserStoryFeedResponse['data'], which is { stories: ExtendedStoryMetadata[] }.
    return apiClient.get<GetUserStoryFeedResponse["data"]>(url);
  },
  /**
   * The signed-in user's newest created stories, with every seat's code
   * (for the printable seat cards)
   */
  getCreatedStories: async (): Promise<{ stories: ExtendedStoryMetadata[] }> => {
    return apiClient.get<GetUserStoryFeedResponse["data"]>(
      "/users/stories/created"
    );
  },
  /**
   * Link a local story code to the authenticated user
   */
  linkStoryToAccount: async (
    code: string
  ): Promise<{ success: boolean; storyId: string; playerSlot: string }> => {
    const url = "/users/stories/link";
    return apiClient.post<LinkStoryToUserResponse["data"]>(url, { code });
  },
};

// Story creation API functions
export const storyApi = {
  /**
   * Create a new story
   */
  createStory: async (data: CreateStoryRequest): Promise<CreateStoryInfo> => {
    const story = await apiClient.post<CreateStoryResponse["data"]>(
      "/stories",
      data
    );
    countEvent("Story started", {
      kind: "own premise",
      players: data.playerCount,
    });
    return story;
  },

  /**
   * Create a story from template
   */
  createStoryFromTemplate: async (
    data: CreateStoryFromTemplateRequest
  ): Promise<CreateStoryInfo> => {
    const story = await apiClient.post<CreateStoryResponse["data"]>(
      "/stories/template",
      data
    );
    countEvent("Story started", { kind: "World", players: data.playerCount });
    return story;
  },

  /**
   * Check a story's setup status: queued, ready, or failed for good (with a reason)
   */
  checkStoryStatus: async (storyId: string): Promise<StoryStatusInfo> => {
    return apiClient.get<CheckStoryStatusResponse["data"]>(
      `/stories/${storyId}/status`
    );
  },

  /**
   * Whether a seat code names a story. A miss answers false, without a pop-up;
   * too many misses are rate limited (the API client's limit pop-up).
   */
  checkCodeExists: async (code: string): Promise<boolean> => {
    const info = await apiClient.get<CodeExistsResponse["data"]>(
      `/stories/${encodeURIComponent(code)}/exists`
    );
    return info.exists;
  },

  /**
   * The signed-in account's story starts without images left, and when its
   * allowance renews; reading counts no start
   */
  getStartsLeft: async (): Promise<StartsLeftInfo> => {
    return apiClient.get<StartsLeftResponse["data"]>("/stories/starts-left");
  },

  /**
   * Update story status (archive or delete)
   */
  updateStoryStatus: async (
    data: UpdateStoryStatusRequest
  ): Promise<{ success: boolean }> => {
    return apiClient.put<UpdateStoryStatusResponse["data"]>(
      "/stories/status",
      data
    );
  },
};

// Template API has been moved to resources/templates/templateApi.js

// Feedback API functions
export const feedbackApi = {
  /**
   * Submit user feedback
   */
  submitFeedback: async (data: SubmitFeedbackRequest): Promise<string> => {
    const response = await apiClient.post<SubmitFeedbackResponse["data"]>(
      "/feedback/submit",
      data
    );
    return response.feedbackId;
  },
};
