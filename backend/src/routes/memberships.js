const express = require("express");
const bcrypt = require("bcryptjs");
const { prisma } = require("../lib/prisma");
const { requireRole } = require("../middleware/role");

const router = express.Router();

/**
 * POST /memberships/invite
 * OWNER/ADMIN, tenant scope
 * Body:
 * {
 *   email: "member@x.com",
 *   password: "Member123!",   // opsiyonel: yoksa random üretir
 *   name: "Member Name",      // opsiyonel
 *   role: "MEMBER"            // opsiyonel (default MEMBER)
 * }
 *
 * Not: Basit smoke-test için "davet" gibi davranıyor ama aslında direkt user+membership oluşturuyor.
 */
router.post("/invite", requireRole(["OWNER", "ADMIN"]), async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const { email, password, name, role } = req.body || {};

    if (!email) return res.status(400).json({ ok: false, error: "email zorunlu" });

    const emailLower = String(email).trim().toLowerCase();

    const safeRole = String(role || "MEMBER").trim().toUpperCase();
    const allowedRoles = ["OWNER", "ADMIN", "MEMBER"];
    if (!allowedRoles.includes(safeRole)) {
      return res.status(400).json({ ok: false, error: "INVALID_ROLE" });
    }

    const passPlain =
      password && String(password).trim()
        ? String(password)
        : `Tmp${Math.random().toString(16).slice(2, 10)}!`;

    const passwordHash = await bcrypt.hash(passPlain, 12);

    const out = await prisma.$transaction(async (tx) => {
      let user = await tx.user.findUnique({ where: { email: emailLower } });

      if (!user) {
        user = await tx.user.create({
          data: {
            email: emailLower,
            name: name ? String(name).trim() : null,
            passwordHash,
          },
        });
      }

      const existing = await tx.membership.findFirst({
        where: { tenantId, userId: user.id },
        select: { id: true, role: true },
      });

      if (existing) {
        return {
          user,
          membershipId: existing.id,
          role: existing.role,
          password: null,
          created: false,
        };
      }

      const membership = await tx.membership.create({
        data: {
          tenantId,
          userId: user.id,
          role: safeRole,
        },
      });

      return {
        user,
        membershipId: membership.id,
        role: membership.role,
        password: passPlain,
        created: true,
      };
    });

    return res.status(201).json({
      ok: true,
      data: {
        userId: out.user.id,
        email: out.user.email,
        role: out.role,
        membershipId: out.membershipId,
        tempPassword: out.password, // prod'da dönmeyiz
        created: out.created,
      },
    });
  } catch (e) {
    console.error("POST /memberships/invite error:", e);
    return res.status(500).json({ ok: false, error: "INTERNAL_ERROR" });
  }
});

module.exports = router;
