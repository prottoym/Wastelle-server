import assert from "node:assert/strict";
import { test } from "node:test";

process.env.MONGODB_URI ??= "mongodb://localhost/test";
process.env.FRONTEND_URL ??= "http://localhost:3000";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";

const { estimateFee, finalFee, recyclingSumValid } = await import("../services/fees.js");
const { validationMatches } = await import("../services/sslcommerz.js");
const { normalizeMessages } = await import("../services/gemini.js");
const { detectImageType } = await import("../middleware/upload.js");
const { lastMonths } = await import("../services/stats.js");
const { escapeRegex } = await import("../utils/misc.js");

test("fees use saved unit price and actual weight", () => {
  const items = [{ unitPrice: 25, estimatedWeight: 2, actualWeight: 2.5 }, { unitPrice: 12, estimatedWeight: 1, actualWeight: 1 }];
  assert.equal(estimateFee(items), 62);
  assert.equal(finalFee(items), 74.5);
});

test("recycling weights must add up to the collected weight", () => {
  assert.ok(recyclingSumValid(5, 3, 2));
  assert.ok(recyclingSumValid(0.3, 0.1, 0.2));
  assert.ok(!recyclingSumValid(5, 3, 1));
  assert.ok(!recyclingSumValid(5, 5, 1));
});

test("gateway validation must match transaction, currency and amount", () => {
  const good = { status: "VALID", tran_id: "T1", currency_type: "BDT", amount: "100.00" };
  assert.ok(validationMatches(good, { tranId: "T1", amount: 100 }).ok);
  assert.ok(!validationMatches({ ...good, tran_id: "T2" }, { tranId: "T1", amount: 100 }).ok);
  assert.ok(!validationMatches({ ...good, amount: "99.00" }, { tranId: "T1", amount: 100 }).ok);
  assert.ok(!validationMatches({ ...good, currency_type: "USD" }, { tranId: "T1", amount: 100 }).ok);
  assert.ok(!validationMatches({ ...good, status: "FAILED" }, { tranId: "T1", amount: 100 }).ok);
  assert.ok(!validationMatches(null, { tranId: "T1", amount: 100 }).ok);
});

test("chat messages: leading assistant dropped, same roles merged", () => {
  const out = normalizeMessages([
    { role: "assistant", content: "Hi!" },
    { role: "user", content: "a" },
    { role: "user", content: "b" },
    { role: "assistant", content: "c" },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].role, "user");
  assert.equal(out[0].parts[0].text, "a\nb");
});

test("image type is detected from file bytes", () => {
  assert.equal(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0])), "jpeg");
  assert.equal(detectImageType(Buffer.from("<?php echo 1; ?>   ")), null);
});

test("last 6 months are zero-fill keys in order", () => {
  const m = lastMonths(6, new Date("2026-12-22T00:00:00Z"), "Asia/Dhaka");
  assert.deepEqual(m.map((x) => x.key), ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
});

test("search text is regex-escaped", () => {
  assert.equal(escapeRegex("a.b(c)"), "a\\.b\\(c\\)");
});
