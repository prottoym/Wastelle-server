import { Router } from "express";
import { z } from "zod";

import { authenticate, requireRole } from "../middleware/auth.js";
import { Area } from "../models/area.js";
import { Category } from "../models/category.js";
import { CollectionRequest } from "../models/collection-request.js";
import { RecyclingCenter } from "../models/recycling-center.js";
import { conflict, notFound } from "../utils/errors.js";
import { asyncHandler, ok } from "../utils/http.js";
import { buildMeta, escapeRegex, filterText, pageSchema, paramId } from "../utils/misc.js";

export const publicRouter = Router();
export const catalogAdminRouter = Router(); // mounted at /api/admin
export const catalogWriteRouter = Router(); // mounted at /api (POST/PUT/DELETE for admin)

const adminOnly = [authenticate, requireRole("admin")];

/* ---------- shared list query ---------- */
const listQuery = pageSchema.extend({
  search: filterText,
  status: z.enum(["all", "active", "inactive"]).optional().default("all"),
  sort: filterText,
});

const statusFilter = (s: string) => (s === "active" ? { isActive: true } : s === "inactive" ? { isActive: false } : {});
const searchFilter = (s: string | undefined, fields: string[]) =>
  s ? { $or: fields.map((f) => ({ [f]: new RegExp(escapeRegex(s), "i") })) } : {};

/* ---------- categories ---------- */
const examplesSchema = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) =>
    v === undefined
      ? undefined
      : (Array.isArray(v) ? v : v.split(","))
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 20),
  );

const categoryBody = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().min(10).max(500),
  image: z.string().trim().url("Image must be a valid URL"),
  pricePerKg: z.coerce.number().positive(),
  examples: examplesSchema,
  isActive: z.boolean().optional(),
});

publicRouter.get(
  "/categories",
  asyncHandler(async (_req, res) => {
    ok(res, await Category.find({ isActive: true }).sort({ name: 1 }).lean());
  }),
);

publicRouter.get(
  "/areas",
  asyncHandler(async (_req, res) => {
    ok(res, await Area.find({ isActive: true }).sort({ city: 1, name: 1 }).lean());
  }),
);

publicRouter.get(
  "/recycling-centers",
  authenticate,
  asyncHandler(async (req, res) => {
    const activeOnly = req.query.active === "true";
    ok(res, await RecyclingCenter.find(activeOnly ? { isActive: true } : {}).sort({ name: 1 }).lean());
  }),
);

const categorySort: Record<string, Record<string, 1 | -1>> = {
  newest: { createdAt: -1 },
  "name-asc": { name: 1 },
  "price-desc": { pricePerKg: -1 },
  "price-asc": { pricePerKg: 1 },
};

catalogAdminRouter.get(
  "/categories",
  ...adminOnly,
  asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    const filter = { ...statusFilter(q.status), ...searchFilter(q.search, ["name", "description"]) };
    const [items, total] = await Promise.all([
      Category.find(filter)
        .sort(categorySort[q.sort ?? "newest"] ?? categorySort.newest)
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      Category.countDocuments(filter),
    ]);
    ok(res, { items, meta: buildMeta(q.page, q.limit, total) });
  }),
);

catalogWriteRouter.post(
  "/categories",
  ...adminOnly,
  asyncHandler(async (req, res) => {
    const body = categoryBody.parse(req.body);
    ok(res, await Category.create(body), "Category created", 201);
  }),
);

catalogWriteRouter.put(
  "/categories/:id",
  ...adminOnly,
  asyncHandler(async (req, res) => {
    const body = categoryBody.partial().parse(req.body);
    const doc = await Category.findByIdAndUpdate(paramId(req), { $set: body }, { new: true, runValidators: true }).lean();
    if (!doc) throw notFound("Category not found");
    ok(res, doc, "Category updated");
  }),
);

catalogWriteRouter.delete(
  "/categories/:id",
  ...adminOnly,
  asyncHandler(async (req, res) => {
    const id = paramId(req);
    if (await CollectionRequest.exists({ "items.category": id })) {
      // History must keep working, so a used category is only switched off.
      const doc = await Category.findByIdAndUpdate(id, { isActive: false });
      if (!doc) throw notFound("Category not found");
      ok(res, { deactivated: true }, "Category is used by requests, so it was deactivated instead");
      return;
    }
    const doc = await Category.findByIdAndDelete(id);
    if (!doc) throw notFound("Category not found");
    ok(res, { deleted: true }, "Category deleted");
  }),
);

/* ---------- areas ---------- */
const areaBody = z.object({
  name: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(80),
  description: z.string().trim().min(5).max(300),
  isActive: z.boolean().optional(),
});

catalogAdminRouter.get(
  "/areas",
  ...adminOnly,
  asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    const filter = { ...statusFilter(q.status), ...searchFilter(q.search, ["name", "city"]) };
    const [items, total] = await Promise.all([
      Area.find(filter)
        .sort({ city: 1, name: 1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean(),
      Area.countDocuments(filter),
    ]);
    ok(res, { items, meta: buildMeta(q.page, q.limit, total) });
  }),
);

catalogWriteRouter.post(
  "/areas",
  ...adminOnly,
  asyncHandler(async (req, res) => {
    ok(res, await Area.create(areaBody.parse(req.body)), "Area created", 201);
  }),
);

catalogWriteRouter.put(
  "/areas/:id",
  ...adminOnly,
  asyncHandler(async (req, res) => {
    const doc = await Area.findByIdAndUpdate(paramId(req), { $set: areaBody.partial().parse(req.body) }, { new: true, runValidators: true }).lean();
    if (!doc) throw notFound("Area not found");
    ok(res, doc, "Area updated");
  }),
);

catalogWriteRouter.delete(
  "/areas/:id",
  ...adminOnly,
  asyncHandler(async (req, res) => {
    const id = paramId(req);
    if (await CollectionRequest.exists({ area: id })) {
      throw conflict("This area is used by existing requests. Deactivate it instead.");
    }
    const doc = await Area.findByIdAndDelete(id);
    if (!doc) throw notFound("Area not found");
    ok(res, { deleted: true }, "Area deleted");
  }),
);

/* ---------- recycling centers (admin, extra) ---------- */
const centerBody = z.object({
  name: z.string().trim().min(2).max(100),
  location: z.string().trim().max(200).optional(),
  isActive: z.boolean().optional(),
});

catalogAdminRouter.post(
  "/recycling-centers",
  ...adminOnly,
  asyncHandler(async (req, res) => ok(res, await RecyclingCenter.create(centerBody.parse(req.body)), "Center created", 201)),
);

catalogAdminRouter.put(
  "/recycling-centers/:id",
  ...adminOnly,
  asyncHandler(async (req, res) => {
    const doc = await RecyclingCenter.findByIdAndUpdate(paramId(req), { $set: centerBody.partial().parse(req.body) }, { new: true, runValidators: true }).lean();
    if (!doc) throw notFound("Center not found");
    ok(res, doc, "Center updated");
  }),
);
