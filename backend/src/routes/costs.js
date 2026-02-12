const express = require("express");
const { Prisma } = require("@prisma/client");
const { prisma } = require("../lib/prisma");
const { requireRole } = require("../middleware/role");
const { requireActiveSubscription } = require("../middleware/subscription");

const router = express.Router();

function toNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toInt(v, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.trunc(n);
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function normalizeOrder(v) {
  const x = String(v || "").toLowerCase();
  return x === "asc" ? "asc" : "desc";
}

function toDecimal(v) {
  const n = toNumber(v);
  if (n === null) throw new Error("INVALID_AMOUNT");
  return new Prisma.Decimal(String(v));
}

function normalizeCurrency(v) {
  const c = String(v || "").trim().toUpperCase();
  if (!c) return null;
  // İstersen burada whitelist yaparsın: TRY/EUR/USD
  return c;
}

async function assertProductBelongsToTenantOr404({ tenantId, productId }) {
  const product = await prisma.product.findFirst({
    where: { id: String(productId), tenantId },
    select: { id: true },
  });
  if (!product) return null;
  return product;
}

// POST /costs (tenant scope via productId -> product.tenantId check)
// -> SADECE OWNER/ADMIN yazabilir
router.post("/", requireRole("OWNER", "ADMIN"), requireActiveSubscription, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const { productId, amount, currency, effectiveAt } = req.body || {};

    if (!productId || amount === undefined || amount === null || !currency) {
      return res.status(400).json({ ok: false, error: "productId, amount, currency zorunlu." });
    }

    // product tenant check
    const product = await assertProductBelongsToTenantOr404({ tenantId, productId });
    if (!product) return res.status(404).json({ ok: false, error: "PRODUCT_NOT_FOUND" });

    const cur = normalizeCurrency(currency);
    if (!cur) return res.status(400).json({ ok: false, error: "INVALID_CURRENCY" });

    const created = await prisma.costEntry.create({
      data: {
        productId: product.id,
        amount: toDecimal(amount),
        currency: cur,
        effectiveAt: effectiveAt ? new Date(effectiveAt) : null,
      },
      select: {
        id: true,
        productId: true,
        amount: true,
        currency: true,
        effectiveAt: true,
        createdAt: true,
      },
    });

    return res.status(201).json({ ok: true, data: created });
  } catch (e) {
    console.error("POST /costs error:", e);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
});

// GET /costs?productId=...&limit=50&offset=0&order=desc (tenant scope)
// -> MEMBER dahil herkes okuyabilir
router.get("/", async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const productId = req.query.productId ? String(req.query.productId) : null;

    if (!productId) {
      return res.status(400).json({ ok: false, error: "productId query zorunlu." });
    }

    const limit = clamp(toInt(req.query.limit, 50), 1, 200);
    const offset = Math.max(0, toInt(req.query.offset, 0));
    const order = normalizeOrder(req.query.order);

    // product tenant check
    const product = await assertProductBelongsToTenantOr404({ tenantId, productId });
    if (!product) return res.status(404).json({ ok: false, error: "PRODUCT_NOT_FOUND" });

    const where = { productId: product.id };

    const total = await prisma.costEntry.count({ where });

    const items = await prisma.costEntry.findMany({
      where,
      orderBy: { createdAt: order },
      skip: offset,
      take: limit,
      select: {
        id: true,
        productId: true,
        amount: true,
        currency: true,
        effectiveAt: true,
        createdAt: true,
      },
    });

    return res.json({
      ok: true,
      data: items,
      meta: {
        productId: product.id,
        limit,
        offset,
        total,
        order,
      },
    });
  } catch (e) {
    console.error("GET /costs error:", e);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
});

module.exports = router;
