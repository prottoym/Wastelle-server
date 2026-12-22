import { createApp } from "./app.js";
import { env, features } from "./config/env.js";
import { connectDb } from "./config/db.js";

await connectDb();
console.log("✅ MongoDB connected");

const app = createApp();
app.listen(env.PORT, () => {
  console.log(`🚀 Wastelle API on http://localhost:${env.PORT}/api`);
  const off = Object.entries(features).filter(([, v]) => !v).map(([k]) => k);
  if (off.length) console.log(`⚠️  Not configured (related features disabled): ${off.join(", ")}`);
});

process.on("unhandledRejection", (e) => console.error("Unhandled rejection:", e));
