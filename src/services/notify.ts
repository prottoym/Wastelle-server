import type { Types } from "mongoose";

import { Notification } from "../models/notification.js";
import { User } from "../models/user.js";

type Id = string | Types.ObjectId;
type Audience = "customer" | "operator" | "admin";

export type NotificationType =
  | "request_created"
  | "request_approved"
  | "request_rejected"
  | "request_cancelled"
  | "pickup_scheduled"
  | "waste_collected"
  | "payment_completed"
  | "recycling_completed"
  | "operator_assigned";

/** Where the notification should take each kind of user. */
export const requestLink = (audience: Audience, requestId: Id) =>
  audience === "customer"
    ? `/dashboard/requests/${requestId}`
    : audience === "operator"
      ? `/operator/requests/${requestId}`
      : `/admin/requests/${requestId}`;

export interface NotifyInput {
  title: string;
  message: string;
  type: NotificationType;
  link?: string;
}

/** Notifications are best-effort: a failure here must never break the main action. */
export async function notify(userId: Id | null | undefined, input: NotifyInput) {
  if (!userId) return;
  try {
    await Notification.create({ user: userId, ...input });
  } catch (e) {
    console.error("Failed to create notification:", e);
  }
}

export async function notifyAdmins(input: NotifyInput) {
  try {
    const admins = await User.find({ role: "admin", isActive: { $ne: false } }).select("_id").lean();
    if (admins.length === 0) return;
    await Notification.insertMany(admins.map((a) => ({ user: a._id, ...input })));
  } catch (e) {
    console.error("Failed to notify admins:", e);
  }
}
