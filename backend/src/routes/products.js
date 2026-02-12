const express = require("express");
const { prisma } = require("../lib/prisma");
const { requireRole } = require("../middleware/role");
const { requireActiveSubscription } = require("../middleware/subscription");

const router = express.Router();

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

function normalizeSort(v) {
  const x = String(v || "");
  // UI için güvenli whitelist
  if (x === "name") return "name";
  if (x === "sku") return "sku";
  if (x === "createdAt") return "createdAt";
  if (x === "updatedAt") return "updatedAt";
  return "createdAt";
}

// GET /products (tenant scope) -> MEMBER dahil herkes okuyabilir
// Query:
// - q=... (name/sku contains, case-insensitive)
// - limit=.. (default 50, max 200)
// - offset=.. (default 0)
// - sort=createdAt|updatedAt|name|sku
// - order=asc|desc
// - includeLatestCost=1 (listeye latestCost ekler)
router.get("/", async (req, res) => {
  try {
    const tenantId = req.tenantId;

    const q = String(req.query.q || "").trim();
    const includeLatestCost = String(req.query.includeLatestCost || "") === "1";

    const limit = clamp(toInt(req.query.limit, 50), 1, 200);
    const offset = Math.max(0, toInt(req.query.offset, 0));

    const sort = normalizeSort(req.query.sort);
    const order = normalizeOrder(req.query.order);

    const where = { tenantId };

    if (q) {
      where.OR = [
        { name: { contains: q, mode: "insensitive" } },
        { sku: { contains: q, mode: "insensitive" } },
      ];
    }

    // Toplam sayım (UI pagination için)
    const total = await prisma.product.count({ where });

    // Ürün liste
    const items = await prisma.product.findMany({
      where,
      orderBy: { [sort]: order },
      skip: offset,
      take: limit,
      select: {
        id: true,
        name: true,
        sku: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    // Opsiyonel: latest cost join (N+1 yapmamak için 2 sorgu)
    let latestCostByProductId = {};
    if (includeLatestCost && items.length > 0) {
      const ids = items.map((x) => x.id);

      // Her productId için en güncel costEntry'yi almak için:
      // 1) ilgili ürünlerin tüm costlarını createdAt desc çek
      // 2) ilk görüleni map'le
      const costs = await prisma.costEntry.findMany({
        where: { productId: { in: ids } },
        orderBy: { createdAt: "desc" },
        select: {
          productId: true,
          amount: true,
          currency: true,
          createdAt: true,
          effectiveAt: true,
        },
      });

      for (const c of costs) {
        if (!latestCostByProductId[c.productId]) {
          latestCostByProductId[c.productId] = {
            amount: c.amount,
            currency: c.currency,
            createdAt: c.createdAt,
            effectiveAt: c.effectiveAt,
          };
        }
      }
    }

    const data = items.map((p) => {
      if (!includeLatestCost) return p;
      return {
        ...p,
        latestCost: latestCostByProductId[p.id] || null,
      };
    });

    return res.json({
      ok: true,
      data,
      meta: {
        q: q || null,
        limit,
        offset,
        total,
        sort,
        order,
        includeLatestCost,
      },
    });
  } catch (e) {
    console.error("GET /products error:", e);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
});

// POST /products (tenant scope) -> SADECE OWNER/ADMIN yazabilir
router.post("/", requireRole("OWNER", "ADMIN"), requireActiveSubscription, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const { name, sku } = req.body || {};

    if (!name) {
      return res.status(400).json({ ok: false, error: "name zorunlu." });
    }

    const created = await prisma.product.create({
      data: {
        tenantId,
        name: String(name).trim(),
        sku: sku ? String(sku).trim() : null,
      },
      select: {
        id: true,
        name: true,
        sku: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return res.status(201).json({ ok: true, data: created });
  } catch (e) {
    console.error("POST /products error:", e);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
});

module.exports = router;
