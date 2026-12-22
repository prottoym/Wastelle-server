import { Router } from "express";
import { z } from "zod";

import { REQUEST_STATUSES, TIME_SLOTS } from "../constants.js";
import { env } from "../config/env.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { paymentLimiter } from "../middleware/rate-limit.js";
import { Area } from "../models/area.js";
import { Category } from "../models/category.js";
import { CollectionRequest } from "../models/collection-request.js";
import { Payment } from "../models/payment.js";
import { User } from "../models/user.js";
import { estimateFee } from "../services/fees.js";
import { notify, notifyAdmins, requestLink } from "../services/notify.js";
import { markNotPaid, settle } from "../services/payment-settlement.js";
import { REQUEST_SORTS, findRequestPopulated, listRequests } from "../services/request-list.js";
import { transition } from "../services/request-transition.js";
import { initSession } from "../services/sslcommerz.js";
import { customerStats } from "../services/stats.js";
import { badRequest, conflict, notFound } from "../utils/errors.js";
import { asyncHandler, ok } from "../utils/http.js";
import { buildMeta, dateString, earliestAllowedDate, filterText, latestAllowedDate, objectIdSchema, pageSchema, paramId, round2, toObjectId } from "../utils/misc.js";
import { nextRequestNumber } from "../models/counter.js";
import { randomBytes } from "node:crypto";

export const customerRouter = Router();
export const paymentCallbackRouter = Router(); // public: called by SSLCommerz

const customerOnly = [authenticate, requireRole("customer")];

customerRouter.get(
  "/customer/stats",
  ...customerOnly,
  asyncHandler(async (req, res) => ok(res, await customerStats(toObjectId(req.user!.id)))),
);

/* ---------- create request ---------- */
const createBody = z.object({
  items: z
    .array(
      z.object({
        category: objectIdSchema,
        estimatedWeight: z.coerce.number().positive().max(10000),
        description: z.string().trim().max(300).optional(),
        image: z.string().url().optional(),
      }),
    )
    .min(1, "Select at least one waste category")
    .max(20),
  pickupAddress: z.string().trim().min(8).max(300),
  area: objectIdSchema,
  preferredDate: dateString,
  preferredTimeSlot: z.enum(TIME_SLOTS),
  instructions: z.string().trim().max(500).optional(),
});

customerRouter.post(
  "/requests",
  ...customerOnly,
  asyncHandler(async (req, res) => {
    const b = createBody.parse(req.body);

    if (b.preferredDate < earliestAllowedDate() || b.preferredDate > latestAllowedDate()) {
      throw badRequest("preferredDate: Choose a date from today up to one year ahead");
    }
    if (new Set(b.items.map((i) => i.category)).size !== b.items.length) {
      throw badRequest("items: Each waste category can only be added once");
    }

    const [cats, area] = await Promise.all([
      Category.find({ _id: { $in: b.items.map((i) => i.category) }, isActive: true }).lean(),
      Area.findOne({ _id: b.area, isActive: true }).lean(),
    ]);
    if (!area) throw badRequest("area: Selected service area is not available");
    if (cats.length !== b.items.length) throw badRequest("items: A selected waste category is not available");

    // Price and names are copied from the server's data, never from the browser.
    const items = b.items.map((i) => {
      const c = cats.find((x) => String(x._id) === i.category)!;
      return {
        category: c._id,
        categoryName: c.name,
        unitPrice: c.pricePerKg,
        estimatedWeight: round2(i.estimatedWeight),
        description: i.description,
        image: i.image,
      };
    });

    const doc = await CollectionRequest.create({
      requestNumber: await nextRequestNumber(),
      customer: req.user!.id,
      items,
      pickupAddress: b.pickupAddress,
      area: area._id,
      areaName: area.name,
      preferredDate: b.preferredDate,
      preferredTimeSlot: b.preferredTimeSlot,
      instructions: b.instructions,
      estimatedFee: estimateFee(items),
      status: "REQUESTED",
      paymentStatus: "UNPAID",
      timeline: [{ status: "REQUESTED", at: new Date(), note: "Request submitted" }],
    });

    await notifyAdmins({
      title: "New pickup request",
      message: `${req.user!.name} submitted ${doc.requestNumber}.`,
      type: "request_created",
      link: requestLink("admin", doc._id),
    });
    await notify(req.user!.id, {
      title: "Request received",
      message: `Your request ${doc.requestNumber} was submitted and is waiting for approval.`,
      type: "request_created",
      link: requestLink("customer", doc._id),
    });

    ok(res, await findRequestPopulated({ _id: doc._id }), "Request submitted", 201);
  }),
);

/* ---------- my requests ---------- */
const listQuery = pageSchema.extend({
  search: filterText,
  status: z.enum(["all", ...REQUEST_STATUSES]).optional(),
  sort: filterText,
});

customerRouter.get(
  "/requests/my",
  ...customerOnly,
  asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    const data = await listRequests({
      base: { customer: toObjectId(req.user!.id) },
      search: q.search,
      status: q.status,
      sort: REQUEST_SORTS[q.sort ?? "newest"] ?? REQUEST_SORTS.newest,
      page: q.page,
      limit: q.limit,
      withCustomer: true,
      withOperator: true,
    });
    ok(res, data);
  }),
);

