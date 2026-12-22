import mongoose from "mongoose";

import { env } from "../config/env.js";
import { AppError, conflict } from "../utils/errors.js";
import { User } from "../models/user.js";

/** Creates a login through Better Auth's own sign-up API so password hashing stays identical. */
export async function createAuthUser(input: { name: string; email: string; password: string }) {
  const res = await fetch(`${env.BETTER_AUTH_URL}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: env.BETTER_AUTH_URL },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);

  if (!res) throw new AppError(502, "Could not reach the auth service. Is the frontend running?");
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.status === 422 || /exist/i.test(body.message ?? "")) throw conflict("A user with this email already exists");
    throw new AppError(400, body.message || "Could not create the account");
  }
  const user = await User.findOne({ email: input.email.toLowerCase() });
  if (!user) throw new AppError(502, "Account was created but could not be found");
  // Drop the session the sign-up created: nobody is logged in as this user yet.
  await mongoose.connection.collection("session").deleteMany({ userId: { $in: [user._id, String(user._id)] } });
  return user;
}

/** Removes a login completely (user, credentials and sessions). */
export async function deleteAuthUser(id: mongoose.Types.ObjectId) {
  const ids = [id, String(id)];
  await mongoose.connection.collection("session").deleteMany({ userId: { $in: ids } });
  await mongoose.connection.collection("account").deleteMany({ userId: { $in: ids } });
  await User.deleteOne({ _id: id });
}

export async function endSessions(id: mongoose.Types.ObjectId) {
  await mongoose.connection.collection("session").deleteMany({ userId: { $in: [id, String(id)] } });
}
