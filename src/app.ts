import cors from "cors";
import express, { type RequestHandler } from "express";
import helmetImport from "helmet";
import morgan from "morgan";

import { connectDb } from "./config/db.js";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";
import { globalLimiter } from "./middleware/rate-limit.js";
import { api } from "./routes/index.js";

// Works whether the bundler treats helmet as an ES module (function) or as CommonJS ({ default }).
const helmet = ((helmetImport as unknown as { default?: unknown }).default ?? helmetImport) as unknown as () => RequestHandler;

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(cors({ origin: env.FRONTEND_URL, credentials: true, methods: ["GET", "POST", "PUT", "PATCH", "DELETE"] }));
  if (env.NODE_ENV !== "test") app.use(morgan(env.NODE_ENV === "production" ? "combined" : "dev"));
  app.use(globalLimiter);
  app.get("/api/health", (_req, res) => {
    res.json({ success: true, data: { status: "ok", time: new Date().toISOString() } });
  });
  // On Vercel the app starts per request: make sure the database is connected first (no-op when already connected).
  app.use("/api", async (_req, res, next) => {
    try {
      await connectDb();
      next();
    } catch {
      res.status(503).json({ success: false, message: "Database is not reachable right now" });
    }
  });
  app.use(express.json({ limit: "100kb" }));
  app.use(express.urlencoded({ extended: false, limit: "100kb" })); // SSLCommerz posts form data
  app.use("/api", api);
  app.get("/", (_req, res) => res.json({ name: "Wastelle API", status: "ok" }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

// Default export so platforms like Vercel can use this file as the server entry.
export default createApp();