import { env } from "../config/env.js";
import type { RequestStatus } from "../constants.js";
import { REQUEST_STATUSES } from "../constants.js";
import { CollectionRequest } from "../models/collection-request.js";
import { Payment } from "../models/payment.js";
import { User, customerFilter } from "../models/user.js";
import { round2, round3 } from "../utils/misc.js";
import { findRequestPopulated } from "./request-list.js";

type Row = Record<string, unknown>;

/** Fills missing statuses with 0 so charts always have every bar. */
const fillStatuses = (rows: { _id: RequestStatus; count: number }[]) =>
  REQUEST_STATUSES.map((s) => ({ status: s, count: rows.find((r) => r._id === s)?.count ?? 0 }));

const WEIGHT_BY_CATEGORY = [
  { $unwind: "$items" },
  { $match: { "items.actualWeight": { $gt: 0 } } },
  { $group: { _id: "$items.categoryName", weight: { $sum: "$items.actualWeight" } } },
  { $sort: { weight: -1 as const } },
];

const mapCategories = (rows: Row[]) => rows.map((r) => ({ name: String(r._id), weight: round3(Number(r.weight)) }));

/** Last N month keys ("YYYY-MM") and labels in the app timezone. */
export function lastMonths(n = 6, now = new Date(), tz = env.APP_TIMEZONE) {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit" });
  const parts = fmt.formatToParts(now);
  const y = Number(parts.find((p) => p.type === "year")!.value);
  const m = Number(parts.find((p) => p.type === "month")!.value);
  const out: { key: string; label: string }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push({
      key: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
      label: d.toLocaleString("en-US", { month: "short", timeZone: "UTC" }),
    });
  }
  return out;
}

const startOfWindow = (n = 6) => new Date(Date.now() - (n * 31 + 2) * 86_400_000);

export async function adminStats() {
  const months = lastMonths(6);
  const since = startOfWindow(6);

  const [
    totalCustomers,
    totalOperators,
    reqFacet,
    revenueTotal,
    monthlyRevenueRows,
    centerRows,
  ] = await Promise.all([
    User.countDocuments(customerFilter),
    User.countDocuments({ role: "operator" }),
    CollectionRequest.aggregate([
      {
        $facet: {
          total: [{ $count: "n" }],
          status: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
          weight: [
            { $unwind: "$items" },
            {
              $group: {
                _id: null,
                actual: { $sum: { $ifNull: ["$items.actualWeight", 0] } },
                recyclable: { $sum: { $ifNull: ["$items.recyclableWeight", 0] } },
                non: { $sum: { $ifNull: ["$items.nonRecyclableWeight", 0] } },
              },
            },
          ],
          monthly: [
            { $match: { createdAt: { $gte: since } } },
            { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: env.APP_TIMEZONE } }, count: { $sum: 1 } } },
          ],
          categories: WEIGHT_BY_CATEGORY,
          areas: [
            { $unwind: "$items" },
            {
              $group: {
                _id: { req: "$_id", area: "$areaName" },
                weight: { $sum: { $ifNull: ["$items.actualWeight", 0] } },
              },
            },
            { $group: { _id: "$_id.area", count: { $sum: 1 }, weight: { $sum: "$weight" } } },
            { $sort: { count: -1 } },
            { $limit: 8 },
          ],
        },
      },
    ]),
    Payment.aggregate([{ $match: { status: "PAID" } }, { $group: { _id: null, total: { $sum: "$amount" } } }]),
    Payment.aggregate([
      { $match: { status: "PAID", paidAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$paidAt", timezone: env.APP_TIMEZONE } }, revenue: { $sum: "$amount" } } },
    ]),
    CollectionRequest.aggregate([
      { $unwind: "$items" },
      { $match: { "items.recyclingCenterName": { $exists: true, $ne: null } } },
      {
        $group: {
          _id: "$items.recyclingCenterName",
          recycledKg: { $sum: { $ifNull: ["$items.recyclableWeight", 0] } },
          processed: { $sum: { $cond: [{ $eq: ["$items.processingStatus", "PROCESSED"] }, 1, 0] } },
        },
      },
      { $sort: { recycledKg: -1 } },
      { $limit: 8 },
    ]),
  ]);

  const f = reqFacet[0];
  const statusRows = f.status as { _id: RequestStatus; count: number }[];
  const count = (s: RequestStatus) => statusRows.find((r) => r._id === s)?.count ?? 0;
  const w = f.weight[0] ?? { actual: 0, recyclable: 0, non: 0 };

  return {
    totalCustomers,
    totalOperators,
    totalRequests: f.total[0]?.n ?? 0,
    pendingRequests: count("REQUESTED"),
    scheduledPickups: count("SCHEDULED"),
    completedRequests: count("COMPLETED"),
    totalWasteKg: round3(w.actual),
    totalRecycledKg: round3(w.recyclable),
    totalRevenue: round2(revenueTotal[0]?.total ?? 0),
    monthlyRequests: months.map((m) => ({
      month: m.label,
      count: (f.monthly as Row[]).find((r) => r._id === m.key)?.count ?? 0,
    })),
    monthlyRevenue: months.map((m) => ({
      month: m.label,
      revenue: round2(Number(monthlyRevenueRows.find((r) => r._id === m.key)?.revenue ?? 0)),
    })),
    categoryDistribution: mapCategories(f.categories),
    recycledVsNon: [
      { name: "Recycled", value: round3(w.recyclable) },
      { name: "Non-recyclable", value: round3(w.non) },
    ],
    statusDistribution: fillStatuses(statusRows),
    areaStats: (f.areas as Row[]).map((a) => ({ area: String(a._id), count: Number(a.count), weight: round3(Number(a.weight)) })),
    centerPerformance: centerRows.map((c) => ({ center: String(c._id), recycledKg: round3(c.recycledKg), processed: c.processed })),
  };
}

