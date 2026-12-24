import { env, features } from "../config/env.js";
import { AppError } from "../utils/errors.js";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** Gemini needs to start with a user turn and alternate roles. */
export function normalizeMessages(messages: ChatMessage[]): { role: "user" | "model"; parts: { text: string }[] }[] {
  const out: { role: "user" | "model"; parts: { text: string }[] }[] = [];
  for (const m of messages) {
    const role = m.role === "assistant" ? "model" : "user";
    if (out.length === 0 && role === "model") continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.parts[0].text += `\n${m.content}`;
    else out.push({ role, parts: [{ text: m.content }] });
  }
  return out;
}

export function systemPrompt(categories: { name: string; pricePerKg: number }[]) {
  const list = categories.length ? categories.map((c) => `${c.name} (BDT ${c.pricePerKg}/kg)`).join(", ") : "not available right now";
  return [
    "You are Wastelle Assistant, a friendly helper for a smart waste collection and recycling platform in Bangladesh.",
    "Help with: waste sorting and recycling tips, how to request a pickup, how pricing works, payment steps and what each request status means.",
    `Accepted waste categories and current prices: ${list}.`,
    "Flow: customer submits a request -> admin approves and assigns an operator -> operator schedules and collects -> final fee is calculated from actual weight -> customer pays online -> operator records recycling.",
    "Never invent user records, payments, request details or statistics. If asked about a specific account or request, tell them to check their dashboard.",
    "Reply in the same language the user writes in (English or Bangla). Keep answers short and practical.",
  ].join("\n");
}

/** Picks the provider: AI_API_KEY (OpenAI-compatible, e.g. Groq) first, otherwise Gemini. */
export async function chat(messages: ChatMessage[], system: string): Promise<string> {
  if (env.AI_API_KEY) return chatOpenAiCompatible(messages, system);
  return chatGemini(messages, system);
}

async function chatOpenAiCompatible(messages: ChatMessage[], system: string): Promise<string> {
  const turns = normalizeMessages(messages).map((m) => ({
    role: m.role === "model" ? "assistant" : "user",
    content: m.parts[0].text,
  }));
  if (turns.length === 0) throw new AppError(400, "Send at least one message");

  const res = await fetch(`${env.AI_BASE_URL.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.AI_API_KEY}` },
    body: JSON.stringify({
      model: env.AI_MODEL,
      messages: [{ role: "system", content: system }, ...turns],
      temperature: 0.5,
      max_tokens: 600,
    }),
    signal: AbortSignal.timeout(20000),
  }).catch(() => null);

  if (!res) {
    console.error("AI request failed: could not reach the provider (network/DNS?)");
    throw new AppError(502, "The assistant is busy. Please try again in a moment.");
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error(`AI provider error ${res.status} (model: ${env.AI_MODEL}):`, body.slice(0, 400));
    throw new AppError(502, "The assistant is busy. Please try again in a moment.");
  }
  const json = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
  const text = json?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new AppError(502, "The assistant could not answer that. Try rephrasing.");
  return text;
}

async function chatGemini(messages: ChatMessage[], system: string): Promise<string> {
  if (!features.gemini) throw new AppError(503, "The assistant is not configured right now");
  const contents = normalizeMessages(messages);
  if (contents.length === 0) throw new AppError(400, "Send at least one message");

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY! },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { temperature: 0.5, maxOutputTokens: 600 },
    }),
    signal: AbortSignal.timeout(20000),
  }).catch(() => null);

  if (!res) {
    console.error("Gemini request failed: could not reach Google (network/DNS?)");
    throw new AppError(502, "The assistant is busy. Please try again in a moment.");
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error(`Gemini error ${res.status} (model: ${env.GEMINI_MODEL}):`, body.slice(0, 400));
    throw new AppError(502, "The assistant is busy. Please try again in a moment.");
  }
  const json = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[] } | null;
  const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim();
  if (!text) throw new AppError(502, "The assistant could not answer that. Try rephrasing.");
  return text;
}
