import { env, features } from "../config/env.js";
import { AppError } from "../utils/errors.js";

const base = () => (env.SSLCOMMERZ_IS_LIVE ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com");

function creds() {
  if (!features.sslcommerz) throw new AppError(503, "Online payment is not configured on the server");
  return { store_id: env.SSLCOMMERZ_STORE_ID!, store_passwd: env.SSLCOMMERZ_STORE_PASSWORD! };
}

export interface InitInput {
  tranId: string;
  amount: number;
  customer: { name: string; email: string; phone?: string; address?: string };
  productName: string;
}

/** Creates a hosted payment session and returns the gateway page URL. */
export async function initSession(i: InitInput): Promise<string> {
  const form = new URLSearchParams({
    ...creds(),
    total_amount: i.amount.toFixed(2),
    currency: "BDT",
    tran_id: i.tranId,
    success_url: `${env.BACKEND_URL}/api/payments/sslcommerz/success`,
    fail_url: `${env.BACKEND_URL}/api/payments/sslcommerz/fail`,
    cancel_url: `${env.BACKEND_URL}/api/payments/sslcommerz/cancel`,
    ipn_url: `${env.BACKEND_URL}/api/payments/sslcommerz/ipn`,
    shipping_method: "NO",
    product_name: i.productName,
    product_category: "Service",
    product_profile: "non-physical-goods",
    cus_name: i.customer.name,
    cus_email: i.customer.email,
    cus_add1: i.customer.address || "Bangladesh",
    cus_city: "Dhaka",
    cus_country: "Bangladesh",
    cus_phone: i.customer.phone || "01700000000",
  });

  let res: Response | null = null;
  try {
    res = await fetch(`${base()}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
      signal: AbortSignal.timeout(25000),
    });
  } catch (e) {
    console.error("SSLCommerz init: could not reach the gateway:", e instanceof Error ? `${e.message} ${(e as { cause?: { code?: string } }).cause?.code ?? ""}` : e);
    throw new AppError(502, "Could not start the payment. Please try again.");
  }

  const text = await res.text().catch(() => "");
  let json: { status?: string; failedreason?: string; GatewayPageURL?: string } | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (!json || json.status !== "SUCCESS" || !json.GatewayPageURL) {
    console.error(`SSLCommerz init failed (HTTP ${res.status}):`, json?.failedreason ?? text.slice(0, 300));
    throw new AppError(502, "Could not start the payment. Please try again.");
  }
  return json.GatewayPageURL;
}

export interface ValidationResult {
  status?: string;
  tran_id?: string;
  val_id?: string;
  amount?: string;
  currency_type?: string;
  currency?: string;
  bank_tran_id?: string;
  card_type?: string;
  [k: string]: unknown;
}

/** Server-to-server validation: never trust the browser redirect. */
export async function validateWithGateway(valId: string): Promise<ValidationResult | null> {
  const url = new URL(`${base()}/validator/api/validationserverAPI.php`);
  const c = creds();
  url.searchParams.set("val_id", valId);
  url.searchParams.set("store_id", c.store_id);
  url.searchParams.set("store_passwd", c.store_passwd);
  url.searchParams.set("format", "json");
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    return (await res.json()) as ValidationResult;
  } catch {
    return null;
  }
}

/** Pure check: does the gateway answer really match the payment we created? */
export function validationMatches(
  v: ValidationResult | null,
  expected: { tranId: string; amount: number },
): { ok: boolean; reason?: string } {
  if (!v) return { ok: false, reason: "Gateway validation unavailable" };
  if (v.status !== "VALID" && v.status !== "VALIDATED") return { ok: false, reason: `Gateway status ${v.status ?? "unknown"}` };
  if (v.tran_id !== expected.tranId) return { ok: false, reason: "Transaction id mismatch" };
  const cur = v.currency_type ?? v.currency;
  if (cur !== "BDT") return { ok: false, reason: "Currency mismatch" };
  if (Math.abs(Number(v.amount) - expected.amount) > 0.01) return { ok: false, reason: "Amount mismatch" };
  return { ok: true };
}
