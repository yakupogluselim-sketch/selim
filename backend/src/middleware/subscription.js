// Middleware to ensure tenant has an active subscription. By default it only blocks when
// `ENFORCE_SUBSCRIPTIONS=true` is set in env (so local dev remains frictionless).
const fs = require("fs");
const path = require("path");
const { prisma } = require("../lib/prisma");

// Enforcement can be enabled by setting ENFORCE_SUBSCRIPTIONS=true OR by
// creating an empty file at backend/.enforce_subscriptions. This lets us toggle
// behavior at runtime without restarting the Node process.
function isEnforced() {
  if (process.env.ENFORCE_SUBSCRIPTIONS === "true") return true;
  try {
    const flag1 = path.join(__dirname, "..", ".enforce_subscriptions");
    const flag2 = path.resolve(__dirname, "..", "..", ".enforce_subscriptions");
    return fs.existsSync(flag1) || fs.existsSync(flag2);
  } catch (e) {
    return false;
  }
}

module.exports.requireActiveSubscription = async (req, res, next) => {
  try {
    const enforce = isEnforced();
    if (!enforce) return next();

    const tenantId = req.tenantId;
    if (!tenantId) return res.status(400).json({ ok: false, error: "MISSING_TENANT" });

    const sub = await prisma.subscription.findFirst({ where: { tenantId, status: "active" } });
    if (!sub) return res.status(402).json({ ok: false, error: "PAYMENT_REQUIRED", message: "Active subscription required" });

    return next();
  } catch (e) {
    console.error("requireActiveSubscription error:", e);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
};
