const crypto = require("crypto");

async function createCheckoutUrl(tenantId, plan) {
  // If Iyzico credentials are configured, attempt to create a hosted checkout in sandbox/prod.
  const key = process.env.IYZICO_API_KEY;
  const secret = process.env.IYZICO_API_SECRET;
  const base = process.env.IYZICO_BASE_URL || "https://api.iyzico.com";
  if (!key || !secret) return null;

  try {
    const payload = {
      tenantId,
      planSlug: plan.slug || plan,
      amountCents: plan.priceCents || 0,
      currency: plan.currency || "TRY",
      // callback url for provider to redirect after payment - configurable in env
      callbackUrl: process.env.PAYMENT_CALLBACK_URL || `${process.env.BASE_URL || "http://localhost:3001"}/subscriptions/complete`,
    };

    const res = await fetch(`${base}/checkout`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-IYZICO-API-KEY": key,
        "X-IYZICO-API-SECRET": secret,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      console.warn("Iyzico create checkout failed", res.status);
      return null;
    }

    const j = await res.json();
    // expect { checkoutUrl }
    return j.checkoutUrl || null;
  } catch (e) {
    console.error("createCheckoutUrl error:", e);
    return null;
  }
}

function verifyIyzicoSignature(rawBuffer, signature) {
  const secret = process.env.IYZICO_WEBHOOK_SECRET;
  if (!secret) return true; // development fallback
  if (!signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBuffer || Buffer.from(JSON.stringify({}))).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  } catch (e) {
    return false;
  }
}

module.exports = { createCheckoutUrl, verifyIyzicoSignature };
