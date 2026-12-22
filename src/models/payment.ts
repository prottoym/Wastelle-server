import mongoose, { Schema } from "mongoose";

import { PAYMENT_STATUSES } from "../constants.js";

const schema = new Schema(
  {
    request: { type: Schema.Types.ObjectId, ref: "CollectionRequest", required: true, index: true },
    customer: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    requestNumber: { type: String, required: true },
    transactionId: { type: String, required: true, unique: true }, // our tran_id sent to the gateway
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "BDT" },
    method: String,
    status: { type: String, enum: PAYMENT_STATUSES, default: "PENDING", index: true },
    paidAt: Date,
    valId: String,
    bankTranId: String,
    failureReason: String,
    needsReview: { type: Boolean, default: false }, // e.g. duplicate or mismatching gateway payment
    gatewayResponse: { type: Schema.Types.Mixed, select: false },
  },
  { timestamps: true, versionKey: false, collection: "payments" },
);

// A request can have only ONE successful payment, enforced by the database.
schema.index({ request: 1 }, { unique: true, partialFilterExpression: { status: "PAID" } });
// The same gateway transaction can never be recorded twice.
schema.index({ valId: 1 }, { unique: true, partialFilterExpression: { valId: { $type: "string" } } });

export const Payment = mongoose.models.Payment || mongoose.model("Payment", schema);
