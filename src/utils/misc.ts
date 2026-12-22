import type { Request } from "express";
import { Types } from "mongoose";
import { z } from "zod";

import { notFound } from "./errors.js";
import { param } from "./http.js";

/* ---------- numbers ---------- */
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

/* ---------- strings ---------- */
export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Removes undefined keys (so they never overwrite stored values). */
export function compact<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/* ---------- ids ---------- */
const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;
export const isObjectId = (v: unknown): v is string => typeof v === "string" && OBJECT_ID_RE.test(v);
export const toObjectId = (v: string) => new Types.ObjectId(v);
export const objectIdSchema = z.string().regex(OBJECT_ID_RE, "Invalid id");

/** Reads a route param as an ObjectId; unknown/invalid ids are reported as 404. */
export function paramId(req: Request, name = "id"): Types.ObjectId {
  const v = param(req, name);
  if (!isObjectId(v)) throw notFound();
  return toObjectId(v);
}

/* ---------- pagination ---------- */
export const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export const buildMeta = (page: number, limit: number, total: number) => ({
  page,
  limit,
  total,
  totalPages: Math.max(1, Math.ceil(total / limit)),
});

/** Common list filters. Every value must be a plain string (blocks ?status[$ne]=x style injection). */
export const filterText = z.string().trim().max(60).optional();

/* ---------- dates ---------- */
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const dateString = z
  .string()
  .regex(DATE_RE, "Use the format YYYY-MM-DD")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, "Invalid date");

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * 86_400_000);

/**
 * Date strings from the browser are the user's local day. UTC "yesterday" is
 * accepted as the lower bound so people ahead of UTC (e.g. Bangladesh) can still pick "today".
 */
export const earliestAllowedDate = () => isoDate(addDays(new Date(), -1));
export const latestAllowedDate = () => isoDate(addDays(new Date(), 366));

/* ---------- phone ---------- */
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^(\+?88)?01[3-9]\d{8}$|^\+?\d{10,15}$/, "Enter a valid phone number");
