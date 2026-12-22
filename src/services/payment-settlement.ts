import { CollectionRequest } from "../models/collection-request.js";
import { Payment } from "../models/payment.js";
import { notify, notifyAdmins, requestLink } from "./notify.js";
import { validateWithGateway, validationMatches } from "./sslcommerz.js";

export type Outcome = "success" | "failed" | "pending";

/** Marks the request as PAID. Safe to call many times. */
async function ensureRequestPaid(requestId: unknown, customerId: unknown, requestNumber: string) {
  const updated = await CollectionRequest.findOneAndUpdate(
    { _id: requestId, status: "AWAITING_PAYMENT" },
    { $set: { status: "PAID", paymentStatus: "PAID" }, $push: { timeline: { status: "PAID", at: new Date(), note: "Online payment received" } } },
    { new: true },
  ).lean();
  if (updated) {
    await notify(customerId as string, {
      title: "Payment received",
      message: `Payment for ${requestNumber} was successful. Thank you!`,
      type: "payment_completed",
      link: requestLink("customer", String(requestId)),
    });
    if (updated.operator) {
      await notify(updated.operator, {
        title: "Payment received",
        message: `${requestNumber} has been paid. You can finish recycling records.`,
        type: "payment_completed",
        link: requestLink("operator", String(requestId)),
      });
    }
    await notifyAdmins({
      title: "Payment received",
      message: `${requestNumber} has been paid.`,
      type: "payment_completed",
      link: requestLink("admin", String(requestId)),
    });
  }
}

/**
 * Handles a gateway callback (success redirect or IPN). Idempotent:
 * the same callback can arrive several times and still pays only once.
 */
export async function settle(tranId: string, valId: string | undefined, rawBody: unknown): Promise<{ outcome: Outcome; requestId?: string }> {
  const payment = await Payment.findOne({ transactionId: tranId });
  if (!payment) return { outcome: "failed" };
  const requestId = String(payment.request);

  if (payment.status === "PAID") {
    await ensureRequestPaid(payment.request, payment.customer, payment.requestNumber);
    return { outcome: "success", requestId };
  }
  if (!valId) return { outcome: "failed", requestId };

  const v = await validateWithGateway(valId);
  if (!v) return { outcome: "pending", requestId }; // gateway unreachable: IPN/retry can finish it
  const check = validationMatches(v, { tranId, amount: payment.amount });
  if (!check.ok) {
    if (payment.status !== "PAID") {
      await Payment.updateOne({ _id: payment._id, status: { $ne: "PAID" } }, { $set: { status: "FAILED", failureReason: check.reason } });
    }
    return { outcome: "failed", requestId };
  }

  try {
    const won = await Payment.findOneAndUpdate(
      { _id: payment._id, status: { $in: ["PENDING", "FAILED"] }, needsReview: { $ne: true } },
      {
        $set: {
          status: "PAID",
          paidAt: new Date(),
          valId,
          bankTranId: v.bank_tran_id,
          method: v.card_type ?? "SSLCommerz",
          failureReason: null,
          gatewayResponse: { callback: rawBody, validation: v },
        },
      },
      { new: true },
    );
    if (!won) {
      const again = await Payment.findById(payment._id);
      if (again?.status === "PAID") {
        await ensureRequestPaid(again.request, again.customer, again.requestNumber);
        return { outcome: "success", requestId };
      }
      return { outcome: "failed", requestId };
    }
  } catch (e) {
    if ((e as { code?: number }).code === 11000) {
      // Another payment already paid this request: flag this one for manual refund.
      await Payment.updateOne(
        { _id: payment._id },
        { $set: { status: "FAILED", needsReview: true, failureReason: "Duplicate payment - needs refund" } },
      );
      await notifyAdmins({
        title: "Duplicate payment",
        message: `A duplicate payment (${tranId}) was received for ${payment.requestNumber} and needs a refund.`,
        type: "payment_completed",
        link: requestLink("admin", requestId),
      });
      return { outcome: "success", requestId };
    }
    throw e;
  }

  await ensureRequestPaid(payment.request, payment.customer, payment.requestNumber);
  return { outcome: "success", requestId };
}

export async function markNotPaid(tranId: string, reason: string) {
  const p = await Payment.findOneAndUpdate(
    { transactionId: tranId, status: "PENDING" },
    { $set: { status: "FAILED", failureReason: reason } },
    { new: true },
  );
  if (p) {
    await CollectionRequest.updateOne({ _id: p.request, status: "AWAITING_PAYMENT", paymentStatus: "PENDING" }, { $set: { paymentStatus: "FAILED" } });
  }
  return p ? String(p.request) : undefined;
}
