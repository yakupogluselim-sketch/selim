function requireRole(...rolesOrArray) {
  // Hem requireRole(["OWNER","ADMIN"]) hem requireRole("OWNER","ADMIN") destekle
  let allowedRoles = rolesOrArray;

  if (rolesOrArray.length === 1 && Array.isArray(rolesOrArray[0])) {
    allowedRoles = rolesOrArray[0];
  }

  return (req, res, next) => {
    const role = req.role; // requireTenant set ediyor
    if (!role) return res.status(403).json({ ok: false, error: "ROLE_MISSING" });

    if (allowedRoles.includes(role)) return next();
    return res.status(403).json({ ok: false, error: "FORBIDDEN_ROLE" });
  };
}

module.exports = { requireRole };
