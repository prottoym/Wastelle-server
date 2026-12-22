import mongoose, { Schema } from "mongoose";

import { PAYMENT_STATUSES, PROCESSING_STATUSES, REQUEST_STATUSES } from "../constants.js";

const itemSchema = new Schema(
  {
    category: { type: Schema.Types.ObjectId, ref: "Category", required: true },
    categoryName: { type: String, required: true }, // saved copy: survives category edits
    unitPrice: { type: Number, required: true, min: 0 }, // saved price per kg
    estimatedWeight: { type: Number, required: true, min: 0 },
    actualWeight: { type: Number, min: 0 },
    description: String,
    image: String,
    recyclableWeight: { type: Number, min: 0 },
    nonRecyclableWeight: { type: Number, min: 0 },
    recyclingCenter: { type: Schema.Types.ObjectId, ref: "RecyclingCenter" },
    recyclingCenterName: String,
    processingNotes: String,
    processingStatus: { type: String, enum: PROCESSING_STATUSES, default: "PENDING" },
  },
  { _id: false },
);

const timelineSchema = new Schema(
  {
    status: { type: String, enum: REQUEST_STATUSES, required: true },
    at: { type: Date, required: true },
    note: String,
  },
  { _id: false },
);

const schema = new Schema(
  {
    requestNumber: { type: String, required: true, unique: true },
    customer: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    operator: { type: Schema.Types.ObjectId, ref: "User", index: true },

    items: {
      type: [itemSchema],
      validate: [(v: unknown[]) => v.length > 0, "At least one waste category is required"],
    },

    pickupAddress: { type: String, required: true },
    area: { type: Schema.Types.ObjectId, ref: "Area", required: true, index: true },
    areaName: { type: String, required: true },
    // "YYYY-MM-DD" strings so the date never shifts with the viewer's timezone
    preferredDate: { type: String, required: true },
    preferredTimeSlot: { type: String, required: true },
    instructions: String,

    scheduledDate: String,
    scheduledTimeSlot: String,

    collectedAt: Date,
    collectionNotes: String,
    collectionProof: String,

    estimatedFee: { type: Number, required: true, min: 0 },
    finalFee: { type: Number, min: 0 },

    status: { type: String, enum: REQUEST_STATUSES, default: "REQUESTED", index: true },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: "UNPAID", index: true },
    rejectionReason: String,

    timeline: { type: [timelineSchema], default: [] },
  },
  { timestamps: true, versionKey: false, collection: "collection_requests" },
);

schema.index({ "items.category": 1 });
schema.index({ customer: 1, createdAt: -1 });
schema.index({ operator: 1, status: 1 });

export const CollectionRequest =
  mongoose.models.CollectionRequest || mongoose.model("CollectionRequest", schema);
