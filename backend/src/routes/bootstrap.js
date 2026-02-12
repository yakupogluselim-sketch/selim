const express = require("express");
const { prisma } = require("../lib/prisma");

const router = express.Router();

const allowedMarketplaces = ["TRENDYOL", "HEPSIBURADA", "N11", "AMAZON"];

function normalizeMarketplace(mp) {
  const m = String(mp || "").trim().toUpperCase();
  return allowedMarketplaces.includes(m) ? m : null;
}

function toInt(v, def) {
  const n = Number.parseInt(String(v), 10);
  return Number.isFinite(n) ? n : def;
}

function truthy(v) {
  if (v === true) return true;
  const s = String(v || "").trim().toLowerCase();
  return s === "1" || s === "true" || s === "yes" || s === "y";
}

/**
 * GET /bootstrap
 * Tenant scope (server.js: requireAuth + requireTenant ile sarılı)
 *
 * Query:
 * - marketplace=TRENDYOL (zorunlu)
 * - limit=50 (opsiyonel)
 * - offset=0 (opsiyonel)
 * - includeLatestCost=1 (opsiyonel) -> ürünlerin son maliyetini ekler
 */
router.get("/", async (req, res) => {
  try {
    const tenantId = req.tenantId;

    const mp = normalizeMarketplace(req.query.marketplace);
    if (!mp) return res.status(400).json({ ok: false, error: "INVALID_MARKETPLACE" });

    const limit = Math.min(Math.max(toInt(req.query.limit, 50), 1), 200);
    const offset = Math.max(toInt(req.query.offset, 0), 0);
    const includeLatestCost = truthy(req.query.includeLatestCost);

    // 1) Marketplace settings
    const settings = await prisma.marketplaceSettings.findUnique({
      where: { tenant_marketplace_unique: { tenantId, marketplace: mp } },
      select: {
        marketplace: true,
        currency: true,
        serviceFee: true,
        commissionRate: true,
        shippingRules: true,
        updatedAt: true,
      },
    });

    // settings yoksa da UI açılabilsin diye null dönelim (istersen 404 yaparız)
    // Ama demo akışında genelde settings var.
    // 2) Products (paged)
    const [total, items] = await Promise.all([
      prisma.product.count({ where: { tenantId } }),
      prisma.product.findMany({
        where: { tenantId },
        orderBy: { createdAt: "desc" },
        skip: offset,
        take: limit,
        select: {
          id: true,
          name: true,
          sku: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    ]);

    let latestCostsByProductId = {};

    if (includeLatestCost && items.length > 0) {
      const productIds = items.map((p) => p.id);

      // Son maliyetleri tek query ile çek: createdAt desc, sonra productId başına ilkini al
      const costs = await prisma.costEntry.findMany({
        where: { productId: { in: productIds } },
        orderBy: [{ createdAt: "desc" }],
        select: {
          id: true,
          productId: true,
          amount: true,
          currency: true,
          effectiveAt: true,
          createdAt: true,
        },
      });

      for (const c of costs) {
        if (!latestCostsByProductId[c.productId]) {
          latestCostsByProductId[c.productId] = c;
        }
      }
    }

    return res.json({
      ok: true,
      data: {
        marketplace: mp,
        marketplaceSettings: settings || null,
        products: {
          limit,
          offset,
          total,
          items,
        },
        latestCostsByProductId: includeLatestCost ? latestCostsByProductId : undefined,
      },
    });
  } catch (e) {
    console.error("GET /bootstrap error:", e);
    return res.status(500).json({
      ok: false,
      error: "INTERNAL_ERROR",
      details: process.env.NODE_ENV === "production" ? undefined : String(e?.message || e),
    });
  }
});

module.exports = router;
