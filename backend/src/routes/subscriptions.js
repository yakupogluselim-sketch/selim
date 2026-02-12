const express = require("express");
const { prisma } = require("../lib/prisma");
const { createCheckoutUrl } = require("../lib/payment");

const router = express.Router();

// GET /subscriptions/plans
router.get("/plans", async (req, res) => {
  try {
    const plans = await prisma.subscriptionPlan.findMany({ orderBy: { priceCents: "asc" } });
    return res.json({ ok: true, data: plans });
  } catch (e) {
    console.error("GET /subscriptions/plans error:", e);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
});

// GET /subscriptions -> current tenant subscription (tenant-scoped)
router.get("/", async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const sub = await prisma.subscription.findFirst({ where: { tenantId }, include: { plan: true, invoices: true } });
    if (!sub) return res.json({ ok: true, data: null });
    return res.json({ ok: true, data: sub });
  } catch (e) {
    console.error("GET /subscriptions error:", e);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
});

// POST /subscriptions/checkout -> create pending subscription and return checkout info (stub)
router.post("/checkout", async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const { planId } = req.body || {};
    if (!planId) return res.status(400).json({ ok: false, error: "planId required" });

    const plan = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
    if (!plan) return res.status(404).json({ ok: false, error: "PLAN_NOT_FOUND" });

    const sub = await prisma.subscription.create({
      data: {
        tenantId,
        planId: plan.id,
        status: "pending",
      },
    });

    // Try to create a real checkout url via payment lib (will return null when no creds)
    const checkoutUrl = await createCheckoutUrl(tenantId, plan);

    return res.status(201).json({ ok: true, data: { subscriptionId: sub.id, checkoutUrl } });
  } catch (e) {
    console.error("POST /subscriptions/checkout error:", e);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
});

// POST /subscriptions/cancel -> cancel at period end
router.post("/cancel", async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const sub = await prisma.subscription.findFirst({ where: { tenantId } });
    if (!sub) return res.status(404).json({ ok: false, error: "SUBSCRIPTION_NOT_FOUND" });

    const updated = await prisma.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: true } });
    return res.json({ ok: true, data: updated });
  } catch (e) {
    console.error("POST /subscriptions/cancel error:", e);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
});

module.exports = router;
