export const REQUEST_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "REJECTED",
  "SCHEDULED",
  "COLLECTED",
  "AWAITING_PAYMENT",
  "PAID",
  "COMPLETED",
  "CANCELLED",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const PAYMENT_STATUSES = ["UNPAID", "PENDING", "PAID", "FAILED"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PROCESSING_STATUSES = ["PENDING", "PROCESSED"] as const;

// Must match the time slots used by the frontend.
export const TIME_SLOTS = [
  "08:00 AM - 10:00 AM",
  "10:00 AM - 12:00 PM",
  "12:00 PM - 02:00 PM",
  "02:00 PM - 04:00 PM",
  "04:00 PM - 06:00 PM",
] as const;

/** Statuses in which collection has not started yet. */
export const PRE_COLLECTION: RequestStatus[] = ["REQUESTED", "APPROVED", "SCHEDULED"];

export const ROLES = ["admin", "operator", "customer"] as const;
export type Role = (typeof ROLES)[number];

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