customerRouter.get(
  "/requests/:id",
  ...customerOnly,
  asyncHandler(async (req, res) => {
    // Someone else's request looks exactly like a missing one.
    const doc = await findRequestPopulated({ _id: paramId(req), customer: req.user!.id });
    if (!doc) throw notFound("Request not found");
    ok(res, doc);
  }),
);

customerRouter.patch(
  "/requests/:id/cancel",
  ...customerOnly,
  asyncHandler(async (req, res) => {
    const id = paramId(req);
    const doc = await transition({
      id,
      from: ["REQUESTED", "APPROVED", "SCHEDULED"],
      to: "CANCELLED",
      filter: { customer: req.user!.id },
      timeline: [{ status: "CANCELLED", note: "Cancelled by customer" }],
    }).catch((e) => {
      throw e instanceof Error && e.message.startsWith("This action") ? conflict("Only requests that are not collected yet can be cancelled.") : e;
    });
    await notifyAdmins({ title: "Request cancelled", message: `${req.user!.name} cancelled ${doc.requestNumber}.`, type: "request_cancelled", link: requestLink("admin", id) });
    await notify(doc.operator, { title: "Request cancelled", message: `${doc.requestNumber} was cancelled by the customer.`, type: "request_cancelled", link: requestLink("operator", id) });
    ok(res, await findRequestPopulated({ _id: id }), "Request cancelled");
  }),
);

/* ---------- payments ---------- */
customerRouter.post(
  "/payments/session",
  ...customerOnly,
  paymentLimiter,
  asyncHandler(async (req, res) => {
    const { requestId } = z.object({ requestId: objectIdSchema }).parse(req.body);
    const request = await CollectionRequest.findOne({ _id: requestId, customer: req.user!.id }).lean();
    if (!request) throw notFound("Request not found");
    if (request.status !== "AWAITING_PAYMENT" || request.finalFee == null) throw conflict("This request is not ready for payment.");
    if (await Payment.exists({ request: request._id, status: "PAID" })) throw conflict("This request has already been paid.");

    const amount = round2(request.finalFee);
    if (amount <= 0) throw conflict("Nothing to pay for this request.");

    const me = await User.findById(req.user!.id).lean();
    const tranId = `${request.requestNumber}-${randomBytes(4).toString("hex")}`;
    const payment = await Payment.create({
      request: request._id,
      customer: req.user!.id,
      requestNumber: request.requestNumber,
      transactionId: tranId,
      amount,
      status: "PENDING",
    });

    try {
      const url = await initSession({
        tranId,
        amount,
        productName: `Waste collection ${request.requestNumber}`,
        customer: { name: req.user!.name, email: req.user!.email, phone: me?.phone, address: me?.address },
      });
      await CollectionRequest.updateOne({ _id: request._id, status: "AWAITING_PAYMENT" }, { paymentStatus: "PENDING" });
      ok(res, { url });
    } catch (e) {
      await Payment.updateOne({ _id: payment._id }, { status: "FAILED", failureReason: "Could not start gateway session" });
      throw e;
    }
  }),
);

customerRouter.get(
  "/payments/my",
  ...customerOnly,
  asyncHandler(async (req, res) => {
    const { page, limit } = pageSchema.parse(req.query);
    const filter = { customer: req.user!.id };
    const [rows, total] = await Promise.all([
      Payment.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Payment.countDocuments(filter),
    ]);
    const items = rows.map(({ request, valId, bankTranId, ...p }) => ({ ...p, requestId: String(request), gatewayRef: bankTranId ?? valId, method: p.method ?? "SSLCommerz" }));
    ok(res, { items, meta: buildMeta(page, limit, total) });
  }),
);

/* ---------- gateway callbacks (public; protected by server-side validation) ---------- */
const redirectTo = (res: import("express").Response, outcome: string, requestId?: string) =>
  res.redirect(303, `${env.FRONTEND_URL}/dashboard/payments/result?outcome=${outcome}${requestId ? `&request=${requestId}` : ""}`);

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

paymentCallbackRouter.post(
  "/payments/sslcommerz/success",
  asyncHandler(async (req, res) => {
    const tranId = str(req.body?.tran_id);
    if (!tranId) return redirectTo(res, "failed");
    const r = await settle(tranId, str(req.body?.val_id), req.body);
    redirectTo(res, r.outcome, r.requestId);
  }),
);

paymentCallbackRouter.post(
  "/payments/sslcommerz/fail",
  asyncHandler(async (req, res) => {
    const tranId = str(req.body?.tran_id);
    const id = tranId ? await markNotPaid(tranId, "Payment failed at gateway") : undefined;
    redirectTo(res, "failed", id);
  }),
);

paymentCallbackRouter.post(
  "/payments/sslcommerz/cancel",
  asyncHandler(async (req, res) => {
    const tranId = str(req.body?.tran_id);
    const id = tranId ? await markNotPaid(tranId, "Payment cancelled by customer") : undefined;
    redirectTo(res, "failed", id);
  }),
);

paymentCallbackRouter.post(
  "/payments/sslcommerz/ipn",
  asyncHandler(async (req, res) => {
    const tranId = str(req.body?.tran_id);
    if (tranId && (req.body?.status === "VALID" || req.body?.status === "VALIDATED")) {
      await settle(tranId, str(req.body?.val_id), req.body);
    }
    res.status(200).json({ received: true });
  }),
);
