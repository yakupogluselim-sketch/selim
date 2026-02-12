const express = require("express");
const crypto = require("crypto");
const { prisma } = require("../lib/prisma");

const router = express.Router();

function verifySignature(rawBuffer, headerSignature) {
  const secret = process.env.IYZICO_WEBHOOK_SECRET;
  if (!secret) return true; // no secret configured -> allow (dev)
  if (!headerSignature) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBuffer || Buffer.from(JSON.stringify({}))).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(headerSignature));
  } catch (e) {
    return false;
  }
}

// POST /webhooks/iyzico
// Verifies signature if IYZICO_WEBHOOK_SECRET is set.
router.post("/iyzico", async (req, res) => {
  try {
    const sigHeader = req.headers["x-iyzico-signature"] || req.headers["x-signature"];
    if (!verifySignature(req.rawBody, sigHeader)) {
      return res.status(401).json({ ok: false, error: "INVALID_SIGNATURE" });
    }

    const event = req.body || {};
    const { eventType, data } = event;

    console.log("/webhooks/iyzico event:", eventType);

    if (eventType === "payment_succeeded") {
      const { subscriptionId, paymentId, amountCents, currency } = data || {};
      if (!subscriptionId || !paymentId) return res.status(400).json({ ok: false, error: "MISSING_FIELDS" });

      const invoice = await prisma.invoice.create({
        data: {
          subscriptionId,
          amountCents: amountCents || 0,
          currency: currency || "TRY",
          paid: true,
          paidAt: new Date(),
          externalId: paymentId,
        },
      });

      const payment = await prisma.payment.create({
        data: {
          invoiceId: invoice.id,
          amountCents: amountCents || 0,
          currency: currency || "TRY",
          provider: "iyzico",
          providerStatus: "succeeded",
          providerData: { providerPaymentId: paymentId },
        },
      });

      await prisma.subscription.update({ where: { id: subscriptionId }, data: { status: "active", startedAt: new Date() } });

      return res.json({ ok: true, data: { paymentId: payment.id, invoiceId: invoice.id } });
    }

    if (eventType === "payment_failed") {
      const { subscriptionId, paymentId } = data || {};
      if (!paymentId) return res.status(400).json({ ok: false, error: "MISSING_FIELDS" });
      await prisma.payment.create({ data: { invoiceId: null, amountCents: 0, currency: "TRY", provider: "iyzico", providerStatus: "failed", providerData: { providerPaymentId: paymentId } } });
      if (subscriptionId) await prisma.subscription.update({ where: { id: subscriptionId }, data: { status: "past_due" } });
      return res.json({ ok: true });
    }

    return res.json({ ok: true, message: "ignored" });
  } catch (e) {
    console.error("webhook error:", e);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
});

module.exports = router;
