import mongoose, { Schema } from "mongoose";

import type { Role } from "../constants.js";
import { ROLES } from "../constants.js";
import { isObjectId } from "../utils/misc.js";

/**
 * Better Auth (running in the Next.js app) owns the "user" collection.
 * This is a loose, read/limited-write view of it so the API can check roles,
 * populate names and manage operator profiles. Passwords live in the "account"
 * collection and are never touched here.
 */
export interface UserDoc {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  address?: string;
  image?: string | null;
  role?: string;
  isActive?: boolean;
  createdAt?: Date;
}

const schema = new Schema(
  {},
  { strict: false, strictQuery: false, collection: "user", versionKey: false, timestamps: false },
);

export const User = (mongoose.models.User as mongoose.Model<UserDoc>) || mongoose.model<UserDoc>("User", schema);

export const normalizeRole = (r?: string): Role => ((ROLES as readonly string[]).includes(r ?? "") ? (r as Role) : "customer");

export async function findUserById(id: string) {
  if (!isObjectId(id)) return null;
  return User.findById(id).lean<UserDoc>();
}

/** Match both users with role "customer" and users that have no role yet. */
export const customerFilter = { $or: [{ role: "customer" }, { role: { $exists: false } }] };
