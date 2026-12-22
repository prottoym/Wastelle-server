import mongoose, { Schema } from "mongoose";

const schema = new Schema(
  { _id: { type: String, required: true }, seq: { type: Number, default: 0 } },
  { versionKey: false, collection: "counters" },
);

export const Counter = mongoose.models.Counter || mongoose.model("Counter", schema);

/** Atomic, gap-free-enough counter: WST-2026-00001 */
export async function nextRequestNumber(): Promise<string> {
  const year = new Date().getUTCFullYear();
  const doc = await Counter.findOneAndUpdate(
    { _id: `request-${year}` },
    { $inc: { seq: 1 } },
    { upsert: true, new: true },
  ).lean<{ seq: number }>();
  return `WST-${year}-${String(doc!.seq).padStart(5, "0")}`;
}
