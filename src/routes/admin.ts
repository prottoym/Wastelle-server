import { Router } from "express";
import { z } from "zod";

import { REQUEST_STATUSES, PAYMENT_STATUSES } from "../constants.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { CollectionRequest } from "../models/collection-request.js";
import { User } from "../models/user.js";
import { createAuthUser, deleteAuthUser, endSessions } from "../services/better-auth-admin.js";
import { notify, requestLink } from "../services/notify.js";
import { REQUEST_SORTS, findRequestPopulated, listRequests } from "../services/request-list.js";
import { transition } from "../services/request-transition.js";
import { adminStats } from "../services/stats.js";
import { badRequest, notFound } from "../utils/errors.js";
import { asyncHandler, ok } from "../utils/http.js";
import { buildMeta, escapeRegex, filterText, objectIdSchema, pageSchema, paramId, phoneSchema, toObjectId } from "../utils/misc.js";

export const adminRouter = Router();
adminRouter.use("/admin", authenticate, requireRole("admin"));

adminRouter.get("/admin/stats", asyncHandler(async (_req, res) => ok(res, await adminStats())));

/* ---------- requests ---------- */
const listQuery = pageSchema.extend({
  search: filterText,
  status: z.enum(["all", ...REQUEST_STATUSES]).optional(),
  paymentStatus: z.enum(["all", ...PAYMENT_STATUSES]).optional(),
  sort: filterText,
});

adminRouter.get(
  "/admin/requests",
  asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    ok(
      res,
      await listRequests({
        base: {},
        search: q.search,
        searchByCustomer: true,
        status: q.status,
        paymentStatus: q.paymentStatus,
        sort: REQUEST_SORTS[q.sort ?? "newest"] ?? REQUEST_SORTS.newest,
        page: q.page,
        limit: q.limit,
        withCustomer: true,
        withOperator: true,
      }),
    );
  }),
);

adminRouter.get(
  "/admin/requests/:id",
  asyncHandler(async (req, res) => {
    const doc = await findRequestPopulated({ _id: paramId(req) });
    if (!doc) throw notFound("Request not found");
    ok(res, doc);
  }),
);

async function activeOperator(id: string) {
  const op = await User.findOne({ _id: toObjectId(id), role: "operator", isActive: { $ne: false } }).lean();
  if (!op) throw badRequest("operatorId: Choose an active operator");
  return op;
}

const operatorBody = z.object({ operatorId: objectIdSchema });

adminRouter.patch(
  "/admin/requests/:id/approve",
  asyncHandler(async (req, res) => {
    const { operatorId } = operatorBody.parse(req.body);
    const op = await activeOperator(operatorId);
    const doc = await transition({
      id: paramId(req),
      from: ["REQUESTED"],
      to: "APPROVED",
      set: { operator: op._id },
      timeline: [{ status: "APPROVED", note: `Approved and assigned to ${op.name}` }],
    });
    await notify(doc.customer, { title: "Request approved", message: `${doc.requestNumber} was approved. ${op.name} will collect it.`, type: "request_approved", link: requestLink("customer", doc._id) });
    await notify(op._id, { title: "New assignment", message: `${doc.requestNumber} was assigned to you.`, type: "operator_assigned", link: requestLink("operator", doc._id) });
    ok(res, await findRequestPopulated({ _id: doc._id }), "Request approved");
  }),
);

adminRouter.patch(
  "/admin/requests/:id/reassign",
  asyncHandler(async (req, res) => {
    const { operatorId } = operatorBody.parse(req.body);
    const op = await activeOperator(operatorId);
    const before = await CollectionRequest.findById(paramId(req)).select("operator").lean();
    const doc = await transition({
      id: paramId(req),
      from: ["APPROVED", "SCHEDULED"],
      set: { operator: op._id },
    });
    await notify(op._id, { title: "New assignment", message: `${doc.requestNumber} was assigned to you.`, type: "operator_assigned", link: requestLink("operator", doc._id) });
    if (before?.operator && String(before.operator) !== String(op._id)) {
      await notify(before.operator, { title: "Assignment removed", message: `${doc.requestNumber} was reassigned to another operator.`, type: "operator_assigned" });
    }
    await notify(doc.customer, { title: "Operator changed", message: `${doc.requestNumber} now has a new operator: ${op.name}.`, type: "operator_assigned", link: requestLink("customer", doc._id) });
    ok(res, await findRequestPopulated({ _id: doc._id }), "Operator reassigned");
  }),
);

adminRouter.patch(
  "/admin/requests/:id/reject",
  asyncHandler(async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(5, "Please give a reason (min 5 characters)").max(300) }).parse(req.body);
    const doc = await transition({
      id: paramId(req),
      from: ["REQUESTED"],
      to: "REJECTED",
      set: { rejectionReason: reason },
      timeline: [{ status: "REJECTED", note: reason }],
    });
    await notify(doc.customer, { title: "Request rejected", message: `${doc.requestNumber} was rejected: ${reason}`, type: "request_rejected", link: requestLink("customer", doc._id) });
    ok(res, await findRequestPopulated({ _id: doc._id }), "Request rejected");
  }),
);

adminRouter.patch(
  "/admin/requests/:id/cancel",
  asyncHandler(async (req, res) => {
    const doc = await transition({
      id: paramId(req),
      from: ["REQUESTED", "APPROVED", "SCHEDULED"],
      to: "CANCELLED",
      timeline: [{ status: "CANCELLED", note: "Cancelled by admin" }],
    });
    await notify(doc.customer, { title: "Request cancelled", message: `${doc.requestNumber} was cancelled by an admin.`, type: "request_cancelled", link: requestLink("customer", doc._id) });
    await notify(doc.operator, { title: "Request cancelled", message: `${doc.requestNumber} was cancelled.`, type: "request_cancelled", link: requestLink("operator", doc._id) });
    ok(res, await findRequestPopulated({ _id: doc._id }), "Request cancelled");
  }),
);

