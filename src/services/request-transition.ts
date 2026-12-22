import type { Types } from "mongoose";

import type { RequestStatus } from "../constants.js";
import { CollectionRequest } from "../models/collection-request.js";
import { conflict } from "../utils/errors.js";
import { compact } from "../utils/misc.js";

interface TransitionOptions {
  id: Types.ObjectId;
  /** The request must currently be in one of these statuses. */
  from: RequestStatus[];
  to?: RequestStatus;
  /** Extra filter, e.g. { operator: me } or an items condition. */
  filter?: Record<string, unknown>;
  set?: Record<string, unknown>;
  timeline?: { status: RequestStatus; note?: string }[];
}

/**
 * Atomic status change. The status check is part of the update filter, so two
 * concurrent actions can never both succeed (no double approvals, double collections...).
 */
export async function transition(o: TransitionOptions) {
  const now = new Date();
  const update: Record<string, unknown> = {
    $set: compact({ ...(o.set ?? {}), ...(o.to ? { status: o.to } : {}) }),
  };
  if (o.timeline?.length) {
    update.$push = {
      timeline: { $each: o.timeline.map((t) => ({ status: t.status, at: now, ...(t.note ? { note: t.note } : {}) })) },
    };
  }

  const doc = await CollectionRequest.findOneAndUpdate(
    { _id: o.id, status: { $in: o.from }, ...(o.filter ?? {}) },
    update,
    { new: true },
  ).lean();

  if (!doc) throw conflict("This action is not allowed for the request's current status.");
  return doc;
}
