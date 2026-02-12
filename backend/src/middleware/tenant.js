function requireTenant(req, res, next) {
  const tenantId = req.headers["x-tenant-id"];
  if (!tenantId) return res.status(400).json({ error: "Missing X-Tenant-Id header" });

  const memberships = req.auth?.memberships || [];
  const m = memberships.find((x) => x.tenantId === tenantId);

  if (!m) return res.status(403).json({ error: "No access to this tenant" });

  req.tenantId = tenantId;
  req.role = m.role;
  return next();
}

module.exports = { requireTenant };
