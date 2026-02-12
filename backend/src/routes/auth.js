const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { prisma } = require("../lib/prisma");

const router = express.Router();

// POST /auth/register
router.post("/register", async (req, res) => {
  try {
    const { tenantName, email, password, name } = req.body || {};

    if (!tenantName || !email || !password) {
      return res.status(400).json({ ok: false, error: "tenantName, email, password zorunlu." });
    }

    if (!process.env.JWT_SECRET) {
      return res.status(500).json({ ok: false, error: "JWT_SECRET missing in .env" });
    }

    const emailLower = String(email).trim().toLowerCase();
    const passwordHash = await bcrypt.hash(String(password), 12);

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({ where: { email: emailLower } });
      if (existing) return { ok: false, reason: "EMAIL_EXISTS" };

      const tenant = await tx.tenant.create({
        data: { name: String(tenantName).trim() },
      });

      const user = await tx.user.create({
        data: {
          email: emailLower,
          name: name ? String(name).trim() : null,
          passwordHash,
        },
      });

      await tx.membership.create({
        data: {
          tenantId: tenant.id,
          userId: user.id,
          role: "OWNER",
        },
      });

      return { ok: true, tenantId: tenant.id, userId: user.id };
    });

    if (!result.ok) {
      if (result.reason === "EMAIL_EXISTS") {
        return res.status(409).json({ ok: false, error: "Bu email zaten kayıtlı." });
      }
      return res.status(400).json({ ok: false, error: "Kayıt oluşturulamadı." });
    }

    const memberships = [{ tenantId: result.tenantId, role: "OWNER" }];
    const token = jwt.sign({ sub: result.userId, memberships }, process.env.JWT_SECRET, {
      expiresIn: "2h",
    });

    return res.status(201).json({
      ok: true,
      data: {
        tenantId: result.tenantId,
        userId: result.userId,
        role: "OWNER",
        memberships,
      },
      token,
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, error: "Sunucu hatası." });
  }
});

// POST /auth/login -> JWT + context döndürür (UI için kritik)
router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ ok: false, error: "email ve password zorunlu." });
    }

    if (!process.env.JWT_SECRET) {
      return res.status(500).json({ ok: false, error: "JWT_SECRET missing in .env" });
    }

    const emailLower = String(email).trim().toLowerCase();
    const user = await prisma.user.findUnique({ where: { email: emailLower } });

    if (!user) return res.status(401).json({ ok: false, error: "Email veya şifre hatalı." });

    const ok = await bcrypt.compare(String(password), user.passwordHash);
    if (!ok) return res.status(401).json({ ok: false, error: "Email veya şifre hatalı." });

    const memberships = await prisma.membership.findMany({
      where: { userId: user.id },
      select: { tenantId: true, role: true },
      orderBy: { createdAt: "asc" },
    });

    if (!memberships || memberships.length === 0) {
      return res.status(403).json({ ok: false, error: "MEMBERSHIP_NOT_FOUND" });
    }

    // UI için “default” tenant/role: ilk membership
    const tenantId = memberships[0].tenantId;
    const role = memberships[0].role;

    const token = jwt.sign({ sub: user.id, memberships }, process.env.JWT_SECRET, {
      expiresIn: "2h",
    });

    return res.json({
      ok: true,
      token,
      data: {
        userId: user.id,
        tenantId,
        role,
        memberships,
      },
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ ok: false, error: "Sunucu hatası." });
  }
});

module.exports = router;
