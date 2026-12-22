import mongoose, { Schema } from "mongoose";

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    location: { type: String, trim: true, maxlength: 200 },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true, versionKey: false, collection: "recycling_centers" },
);

schema.index({ name: 1 }, { unique: true, collation: { locale: "en", strength: 2 } });

export const RecyclingCenter = mongoose.models.RecyclingCenter || mongoose.model("RecyclingCenter", schema);
