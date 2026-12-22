import mongoose, { Schema } from "mongoose";

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    city: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, required: true, trim: true, maxlength: 300 },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true, versionKey: false, collection: "areas" },
);

schema.index({ name: 1, city: 1 }, { unique: true, collation: { locale: "en", strength: 2 } });

export const Area = mongoose.models.Area || mongoose.model("Area", schema);
