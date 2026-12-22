import mongoose, { Schema } from "mongoose";

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    image: { type: String, required: true },
    pricePerKg: { type: Number, required: true, min: 0.01 },
    examples: { type: [String], default: [] },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true, versionKey: false, collection: "categories" },
);

// Case-insensitive unique name.
schema.index({ name: 1 }, { unique: true, collation: { locale: "en", strength: 2 } });

export const Category = mongoose.models.Category || mongoose.model("Category", schema);
