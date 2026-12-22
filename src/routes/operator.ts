import { Router } from "express";
import { z } from "zod";

import { REQUEST_STATUSES, TIME_SLOTS } from "../constants.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { CollectionRequest } from "../models/collection-request.js";
import { RecyclingCenter } from "../models/recycling-center.js";
import { finalFee, recyclingSumValid } from "../services/fees.js";
import { notify, notifyAdmins, requestLink } from "../services/notify.js";
import { REQUEST_SORTS, findRequestPopulated, listRequests } from "../services/request-list.js";
import { transition } from "../services/request-transition.js";
import { operatorStats } from "../services/stats.js";
import { badRequest, notFound } from "../utils/errors.js";
import { asyncHandler, ok } from "../utils/http.js";
import { dateString, earliestAllowedDate, filterText, latestAllowedDate, objectIdSchema, pageSchema, paramId, round2, round3, toObjectId } from "../utils/misc.js";

export const operatorRouter = Router();
operatorRouter.use("/operator", authenticate, requireRole("operator"));

operatorRouter.get(
  "/operator/stats",
  asyncHandler(async (req, res) => ok(res, await operatorStats(toObjectId(req.user!.id)))),
);

const listQuery = pageSchema.extend({
  search: filterText,
  status: z.enum(["all", ...REQUEST_STATUSES]).optional(),
  sort: filterText,
});

operatorRouter.get(
  "/operator/requests",
  asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    ok(
      res,
      await listRequests({
        base: { operator: toObjectId(req.user!.id) },
        search: q.search,
        searchByCustomer: true,
        status: q.status,
        sort: REQUEST_SORTS[q.sort ?? "pickup-asc"] ?? REQUEST_SORTS["pickup-asc"],
        page: q.page,
        limit: q.limit,
        withCustomer: true,
      }),
    );
  }),
);

/** Loads one of MY requests. Anything else is a plain 404. */
async function mine(req: import("express").Request) {
  const doc = await CollectionRequest.findOne({ _id: paramId(req), operator: req.user!.id }).lean();
  if (!doc) throw notFound("Request not found");
  return doc;
}

operatorRouter.get(
  "/operator/requests/:id",
  asyncHandler(async (req, res) => {
    const doc = await findRequestPopulated({ _id: paramId(req), operator: req.user!.id });
    if (!doc) throw notFound("Request not found");
    ok(res, doc);
  }),
);

/* ---------- schedule ---------- */
operatorRouter.patch(
  "/operator/requests/:id/schedule",
  asyncHandler(async (req, res) => {
    const b = z.object({ date: dateString, timeSlot: z.enum(TIME_SLOTS) }).parse(req.body);
    if (b.date < earliestAllowedDate() || b.date > latestAllowedDate()) throw badRequest("date: Choose a date from today up to one year ahead");
    const cur = await mine(req);
    const rescheduled = cur.status === "SCHEDULED";
    const doc = await transition({
      id: cur._id,
      from: ["APPROVED", "SCHEDULED"],
      to: "SCHEDULED",
      filter: { operator: req.user!.id },
      set: { scheduledDate: b.date, scheduledTimeSlot: b.timeSlot },
      timeline: [{ status: "SCHEDULED", note: `${rescheduled ? "Rescheduled" : "Scheduled"} for ${b.date}, ${b.timeSlot}` }],
    });
    await notify(doc.customer, {
      title: rescheduled ? "Pickup rescheduled" : "Pickup scheduled",
      message: `${doc.requestNumber} will be collected on ${b.date}, ${b.timeSlot}.`,
      type: "pickup_scheduled",
      link: requestLink("customer", doc._id),
    });
    ok(res, await findRequestPopulated({ _id: doc._id }), "Pickup scheduled");
  }),
);

/* ---------- collect ---------- */
const collectBody = z.object({
  items: z.array(z.object({ category: objectIdSchema, actualWeight: z.coerce.number().positive("Weight must be greater than 0").max(10000) })).min(1),
  collectionProof: z.string().url().optional(),
  collectionNotes: z.string().trim().max(500).optional(),
  collectedAt: z.coerce.date(),
});

