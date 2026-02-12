const express = require("express");
const { Prisma } = require("@prisma/client");
const { prisma } = require("../lib/prisma");
const { requireRole } = require("../middleware/role");

const router = express.Router();

function toDecimal(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new Error("INVALID_RATE");
  return new Prisma.Decimal(String(v));
}

/**
 * GET /fx
 * Tenant scope: req.tenantId (requireTenant set ediyor)
 * Son bilinen EUR/USD kurlarını döner.
 */
router.get("/", async (req, res) => {
  try {
    const tenantId = req.tenantId;

    const latest = await prisma.exchangeRate.findMany({
      where: {
        tenantId,
        base: "TRY",
        quote: { in: ["EUR", "USD"] },
      },
      orderBy: { asOf: "desc" },
      take: 20,
      select: { quote: true, rate: true, asOf: true },
    });

    // en günceli quote bazında seç
    const rates = {};
    const seen = new Set();
    for (const r of latest) {
      if (!seen.has(r.quote)) {
        rates[r.quote] = r.rate;
        seen.add(r.quote);
      }
    }

    return res.json({
      ok: true,
      data: {
        base: "TRY",
        rates, // { EUR: "35.50", USD: "32.40" } gibi
      },
    });
  } catch (e) {
    console.error("GET /fx error:", e);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
});

/**
 * PUT /fx
 * Only OWNER/ADMIN (tenant içinde)
 * Body: { EUR: 35.5, USD: 32.4 } gibi
 *
 * Not: AsOf'yu "şimdi" yazarız.
 */
router.put("/", requireRole(["OWNER", "ADMIN"]), async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const { EUR, USD, asOf } = req.body || {};

    const now = asOf ? new Date(asOf) : new Date();
    const writes = [];

    if (EUR !== undefined && EUR !== null) {
      writes.push(
        prisma.exchangeRate.create({
          data: {
            tenantId,
            base: "TRY",
            quote: "EUR",
            rate: toDecimal(EUR),
            asOf: now,
          },
          select: { quote: true, rate: true, asOf: true },
        })
      );
    }

    if (USD !== undefined && USD !== null) {
      writes.push(
        prisma.exchangeRate.create({
          data: {
            tenantId,
            base: "TRY",
            quote: "USD",
            rate: toDecimal(USD),
            asOf: now,
          },
          select: { quote: true, rate: true, asOf: true },
        })
      );
    }

    if (writes.length === 0) {
      return res.status(400).json({ ok: false, error: "EUR or USD required" });
    }

    const created = await prisma.$transaction(writes);

    const rates = {};
    for (const r of created) rates[r.quote] = r.rate;

    return res.json({
      ok: true,
      data: {
        base: "TRY",
        rates,
        asOf: now.toISOString(),
      },
    });
  } catch (e) {
    console.error("PUT /fx error:", e);
    if (String(e?.message || "").includes("INVALID_RATE")) {
      return res.status(400).json({ ok: false, error: "INVALID_RATE" });
    }
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
});

module.exports = router;
