import http from "http";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import dotenv from "dotenv";
import { API_CONFIG, isDevelopment, productionTextModels } from "server/config.js";
import { router } from "./routes.js";
import { GameWebSocketServer } from "./game/websocket.js";
import { GameHandler } from "game/GameHandler.js";
import { initializeDatabase, closeDatabase } from "./shared/db.js";
import { startScheduledJobs } from "./scheduler/jobs.js";
import { CSRF_COOKIE, verifyCsrfToken } from "./shared/csrf.js";
import { trustProxyHops } from "./shared/clientAddress.js";
import { spendCeilings } from "./spend/spendLedger.js";
import { installCrashHandlers } from "./alerts/processCrash.js";
import { startBundleTicks } from "./alerts/alertPush.js";
import cookieParser from "cookie-parser";
import crypto from "crypto";
dotenv.config();

// An uncaught exception or unhandled rejection raises the owner's crash alert, then exits (alerts/processCrash.ts)
installCrashHandlers();

// Extend Express Request type to include csrfToken
declare module 'express-serve-static-core' {
  interface Request {
    csrfToken(): string;
  }
}

// Generate CSRF token
function generateCSRFToken() {
  return crypto.randomBytes(32).toString("hex");
}

async function startServer() {
  try {
    // Log environment variables
    console.log("[Server] NODE_ENV:", process.env.NODE_ENV);
    console.log(
      "[Server] Environment:",
      isDevelopment ? "development" : "production"
    );
    console.log("[Server] CORS origins:", API_CONFIG.DEFAULT_CORS_ORIGIN);

    // Stops here, before anything listens, on a retired (gpt-4.x) or unsupported text model
    productionTextModels();
    // Likewise on a TRUST_PROXY or spend-ceiling value that is not a valid setting
    const hops = trustProxyHops();
    spendCeilings();

    // Initialize database
    await initializeDatabase();
    console.log("[Server] Database initialized");

    // Scheduled jobs (scheduler/jobs.ts): expired sessions hourly, inactive stories daily
    const scheduler = startScheduledJobs();
    // Publish the day's bundle of owner alerts when it changed (every hour)
    startBundleTicks();

    const app = express();
    // With a hop count it governs only req.protocol: limits read clientAddress.ts, never req.ip
    app.set("trust proxy", hops ?? true);

    // Request logging middleware for debugging
    app.use((req, res, next) => {
      console.log(`[Server] ${req.method} ${req.url}`);
      next();
    });

    // Configure middleware with proper CORS for direct API access
    app.use(
      cors({
        origin: (origin, callback) => {
          // Allow requests with no origin (like mobile apps or curl requests)
          if (!origin) return callback(null, true);

          // Extract domain from origin
          const originDomain = origin.replace(/^https?:\/\//, "");

          // Check if the origin domain is in the allowed list
          if (API_CONFIG.DEFAULT_CORS_ORIGIN.includes(originDomain)) {
            // console.log(`[CORS] Origin ${origin} allowed`);
            return callback(null, origin); // Return the full origin
          }

          console.log(
            `[CORS] Origin ${origin} rejected. Allowed origins:`,
            API_CONFIG.DEFAULT_CORS_ORIGIN
          );
          callback(new Error("Not allowed by CORS"));
        },
        methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        credentials: true,
        // X-Forwarded-For: the admin address check sends a forged entry (/admin/system)
        allowedHeaders: [
          "Content-Type",
          "X-CSRF-TOKEN",
          "X-XSRF-TOKEN",
          "X-Forwarded-For",
        ],
        exposedHeaders: ["X-CSRF-TOKEN", "X-XSRF-TOKEN"],
      })
    );

    // Add cookie parser middleware
    app.use(cookieParser());

    // Health check endpoint (before CSRF middleware)
    app.get("/health", (_, res) => {
      res.json({ status: "ok" });
    });

    // Add CSRF token to all responses
    app.use((req: Request, res: Response, next: NextFunction) => {
      // Get existing token from cookie
      const existingToken = req.cookies[CSRF_COOKIE];

      // Only set a new token if one doesn't exist
      if (!existingToken) {
        const token = generateCSRFToken();
        console.log("[CSRF] Setting a new token cookie");
        res.cookie(CSRF_COOKIE, token, {
          secure: !isDevelopment,
          sameSite: "lax",
          path: "/",
          httpOnly: false,
          domain: isDevelopment
            ? undefined
            : `.${API_CONFIG.DEFAULT_CORS_ORIGIN[0]}`,
        });
      }
      next();
    });

    // Validate CSRF token (GET, HEAD and OPTIONS pass unchecked)
    app.use(verifyCsrfToken);

    app.use(express.json());

    // Regular API routes
    app.use("", router);

    const server = http.createServer(app);

    // Create a single GameHandler instance to be used by the WebSocket server
    const gameHandler = new GameHandler();
    console.log("[Server] Created GameHandler instance");

    // Initialize WebSocket server with the GameHandler
    const wsServer = new GameWebSocketServer(server, gameHandler);
    console.log("[Server] Created WebSocket server with GameHandler");

    // Start HTTP server
    server.listen(API_CONFIG.DEFAULT_PORT, () => {
      console.log(
        `[Server] HTTP/WebSocket server running on port ${API_CONFIG.DEFAULT_PORT}`
      );
    });

    // Graceful shutdown
    process.on("SIGTERM", () => {
      console.log("[Server] SIGTERM received. Shutting down gracefully...");
      scheduler?.stop();
      wsServer.close(() => {
        server.close(async () => {
          await closeDatabase();
          console.log("[Server] Server shut down complete");
          process.exit(0);
        });
      });
    });
  } catch (error) {
    console.error("[Server] Startup error:", error);
    process.exit(1);
  }
}

startServer().catch((error) => {
  console.error("[Server] Failed to start:", error);
  process.exit(1);
});
