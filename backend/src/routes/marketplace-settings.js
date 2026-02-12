const express = require("express");
const { Prisma } = require("@prisma/client");
const { prisma } = require("../lib/prisma");
const { requireRole } = require("../middleware/role");

const router = express.Router();

const allowedMarketplaces = ["TRENDYOL", "HEPSIBURADA", "N11", "AMAZON"];

function normalizeMarketplace(mp) {
  const m = String(mp || "").trim().toUpperCase();
  return allowedMarketplaces.includes(m) ? m : null;
}

function toNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toDecimal(v) {
  // Prisma Decimal alanları için en sağlam yöntem:
  // string/number gelir -> Decimal’a çevir
  const n = toNumber(v);
  if (n === null) throw new Error("INVALID_DECIMAL");
  return new Prisma.Decimal(String(v));
}

function validateShippingRules(shippingRules) {
  // hiç gelmediyse -> dokunma (boş obje)
  if (shippingRules === null || shippingRules === undefined) return { ok: true, value: {} };

  if (typeof shippingRules !== "object" || Array.isArray(shippingRules)) {
    return { ok: false, error: "INVALID_SHIPPING_RULES" };
  }

  // ✅ Boş obje geldiyse (UI alanı göndermediyse) sorun çıkarma
  if (Object.keys(shippingRules).length === 0) {
    return { ok: true, value: {} };
  }

  const type = String(shippingRules.type || "").trim().toLowerCase();
  if (type !== "tiered") return { ok: false, error: "INVALID_SHIPPING_RULES_TYPE" };

  const tiers = Array.isArray(shippingRules.tiers) ? shippingRules.tiers : null;
  if (!tiers || tiers.length === 0) return { ok: false, error: "INVALID_SHIPPING_TIERS" };

  const clean = [];
  for (const t of tiers) {
    if (!t || typeof t !== "object") return { ok: false, error: "INVALID_SHIPPING_TIERS" };

    const min = toNumber(t.min);
    const fee = toNumber(t.fee);
    const max = t.max === null || t.max === undefined || t.max === "" ? null : toNumber(t.max);

    if (min === null) return { ok: false, error: "INVALID_TIER_MIN" };
    if (fee === null) return { ok: false, error: "INVALID_TIER_FEE" };
    if (max !== null && max < min) return { ok: false, error: "INVALID_TIER_RANGE" };

    clean.push({ min, max, fee });
  }

  // overlap kontrol (güzel temizlik)
  clean.sort((a, b) => a.min - b.min);
  for (let i = 1; i < clean.length; i++) {
    const prev = clean[i - 1];
    const cur = clean[i];
    if (prev.max !== null && cur.min <= prev.max) return { ok: false, error: "OVERLAPPING_TIERS" };
  }

  return { ok: true, value: { type: "tiered", tiers: clean } };
}

// GET /marketplace-settings (tenant scope)
router.get("/", async (req, res) => {
  try {
    const tenantId = req.tenantId;

    const rows = await prisma.marketplaceSettings.findMany({
      where: { tenantId },
      orderBy: { marketplace: "asc" },
      select: {
        id: true,
        tenantId: true,
        marketplace: true,
        currency: true,
        serviceFee: true,
        commissionRate: true,
        shippingRules: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return res.json({ ok: true, data: rows });
  } catch (e) {
    console.error("GET /marketplace-settings error:", e);
    return res.status(500).json({
      ok: false,
      error: "INTERNAL_ERROR",
      details: process.env.NODE_ENV === "production" ? undefined : String(e?.message || e),
    });
  }
});

// GET /marketplace-settings/:marketplace (tenant scope)
router.get("/:marketplace", async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const marketplace = normalizeMarketplace(req.params.marketplace);
    if (!marketplace) return res.status(400).json({ ok: false, error: "INVALID_MARKETPLACE" });

    const row = await prisma.marketplaceSettings.findUnique({
      // ✅ schema'daki unique adı
      where: { tenant_marketplace_unique: { tenantId, marketplace } },
      select: {
        id: true,
        tenantId: true,
        marketplace: true,
        currency: true,
        serviceFee: true,
        commissionRate: true,
        shippingRules: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!row) return res.status(404).json({ ok: false, error: "SETTINGS_NOT_FOUND" });

    return res.json({ ok: true, data: row });
  } catch (e) {
    console.error("GET /marketplace-settings/:marketplace error:", e);
    return res.status(500).json({
      ok: false,
      error: "INTERNAL_ERROR",
      details: process.env.NODE_ENV === "production" ? undefined : String(e?.message || e),
    });
  }
});

// PUT /marketplace-settings/:marketplace (OWNER/ADMIN)
router.put("/:marketplace", requireRole("OWNER", "ADMIN"), async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const marketplace = normalizeMarketplace(req.params.marketplace);
    if (!marketplace) return res.status(400).json({ ok: false, error: "INVALID_MARKETPLACE" });

    const body = req.body || {};

    const currency = String(body.currency || "TRY").trim().toUpperCase();
    const allowedCurrencies = ["TRY", "EUR", "USD"];
    if (!allowedCurrencies.includes(currency)) {
      return res.status(400).json({ ok: false, error: "INVALID_CURRENCY" });
    }

    // ✅ shippingRules hiç gelmediyse boş obje kabul et (dokunma)
    const shipCheck = validateShippingRules(body.shippingRules ?? {});
    if (!shipCheck.ok) return res.status(400).json({ ok: false, error: shipCheck.error });

    const serviceFee = toDecimal(body.serviceFee ?? 0);
    const commissionRate = toDecimal(body.commissionRate ?? 0);

    const up = await prisma.marketplaceSettings.upsert({
      // ✅ schema'daki unique adı
      where: { tenant_marketplace_unique: { tenantId, marketplace } },
      create: {
        tenantId,
        marketplace,
        currency,
        serviceFee,
        commissionRate,
        shippingRules: shipCheck.value,
      },
      update: {
        currency,
        serviceFee,
        commissionRate,
        shippingRules: shipCheck.value,
      },
      select: {
        id: true,
        tenantId: true,
        marketplace: true,
        currency: true,
        serviceFee: true,
        commissionRate: true,
        shippingRules: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return res.json({ ok: true, data: up });
  } catch (e) {
    console.error("PUT /marketplace-settings/:marketplace error:", e);
    return res.status(500).json({
      ok: false,
      error: "INTERNAL_ERROR",
      details: process.env.NODE_ENV === "production" ? undefined : String(e?.message || e),
    });
  }
});

module.exports = router;
