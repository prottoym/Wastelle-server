import type { ErrorRequestHandler, RequestHandler } from "express";
import mongoose from "mongoose";
import multer from "multer";
import { ZodError } from "zod";

import { AppError } from "../utils/errors.js";

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ success: false, message: "Route not found" });
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ success: false, message: err.message, errors: err.details });
    return;
  }

  if (err instanceof ZodError) {
    const first = err.issues[0];
    const field = first?.path.join(".");
    res.status(400).json({
      success: false,
      message: field ? `${field}: ${first?.message}` : (first?.message ?? "Invalid input"),
      errors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    });
    return;
  }

  if (err instanceof multer.MulterError) {
    const message = err.code === "LIMIT_FILE_SIZE" ? "Image must be smaller than 5 MB" : "Invalid file upload";
    res.status(400).json({ success: false, message });
    return;
  }

  // MongoDB duplicate key
  if (err && typeof err === "object" && (err as { code?: number }).code === 11000) {
    const key = Object.keys((err as { keyPattern?: object }).keyPattern ?? {})[0];
    res.status(409).json({
      success: false,
      message: key ? `A record with this ${key} already exists` : "Duplicate value",
    });
    return;
  }

  if (err instanceof mongoose.Error.ValidationError) {
    const first = Object.values(err.errors)[0];
    res.status(400).json({ success: false, message: first?.message ?? "Validation failed" });
    return;
  }

  if (err instanceof mongoose.Error.CastError) {
    res.status(400).json({ success: false, message: `Invalid value for ${err.path}` });
    return;
  }

  // Malformed JSON body etc.
  const status = (err as { status?: number }).status;
  if (typeof status === "number" && status >= 400 && status < 500) {
    res.status(status).json({ success: false, message: "Invalid request" });
    return;
  }

  console.error("Unhandled error:", err);
  res.status(500).json({ success: false, message: "Something went wrong on our side" });
};
