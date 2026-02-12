const express = require("express");
const { Prisma } = require("@prisma/client");
const { prisma } = require("../lib/prisma");

const router = express.Router();

const allowedMarketplaces = ["TRENDYOL", "HEPSIBURADA", "N11", "AMAZON"];
const allowedCurrencies = ["TRY", "EUR", "USD"];

function normalizeMarketplace(mp) {
  const m = String(mp || "").trim().toUpperCase();
  return allowedMarketplaces.includes(m) ? m : null;
}

function normalizeCurrency(c) {
  const x = String(c || "").trim().toUpperCase();
  return allowedCurrencies.includes(x) ? x : null;
}

function toNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function toDecimal(v) {
  const n = toNumber(v);
  if (n === null) throw new Error("INVALID_DECIMAL");
  return new Prisma.Decimal(String(v));
}

function pickShippingFee(shippingRules, salePriceTRYNumber) {
  // shippingRules: { type:"tiered", tiers:[{min,max,fee}] } bekliyoruz
  if (!shippingRules || typeof shippingRules !== "object") return 0;

  const type = String(shippingRules.type || "").toLowerCase();
  if (type !== "tiered") return 0;

  const tiersRaw = Array.isArray(shippingRules.tiers) ? shippingRules.tiers : [];
  // min'e göre sırala (json'da karışık gelebilir)
  const tiers = [...tiersRaw].sort((a, b) => (toNumber(a?.min) ?? 0) - (toNumber(b?.min) ?? 0));

  for (const t of tiers) {
    const min = toNumber(t.min);
    const max = t.max === null || t.max === undefined ? null : toNumber(t.max);
    const fee = toNumber(t.fee);

    if (min === null || fee === null) continue;
    if (salePriceTRYNumber < min) continue;

    if (max === null || salePriceTRYNumber <= max) return fee;
  }

  return 0;
}

async function calcOne({
  tenantId,
  marketplace,
  productId,
  salePrice,
  saleCurrency,
  fxSaleToTRY,
  quantity,
  fxCostToTRY,
}) {
  const mp = normalizeMarketplace(marketplace);
  if (!mp) return { ok: false, status: 400, error: "INVALID_MARKETPLACE" };

  if (!productId) return { ok: false, status: 400, error: "productId zorunlu" };

  const saleCur = normalizeCurrency(saleCurrency);
  if (!saleCur) return { ok: false, status: 400, error: "INVALID_SALE_CURRENCY" };

  const qtyN = quantity === undefined || quantity === null ? 1 : toNumber(quantity);
  if (!qtyN || qtyN <= 0) return { ok: false, status: 400, error: "INVALID_QUANTITY" };

  const salePriceDec = toDecimal(salePrice);

  // satış TRY değilse fxSaleToTRY zorunlu
  let fxSale = new Prisma.Decimal("1");
  if (saleCur !== "TRY") {
    if (fxSaleToTRY === undefined || fxSaleToTRY === null) {
      return { ok: false, status: 400, error: "fxSaleToTRY zorunlu (saleCurrency TRY değil)" };
    }
    fxSale = toDecimal(fxSaleToTRY);
  }

  // 1) Ürün tenant kontrol
  const product = await prisma.product.findFirst({
    where: { id: String(productId), tenantId },
    select: { id: true, name: true },
  });
  if (!product) return { ok: false, status: 404, error: "PRODUCT_NOT_FOUND" };

  // 2) Son maliyet
  const cost = await prisma.costEntry.findFirst({
    where: { productId: product.id },
    orderBy: { createdAt: "desc" },
    select: { amount: true, currency: true, effectiveAt: true, createdAt: true },
  });
  if (!cost) return { ok: false, status: 404, error: "COST_NOT_FOUND" };

  const costCur = String(cost.currency);

  // maliyet TRY değilse fxCostToTRY zorunlu
  let fxCost = new Prisma.Decimal("1");
  if (costCur !== "TRY") {
    if (fxCostToTRY === undefined || fxCostToTRY === null) {
      return { ok: false, status: 400, error: "fxCostToTRY zorunlu (costCurrency TRY değil)" };
    }
    fxCost = toDecimal(fxCostToTRY);
  }

  // 3) Marketplace settings
  const settings = await prisma.marketplaceSettings.findUnique({
    where: { tenant_marketplace_unique: { tenantId, marketplace: mp } },
    select: {
      currency: true,
      serviceFee: true,
      commissionRate: true,
      shippingRules: true,
    },
  });

  if (!settings) {
    return { ok: false, status: 404, error: "SETTINGS_NOT_FOUND" };
  }

  // --- Hesaplar ---
  const qty = new Prisma.Decimal(String(qtyN));

  // satış TRY (toplam)
  const saleTRY = salePriceDec.mul(fxSale).mul(qty);
  const saleTRYNumber = Number(saleTRY.toString());

  // komisyon
  const commission = saleTRY.mul(settings.commissionRate);

  // hizmet bedeli (adet başına -> qty * serviceFee)
  const serviceFeeTotal = settings.serviceFee.mul(qty);

  // kargo (satış tutarına göre)
  const shippingFeeN = pickShippingFee(settings.shippingRules, saleTRYNumber);
  const shippingFee = new Prisma.Decimal(String(shippingFeeN));

  // maliyet TRY
  const costTRY = cost.amount.mul(fxCost).mul(qty);

  // kâr
  const profitTRY = saleTRY
    .minus(commission)
    .minus(serviceFeeTotal)
    .minus(shippingFee)
    .minus(costTRY);

  return {
    ok: true,
    status: 200,
    data: {
      marketplace: mp,
      product: { id: product.id, name: product.name },
      quantity: qtyN,
      inputs: {
        salePrice,
        saleCurrency: saleCur,
        fxSaleToTRY: fxSale.toString(),
        costCurrency: costCur,
        fxCostToTRY: fxCost.toString(),
      },
      breakdown: {
        saleTRY: saleTRY.toString(),
        commissionTRY: commission.toString(),
        serviceFeeTRY: serviceFeeTotal.toString(),
        shippingTRY: shippingFee.toString(),
        costTRY: costTRY.toString(),
        profitTRY: profitTRY.toString(),
      },
    },
  };
}