operatorRouter.patch(
  "/operator/requests/:id/collect",
  asyncHandler(async (req, res) => {
    const b = collectBody.parse(req.body);
    if (b.collectedAt.getTime() > Date.now() + 86_400_000) throw badRequest("collectedAt: Collection time cannot be in the future");
    const cur = await mine(req);
    if (cur.status !== "SCHEDULED") throw badRequest("Schedule the pickup before recording the collection.");

    const sent = new Map(b.items.map((i) => [i.category, i.actualWeight]));
    if (sent.size !== b.items.length) throw badRequest("items: Duplicate category");
    if (cur.items.length !== sent.size || cur.items.some((i: { category: unknown }) => !sent.has(String(i.category)))) {
      throw badRequest("items: Enter the actual weight for every waste category of this request");
    }

    const items = cur.items.map((i: { category: unknown } & Record<string, unknown>) => ({
      ...i,
      actualWeight: round3(sent.get(String(i.category))!),
    }));
    const fee = finalFee(items as { unitPrice: number; actualWeight: number }[]);

    const doc = await transition({
      id: cur._id,
      from: ["SCHEDULED"],
      to: "AWAITING_PAYMENT",
      filter: { operator: req.user!.id },
      set: {
        items,
        finalFee: fee,
        paymentStatus: "UNPAID",
        collectedAt: b.collectedAt,
        collectionProof: b.collectionProof,
        collectionNotes: b.collectionNotes,
      },
      timeline: [
        { status: "COLLECTED", note: "Waste collected" },
        { status: "AWAITING_PAYMENT", note: `Final fee BDT ${fee}` },
      ],
    });
    await notify(doc.customer, {
      title: "Waste collected - payment due",
      message: `${doc.requestNumber} was collected. Final fee: BDT ${round2(fee)}. Please pay online.`,
      type: "waste_collected",
      link: requestLink("customer", doc._id),
    });
    ok(res, await findRequestPopulated({ _id: doc._id }), "Collection recorded");
  }),
);

/* ---------- recycling ---------- */
const recyclingBody = z.object({
  category: objectIdSchema,
  recyclableWeight: z.coerce.number().min(0),
  nonRecyclableWeight: z.coerce.number().min(0),
  recyclingCenter: objectIdSchema.optional(),
  processingNotes: z.string().trim().max(500).optional(),
});

operatorRouter.patch(
  "/operator/requests/:id/recycling",
  asyncHandler(async (req, res) => {
    const b = recyclingBody.parse(req.body);
    const cur = await mine(req);
    if (cur.status !== "PAID") throw badRequest("Recycling can only be recorded after the payment is verified.");

    const item = cur.items.find((i: { category: unknown }) => String(i.category) === b.category);
    if (!item) throw notFound("Category not found in this request");
    if (!recyclingSumValid(item.actualWeight ?? 0, b.recyclableWeight, b.nonRecyclableWeight)) {
      throw badRequest(`Recyclable + non-recyclable must equal the collected weight (${item.actualWeight} kg)`);
    }

    let center: { _id: unknown; name: string } | null = null;
    if (b.recyclingCenter) {
      center = await RecyclingCenter.findOne({ _id: b.recyclingCenter, isActive: true }).select("name").lean();
      if (!center) throw badRequest("recyclingCenter: Selected center is not available");
    }

    const r = await CollectionRequest.updateOne(
      { _id: cur._id, operator: req.user!.id, status: "PAID", "items.category": toObjectId(b.category) },
      {
        $set: {
          "items.$.recyclableWeight": round3(b.recyclableWeight),
          "items.$.nonRecyclableWeight": round3(b.nonRecyclableWeight),
          "items.$.recyclingCenter": center?._id ?? null,
          "items.$.recyclingCenterName": center?.name ?? null,
          "items.$.processingNotes": b.processingNotes ?? null,
          "items.$.processingStatus": "PROCESSED",
        },
      },
    );
    if (r.matchedCount === 0) throw badRequest("This request can no longer be changed.");
    ok(res, await findRequestPopulated({ _id: cur._id }), "Recycling recorded");
  }),
);

/* ---------- complete ---------- */
operatorRouter.patch(
  "/operator/requests/:id/complete",
  asyncHandler(async (req, res) => {
    const cur = await mine(req);
    if (cur.status !== "PAID") throw badRequest("Only paid requests can be completed.");
    const pending = cur.items.filter((i: { processingStatus?: string }) => i.processingStatus !== "PROCESSED");
    if (pending.length) {
      throw badRequest(`Record recycling for: ${pending.map((i: { categoryName: string }) => i.categoryName).join(", ")}`);
    }
    const doc = await transition({
      id: cur._id,
      from: ["PAID"],
      to: "COMPLETED",
      filter: { operator: req.user!.id, items: { $not: { $elemMatch: { processingStatus: { $ne: "PROCESSED" } } } } },
      timeline: [{ status: "COMPLETED", note: "Recycling completed" }],
    });
    await notify(doc.customer, {
      title: "Collection completed",
      message: `${doc.requestNumber} is complete. Thanks for recycling with Wastelle!`,
      type: "recycling_completed",
      link: requestLink("customer", doc._id),
    });
    await notifyAdmins({ title: "Request completed", message: `${doc.requestNumber} was completed.`, type: "recycling_completed", link: requestLink("admin", doc._id) });
    ok(res, await findRequestPopulated({ _id: doc._id }), "Request completed");
  }),
);
