import "dotenv/config";
import { z } from "zod";

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const urlWithDefault = (fallback?: string) => {
  const base = fallback === undefined ? z.string() : z.string().default(fallback);
  return base
    .refine((v) => URL.canParse(v), "must be a valid URL (include http:// or https://)")
    .transform((v) => v.replace(/\/+$/, ""));
};

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),

  MONGODB_URI: z.string().min(1, "is required"),
  MONGODB_DB: optional,

  FRONTEND_URL: urlWithDefault(),
  BACKEND_URL: urlWithDefault("http://localhost:5000"),
  BETTER_AUTH_URL: urlWithDefault(),

  APP_TIMEZONE: z.string().default("Asia/Dhaka"),

  CLOUDINARY_CLOUD_NAME: optional,
  CLOUDINARY_API_KEY: optional,
  CLOUDINARY_API_SECRET: optional,

  GEMINI_API_KEY: optional,
  GEMINI_MODEL: z.string().default("gemini-2.5-flash"),

  // Optional free alternative to Gemini: any OpenAI-compatible provider (Groq, OpenRouter...).
  AI_API_KEY: optional,
  AI_BASE_URL: z.string().default("https://api.groq.com/openai/v1"),
  AI_MODEL: z.string().default("llama-3.3-70b-versatile"),

  SSLCOMMERZ_STORE_ID: optional,
  SSLCOMMERZ_STORE_PASSWORD: optional,
  SSLCOMMERZ_IS_LIVE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("\n❌ Invalid or missing environment variables in your .env file:\n");
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join(".")}: ${issue.message}`);
  }
  console.error("\nSee .env.example for the full list.\n");
  process.exit(1);
}

export const env = parsed.data;

export const features = {
  cloudinary: !!(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET),
  gemini: !!env.GEMINI_API_KEY,
  ai: !!(env.AI_API_KEY || env.GEMINI_API_KEY),
  sslcommerz: !!(env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASSWORD),
};
