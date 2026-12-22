import type { Request } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";

import { env } from "../config/env.js";
import type { Role } from "../constants.js";
import { findUserById, normalizeRole } from "../models/user.js";
import { forbidden, unauthorized } from "../utils/errors.js";
import { asyncHandler } from "../utils/http.js";

export interface AuthUser {
  id: string;
  role: Role;
  name: string;
  email: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/**
 * Better Auth publishes its public signing keys at /api/auth/jwks.
 * jose caches them and re-fetches automatically when a token uses an unknown key id.
 */
const jwks = createRemoteJWKSet(new URL(`${env.BETTER_AUTH_URL}/api/auth/jwks`), {
  timeoutDuration: 5000,
  cooldownDuration: 30_000,
  cacheMaxAge: 10 * 60_000,
});

async function resolveUser(req: Request): Promise<AuthUser> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) throw unauthorized();
  const token = header.slice(7).trim();
  if (!token) throw unauthorized();

  let sub: string;
  try {
    const { payload } = await jwtVerify(token, jwks, {
      algorithms: ["EdDSA", "ES256", "RS256"],
      clockTolerance: 5,
    });
    sub = String(payload.sub ?? payload.id ?? "");
  } catch {
    throw unauthorized("Invalid or expired token");
  }

  // The role is ALWAYS read from the database, never trusted from the token,
  // so role changes and deactivations take effect immediately.
  const user = await findUserById(sub);
  if (!user) throw unauthorized("Account not found");
  if (user.isActive === false) throw forbidden("Your account has been deactivated");

  return { id: String(user._id), role: normalizeRole(user.role), name: user.name, email: user.email };
}

/** Requires a valid Bearer token. */
export const authenticate = asyncHandler(async (req, _res, next) => {
  req.user = await resolveUser(req);
  next();
});

/** Attaches req.user when a valid token is sent, otherwise continues anonymously. */
export const optionalAuth = asyncHandler(async (req, _res, next) => {
  try {
    if (req.headers.authorization) req.user = await resolveUser(req);
  } catch {
    /* anonymous */
  }
  next();
});

/** Must run after authenticate. */
export const requireRole = (...roles: Role[]) =>
  asyncHandler(async (req, _res, next) => {
    if (!req.user) throw unauthorized();
    if (!roles.includes(req.user.role)) throw forbidden();
    next();
  });
