import multer from "multer";

import { MAX_IMAGE_BYTES } from "../constants.js";
import { badRequest } from "../utils/errors.js";

export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } });

/** Checks the real file signature (not just the client-sent mime type). */
export function detectImageType(b: Buffer): "jpeg" | "png" | "webp" | null {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length > 12 && b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return "webp";
  return null;
}

export function assertImage(file?: Express.Multer.File) {
  if (!file) throw badRequest("Choose an image to upload");
  if (!detectImageType(file.buffer)) throw badRequest("Only JPG, PNG or WebP images are allowed");
}
