import mongoose, { Schema } from "mongoose";

const schema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    type: { type: String, required: true },
    link: String,
    isRead: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false, collection: "notifications" },
);

schema.index({ user: 1, createdAt: -1 });

export const Notification = mongoose.models.Notification || mongoose.model("Notification", schema);
