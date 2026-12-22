import type { PipelineStage } from "mongoose";

import { CollectionRequest } from "../models/collection-request.js";
import { buildMeta, escapeRegex } from "../utils/misc.js";

export interface ListRequestsOptions {
  /** Ownership scope, e.g. { customer: id } or { operator: id }. Always applied. */
  base: Record<string, unknown>;
  search?: string;
  /** Also search customer name (admin + operator). Otherwise only the request number. */
  searchByCustomer?: boolean;
  status?: string;
  paymentStatus?: string;
  sort: Record<string, 1 | -1>;
  page: number;
  limit: number;
  withCustomer?: boolean;
  withOperator?: boolean;
}

const personProjection = (field: string, fallbackId: string) => ({
  $cond: [
    field,
    {
      _id: `${field}._id`,
      name: `${field}.name`,
      email: `${field}.email`,
      phone: `${field}.phone`,
      image: `${field}.image`,
    },
    { _id: fallbackId, name: "Unknown user" },
  ],
});

/**
 * One aggregation for search + filter + sort + pagination.
 * Customer and operator are joined from Better Auth's "user" collection.
 */
export async function listRequests(o: ListRequestsOptions) {
  const match: Record<string, unknown> = { ...o.base };
  if (o.status && o.status !== "all") match.status = o.status;
  if (o.paymentStatus && o.paymentStatus !== "all") match.paymentStatus = o.paymentStatus;

  const rx = o.search ? new RegExp(escapeRegex(o.search), "i") : null;
  if (rx && !o.searchByCustomer) match.requestNumber = rx;

  const joinCustomer = !!o.withCustomer || (!!rx && !!o.searchByCustomer);

  const pipeline: PipelineStage[] = [{ $match: match }];

  if (joinCustomer) {
    pipeline.push(
      { $lookup: { from: "user", localField: "customer", foreignField: "_id", as: "_c" } },
      { $addFields: { _c: { $first: "$_c" } } },
    );
  }
  if (rx && o.searchByCustomer) {
    pipeline.push({ $match: { $or: [{ requestNumber: rx }, { "_c.name": rx }] } });
  }
  if (o.withOperator) {
    pipeline.push(
      { $lookup: { from: "user", localField: "operator", foreignField: "_id", as: "_o" } },
      { $addFields: { _o: { $first: "$_o" } } },
    );
  }

  pipeline.push({
    $addFields: {
      _totalEstimated: { $sum: "$items.estimatedWeight" },
      _fee: { $ifNull: ["$finalFee", "$estimatedFee"] },
    },
  });

  if (o.withCustomer) {
    pipeline.push({ $addFields: { customer: personProjection("$_c", "$customer") } });
  }
  if (o.withOperator) {
    pipeline.push({
      $addFields: { operator: { $cond: ["$_o", personProjection("$_o", "$operator"), null] } },
    });
  }

  pipeline.push(
    { $sort: { ...o.sort, _id: -1 } },
    {
      $facet: {
        items: [
          { $skip: (o.page - 1) * o.limit },
          { $limit: o.limit },
          { $unset: ["_c", "_o", "_totalEstimated", "_fee"] },
        ],
        total: [{ $count: "n" }],
      },
    },
  );

  const [res] = await CollectionRequest.aggregate(pipeline);
  const total: number = res?.total?.[0]?.n ?? 0;
  return { items: res?.items ?? [], meta: buildMeta(o.page, o.limit, total) };
}

/** Single request with customer/operator details filled in. */
export function findRequestPopulated(filter: Record<string, unknown>) {
  return CollectionRequest.findOne(filter)
    .populate("customer", "name email phone image")
    .populate("operator", "name email phone image")
    .lean();
}

export const REQUEST_SORTS: Record<string, Record<string, 1 | -1>> = {
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  "fee-desc": { _fee: -1 },
  "pickup-asc": { preferredDate: 1 },
  "pickup-desc": { preferredDate: -1 },
  "weight-desc": { _totalEstimated: -1 },
};
