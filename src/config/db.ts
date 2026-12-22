import mongoose from "mongoose";

import { env } from "./env.js";

export async function connectDb() {
  mongoose.set("strictQuery", false);
  await mongoose.connect(env.MONGODB_URI, {
    dbName: env.MONGODB_DB,
    serverSelectionTimeoutMS: 10_000,
  });
  console.log(`✅ MongoDB connected (db: ${mongoose.connection.name})`);
}