/* ---------- operators ---------- */
const opListQuery = pageSchema.extend({
  search: filterText,
  status: z.enum(["all", "active", "inactive"]).optional().default("all"),
  sort: filterText,
});

const OP_SORT: Record<string, Record<string, 1 | -1>> = {
  newest: { createdAt: -1 },
  "name-asc": { name: 1 },
  "workload-desc": { "stats.assigned": -1 },
};

const statsLookup = [
  {
    $lookup: {
      from: "collection_requests",
      let: { uid: "$_id" },
      pipeline: [
        { $match: { $expr: { $eq: ["$operator", "$$uid"] } } },
        {
          $group: {
            _id: null,
            assigned: { $sum: 1 },
            completed: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } },
            collectedKg: { $sum: { $sum: "$items.actualWeight" } },
          },
        },
      ],
      as: "_s",
    },
  },
  {
    $addFields: {
      stats: {
        assigned: { $ifNull: [{ $first: "$_s.assigned" }, 0] },
        completed: { $ifNull: [{ $first: "$_s.completed" }, 0] },
        collectedKg: { $round: [{ $ifNull: [{ $first: "$_s.collectedKg" }, 0] }, 3] },
      },
    },
  },
  { $project: { _s: 0, __v: 0 } },
];

adminRouter.get(
  "/admin/operators",
  asyncHandler(async (req, res) => {
    const q = opListQuery.parse(req.query);
    const match: Record<string, unknown> = { role: "operator" };
    if (q.status === "active") match.isActive = { $ne: false };
    if (q.status === "inactive") match.isActive = false;
    if (q.search) {
      const rx = new RegExp(escapeRegex(q.search), "i");
      match.$or = [{ name: rx }, { email: rx }, { phone: rx }];
    }
    const [r] = await User.aggregate([
      { $match: match },
      ...statsLookup,
      { $addFields: { isActive: { $ne: ["$isActive", false] } } },
      { $sort: { ...(OP_SORT[q.sort ?? "newest"] ?? OP_SORT.newest), _id: -1 } },
      { $project: { password: 0, emailVerified: 0, role: 0 } },
      { $facet: { items: [{ $skip: (q.page - 1) * q.limit }, { $limit: q.limit }], total: [{ $count: "n" }] } },
    ]);
    ok(res, { items: r.items, meta: buildMeta(q.page, q.limit, r.total[0]?.n ?? 0) });
  }),
);

async function operatorWithStats(id: import("mongoose").Types.ObjectId) {
  const [op] = await User.aggregate([
    { $match: { _id: id, role: "operator" } },
    ...statsLookup,
    { $addFields: { isActive: { $ne: ["$isActive", false] } } },
    { $project: { emailVerified: 0, role: 0 } },
  ]);
  if (!op) throw notFound("Operator not found");
  return op;
}

adminRouter.get(
  "/admin/operators/:id",
  asyncHandler(async (req, res) => {
    const id = paramId(req);
    const [op, requests] = await Promise.all([
      operatorWithStats(id),
      CollectionRequest.find({ operator: id }).sort({ createdAt: -1 }).limit(20).select("requestNumber status preferredDate areaName finalFee estimatedFee createdAt").lean(),
    ]);
    ok(res, { ...op, requests });
  }),
);

const createOperator = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  phone: phoneSchema,
  password: z.string().min(8).max(128),
});

adminRouter.post(
  "/admin/operators",
  asyncHandler(async (req, res) => {
    const b = createOperator.parse(req.body);
    const user = await createAuthUser({ name: b.name, email: b.email, password: b.password });
    try {
      await User.updateOne({ _id: user._id }, { $set: { role: "operator", phone: b.phone, isActive: true, emailVerified: true } });
    } catch (e) {
      await deleteAuthUser(user._id); // never leave a half-created login behind
      throw e;
    }
    ok(res, await operatorWithStats(user._id), "Operator created", 201);
  }),
);

adminRouter.put(
  "/admin/operators/:id",
  asyncHandler(async (req, res) => {
    const b = z.object({ name: z.string().trim().min(2).max(80), phone: phoneSchema }).parse(req.body);
    const r = await User.updateOne({ _id: paramId(req), role: "operator" }, { $set: b });
    if (r.matchedCount === 0) throw notFound("Operator not found");
    ok(res, await operatorWithStats(paramId(req)), "Operator updated");
  }),
);

adminRouter.patch(
  "/admin/operators/:id/status",
  asyncHandler(async (req, res) => {
    const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
    const id = paramId(req);
    const r = await User.updateOne({ _id: id, role: "operator" }, { $set: { isActive } });
    if (r.matchedCount === 0) throw notFound("Operator not found");
    if (!isActive) await endSessions(id);
    ok(res, await operatorWithStats(id), isActive ? "Operator activated" : "Operator deactivated");
  }),
);

adminRouter.delete(
  "/admin/operators/:id",
  asyncHandler(async (req, res) => {
    const id = paramId(req);
    const op = await User.findOne({ _id: id, role: "operator" }).lean();
    if (!op) throw notFound("Operator not found");
    if (await CollectionRequest.exists({ operator: id })) {
      await User.updateOne({ _id: id }, { $set: { isActive: false } });
      await endSessions(id);
      ok(res, { deactivated: true }, "Operator has request history, so the account was deactivated instead");
      return;
    }
    await deleteAuthUser(id);
    ok(res, { deleted: true }, "Operator deleted");
  }),
);

