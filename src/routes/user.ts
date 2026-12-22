import { Router } from "express";
import { z } from "zod";

import { aiLimiter, uploadLimiter } from "../middleware/rate-limit.js";
import { authenticate, optionalAuth } from "../middleware/auth.js";
import { assertImage, upload } from "../middleware/upload.js";
import { Category } from "../models/category.js";
import { Notification } from "../models/notification.js";
import { User } from "../models/user.js";
import { uploadImage } from "../services/cloudinary.js";
import { chat, systemPrompt } from "../services/gemini.js";
import { notFound } from "../utils/errors.js";
import { asyncHandler, ok } from "../utils/http.js";
import { buildMeta, pageSchema, paramId, phoneSchema, toObjectId } from "../utils/misc.js";

export const userRouter = Router();

const PUBLIC_FIELDS = "name email phone address image role isActive createdAt";

userRouter.get(
  "/users/me",
  authenticate,
  asyncHandler(async (req, res) => {
    const me = await User.findById(req.user!.id).select(PUBLIC_FIELDS).lean();
    if (!me) throw notFound();
    ok(res, me);
  }),
);

// Whitelist: role, email, isActive can never be changed from here.
const profileBody = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  phone: z.union([phoneSchema, z.literal("")]).optional(),
  address: z.string().trim().max(300).optional(),
  image: z.union([z.string().url(), z.literal("")]).optional(),
});

userRouter.patch(
  "/users/me",
  authenticate,
  asyncHandler(async (req, res) => {
    const body = profileBody.parse(req.body);
    const me = await User.findByIdAndUpdate(req.user!.id, { $set: { ...body, updatedAt: new Date() } }, { new: true })
      .select(PUBLIC_FIELDS)
      .lean();
    ok(res, me, "Profile updated");
  }),
);

/* ---------- notifications ---------- */
userRouter.get(
  "/notifications",
  authenticate,
  asyncHandler(async (req, res) => {
    const { page, limit } = pageSchema.parse(req.query);
    const user = toObjectId(req.user!.id);
    const [items, total, unread] = await Promise.all([
      Notification.find({ user }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Notification.countDocuments({ user }),
      Notification.countDocuments({ user, isRead: false }),
    ]);
    ok(res, { items, meta: { ...buildMeta(page, limit, total), unread } });
  }),
);

userRouter.patch(
  "/notifications/read-all",
  authenticate,
  asyncHandler(async (req, res) => {
    await Notification.updateMany({ user: req.user!.id, isRead: false }, { isRead: true });
    ok(res, null, "All notifications marked as read");
  }),
);

userRouter.patch(
  "/notifications/:id/read",
  authenticate,
  asyncHandler(async (req, res) => {
    const r = await Notification.updateOne({ _id: paramId(req), user: req.user!.id }, { isRead: true });
    if (r.matchedCount === 0) throw notFound();
    ok(res, null);
  }),
);

/* ---------- image upload ---------- */
userRouter.post(
  "/uploads/image",
  authenticate,
  uploadLimiter,
  upload.single("image"),
  asyncHandler(async (req, res) => {
    assertImage(req.file);
    ok(res, { url: await uploadImage(req.file!.buffer) }, "Uploaded", 201);
  }),
);

/* ---------- AI chat (public widget, so auth is optional) ---------- */
const chatBody = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(1500) }))
    .min(1)
    .max(30),
});

userRouter.post(
  "/ai/chat",
  aiLimiter,
  optionalAuth,
  asyncHandler(async (req, res) => {
    const { messages } = chatBody.parse(req.body);
    const cats = await Category.find({ isActive: true }).select("name pricePerKg").lean();
    const reply = await chat(messages, systemPrompt(cats));
    ok(res, { reply });
  }),
);
