import { round2, round3 } from "../utils/misc.js";

export const WEIGHT_TOLERANCE = 0.001;

export interface FeeItem {
  unitPrice: number;
  estimatedWeight?: number;
  actualWeight?: number;
}

/** Estimated fee = Σ(estimated weight × saved unit price). */
export const estimateFee = (items: FeeItem[]) =>
  round2(items.reduce((s, i) => s + (i.estimatedWeight ?? 0) * i.unitPrice, 0));

/** Final fee is always computed on the server from actual weights. */
export const finalFee = (items: FeeItem[]) =>
  round2(items.reduce((s, i) => s + (i.actualWeight ?? 0) * i.unitPrice, 0));

/** Recyclable + non-recyclable must equal the actual collected weight. */
export function recyclingSumValid(actual: number, recyclable: number, nonRecyclable: number) {
  return Math.abs(round3(recyclable + nonRecyclable) - round3(actual)) <= WEIGHT_TOLERANCE;
}