export async function customerStats(customerId: import("mongoose").Types.ObjectId) {
  const [agg, paid, recentDocs] = await Promise.all([
    CollectionRequest.aggregate([
      { $match: { customer: customerId } },
      {
        $facet: {
          status: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
          weight: [
            { $unwind: "$items" },
            { $group: { _id: null, kg: { $sum: { $ifNull: ["$items.actualWeight", 0] } } } },
          ],
        },
      },
    ]),
    Payment.aggregate([{ $match: { customer: customerId, status: "PAID" } }, { $group: { _id: null, total: { $sum: "$amount" } } }]),
    CollectionRequest.find({ customer: customerId }).sort({ createdAt: -1 }).limit(5).lean(),
  ]);
  const rows = agg[0].status as { _id: RequestStatus; count: number }[];
  const c = (s: RequestStatus) => rows.find((r) => r._id === s)?.count ?? 0;
  const me = await User.findById(customerId).select("name email phone image").lean();
  return {
    totalRequests: rows.reduce((s, r) => s + r.count, 0),
    pendingRequests: c("REQUESTED"),
    scheduledPickups: c("SCHEDULED"),
    completedCollections: c("COMPLETED"),
    totalWasteKg: round3(agg[0].weight[0]?.kg ?? 0),
    totalPaid: round2(paid[0]?.total ?? 0),
    statusOverview: fillStatuses(rows),
    recent: recentDocs.map((r) => ({ ...r, customer: me ?? { _id: customerId, name: "You" }, operator: null })),
  };
}

export async function operatorStats(operatorId: import("mongoose").Types.ObjectId) {
  const [agg] = await CollectionRequest.aggregate([
    { $match: { operator: operatorId } },
    {
      $facet: {
        status: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        kg: [
          { $unwind: "$items" },
          { $group: { _id: null, kg: { $sum: { $ifNull: ["$items.actualWeight", 0] } } } },
        ],
        categories: WEIGHT_BY_CATEGORY,
      },
    },
  ]);
  const rows = agg.status as { _id: RequestStatus; count: number }[];
  const c = (s: RequestStatus) => rows.find((r) => r._id === s)?.count ?? 0;
  return {
    totalAssigned: rows.reduce((s, r) => s + r.count, 0),
    newAssigned: c("APPROVED"),
    scheduled: c("SCHEDULED"),
    collected: c("COLLECTED") + c("AWAITING_PAYMENT") + c("PAID"),
    completed: c("COMPLETED"),
    totalCollectedKg: round3(agg.kg[0]?.kg ?? 0),
    statusStats: fillStatuses(rows),
    categoryDistribution: mapCategories(agg.categories),
  };
}

export { findRequestPopulated };