/**
 * POST /calc
 * Tenant scope (server.js zaten requireAuth + requireTenant ile bağlıyor)
 *
 * Body örnek:
 * {
 *   marketplace: "TRENDYOL",
 *   productId: "....",
 *   salePrice: "199.99",
 *   saleCurrency: "TRY",
 *   fxSaleToTRY: "1",
 *   quantity: 1
 * }
 *
 * Notlar:
 * - satış TRY değilse fxSaleToTRY zorunlu
 * - maliyet TRY değilse fxCostToTRY bekleriz (istersen ileride tenant fxRates'ten çekeriz)
 */
router.post("/", async (req, res) => {
  try {
    const tenantId = req.tenantId;

    const result = await calcOne({
      tenantId,
      marketplace: req.body?.marketplace,
      productId: req.body?.productId,
      salePrice: req.body?.salePrice,
      saleCurrency: req.body?.saleCurrency,
      fxSaleToTRY: req.body?.fxSaleToTRY,
      quantity: req.body?.quantity,
      fxCostToTRY: req.body?.fxCostToTRY,
    });

    if (!result.ok) {
      return res.status(result.status).json({ ok: false, error: result.error });
    }

    return res.json({ ok: true, data: result.data });
  } catch (e) {
    console.error("POST /calc error:", e);
    return res.status(500).json({
      ok: false,
      error: "INTERNAL_ERROR",
      details: process.env.NODE_ENV === "production" ? undefined : String(e?.message || e),
    });
  }
});

/**
 * POST /calc/cart
 *
 * Body örnek:
 * {
 *   "marketplace": "TRENDYOL",
 *   "items": [
 *     { "productId":"...", "salePrice":"199.99", "saleCurrency":"TRY", "quantity":1 },
 *     { "productId":"...", "salePrice":"9.99", "saleCurrency":"USD", "fxSaleToTRY":"31.2", "quantity":2, "fxCostToTRY":"31.2" }
 *   ]
 * }
 *
 * Notlar:
 * - marketplace body'de tek kez verilir; item bazında override istersen ileride ekleriz
 * - fx alanları TRY değilse zorunlu kalır (şimdilik)
 */
router.post("/cart", async (req, res) => {
  try {
    const tenantId = req.tenantId;

    const marketplace = req.body?.marketplace;
    const mp = normalizeMarketplace(marketplace);
    if (!mp) return res.status(400).json({ ok: false, error: "INVALID_MARKETPLACE" });

    const items = Array.isArray(req.body?.items) ? req.body.items : null;
    if (!items || items.length === 0) {
      return res.status(400).json({ ok: false, error: "items zorunlu (en az 1 satır)" });
    }

    const results = [];
    let totals = {
      saleTRY: new Prisma.Decimal("0"),
      commissionTRY: new Prisma.Decimal("0"),
      serviceFeeTRY: new Prisma.Decimal("0"),
      shippingTRY: new Prisma.Decimal("0"),
      costTRY: new Prisma.Decimal("0"),
      profitTRY: new Prisma.Decimal("0"),
    };

    for (let i = 0; i < items.length; i++) {
      const it = items[i] || {};

      const r = await calcOne({
        tenantId,
        marketplace: mp,
        productId: it.productId,
        salePrice: it.salePrice,
        saleCurrency: it.saleCurrency,
        fxSaleToTRY: it.fxSaleToTRY,
        quantity: it.quantity,
        fxCostToTRY: it.fxCostToTRY,
      });

      if (!r.ok) {
        return res.status(r.status).json({
          ok: false,
          error: r.error,
          itemIndex: i,
        });
      }

      results.push(r.data);

      const b = r.data.breakdown;
      totals.saleTRY = totals.saleTRY.add(new Prisma.Decimal(String(b.saleTRY)));
      totals.commissionTRY = totals.commissionTRY.add(new Prisma.Decimal(String(b.commissionTRY)));
      totals.serviceFeeTRY = totals.serviceFeeTRY.add(new Prisma.Decimal(String(b.serviceFeeTRY)));
      totals.shippingTRY = totals.shippingTRY.add(new Prisma.Decimal(String(b.shippingTRY)));
      totals.costTRY = totals.costTRY.add(new Prisma.Decimal(String(b.costTRY)));
      totals.profitTRY = totals.profitTRY.add(new Prisma.Decimal(String(b.profitTRY)));
    }

    return res.json({
      ok: true,
      data: {
        marketplace: mp,
        items: results,
        totals: {
          saleTRY: totals.saleTRY.toString(),
          commissionTRY: totals.commissionTRY.toString(),
          serviceFeeTRY: totals.serviceFeeTRY.toString(),
          shippingTRY: totals.shippingTRY.toString(),
          costTRY: totals.costTRY.toString(),
          profitTRY: totals.profitTRY.toString(),
        },
      },
    });
  } catch (e) {
    console.error("POST /calc/cart error:", e);
    return res.status(500).json({
      ok: false,
      error: "INTERNAL_ERROR",
      details: process.env.NODE_ENV === "production" ? undefined : String(e?.message || e),
    });
  }
});

module.exports = router;
