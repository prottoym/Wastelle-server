import mongoose from "mongoose";
import { z } from "zod";

import { connectDb } from "../config/db.js";
import { env } from "../config/env.js";
import { User } from "../models/user.js";
import { createAuthUser } from "../services/better-auth-admin.js";

/** Creates (or promotes) the first admin. Uses ADMIN_* values from your own .env. */
const cfg = z
  .object({
    ADMIN_NAME: z.string().default("Wastelle Admin"),
    ADMIN_EMAIL: z.string().email("ADMIN_EMAIL is required in .env"),
    ADMIN_PHONE: z.string().optional(),
    ADMIN_PASSWORD: z.string().optional(),
  })
  .parse(process.env);

await connectDb();
const email = cfg.ADMIN_EMAIL.toLowerCase();
let user = await User.findOne({ email });

if (!user) {
  if (!cfg.ADMIN_PASSWORD || cfg.ADMIN_PASSWORD.length < 8) {
    console.error("No account with this email yet. Set ADMIN_PASSWORD (min 8 chars) in .env, or register on the website first and run this again.");
    process.exit(1);
  }
  console.log("Frontend must be running at", env.BETTER_AUTH_URL, "to create the login...");
  user = await createAuthUser({ name: cfg.ADMIN_NAME, email, password: cfg.ADMIN_PASSWORD });
}

await User.updateOne({ _id: user._id }, { $set: { role: "admin", isActive: true, emailVerified: true, ...(cfg.ADMIN_PHONE ? { phone: cfg.ADMIN_PHONE } : {}) } });
console.log(`✅ ${email} is now an admin.`);
await mongoose.disconnect();
