import { v2 as cloudinary } from "cloudinary";

import { env, features } from "../config/env.js";
import { AppError } from "../utils/errors.js";

if (features.cloudinary) {
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

export function uploadImage(buffer: Buffer): Promise<string> {
  if (!features.cloudinary) throw new AppError(503, "Image upload is not configured on the server");
  return new Promise((resolve, reject) => {
    cloudinary.uploader
      .upload_stream({ folder: "wastelle", resource_type: "image" }, (err, result) => {
        if (err || !result) reject(new AppError(502, "Image upload failed"));
        else resolve(result.secure_url);
      })
      .end(buffer);
  });
}
