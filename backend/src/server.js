require("dotenv").config();

const path = require("path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const { prisma } = require("./lib/prisma");

const authRoutes = require("./routes/auth");
const productsRoutes = require("./routes/products");
const costsRoutes = require("./routes/costs");
const marketplaceSettingsRoutes = require("./routes/marketplace-settings");
const calcRoutes = require("./routes/calc");
const membershipsRoutes = require("./routes/memberships");
const fxRoutes = require("./routes/fx");
const bootstrapRoutes = require("./routes/bootstrap");
const subscriptionsRoutes = require("./routes/subscriptions");
const webhooksRoutes = require("./routes/webhooks");

const { requireAuth } = require("./middleware/auth");
const { requireTenant } = require("./middleware/tenant");
const { requireActiveSubscription } = require("./middleware/subscription");

const app = express();

// ✅ Middlewares
// Lokal UI inline <script> kullandığı için Helmet CSP'yi kapatıyoruz.
// Prod'da nonce/hash ile tekrar açarız.
app.use(
  helmet({
    contentSecurityPolicy: false,
  })
);

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(morgan("dev"));

// ✅ Static UI
const publicDir = path.join(__dirname, "..", "public");
app.use(express.static(publicDir));

// ✅ Routes
app.use("/auth", authRoutes);

// Tenant-scoped routes
app.use("/products", requireAuth, requireTenant, productsRoutes);
app.use("/costs", requireAuth, requireTenant, costsRoutes);
app.use("/marketplace-settings", requireAuth, requireTenant, marketplaceSettingsRoutes);
app.use("/calc", requireAuth, requireTenant, calcRoutes);
app.use("/memberships", requireAuth, requireTenant, membershipsRoutes);
app.use("/fx", requireAuth, requireTenant, fxRoutes);

// ✅ Bootstrap (UI init)
app.use("/bootstrap", requireAuth, requireTenant, bootstrapRoutes);

// Subscriptions (tenant-scoped)
app.use("/subscriptions", requireAuth, requireTenant, subscriptionsRoutes);

// Webhooks (no auth - provider callbacks)
// Use raw body parser for webhooks so we can verify provider signatures.
app.use(
  "/webhooks",
  express.raw({ type: "application/json" }),
  (req, res, next) => {
    // express.raw places Buffer in req.body; keep raw buffer and parse into JSON
    req.rawBody = req.body;
    try {
      req.body = JSON.parse(req.rawBody.toString());
    } catch (e) {
      // leave body as-is if parsing fails
    }
    next();
  },
  webhooksRoutes
);

// ✅ Health
app.get("/health", (req, res) => {
  res.json({ ok: true, service: "sepet-saas-backend", time: new Date().toISOString() });
});

app.get("/db-ping", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, db: "connected" });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  }
});

app.get("/me", requireAuth, (req, res) => {
  res.json({ ok: true, auth: req.auth });
});

app.get("/whoami", requireAuth, requireTenant, (req, res) => {
  res.json({ ok: true, userId: req.auth.sub, tenantId: req.tenantId, role: req.role });
});

app.get("/", (req, res) => {
  res.sendFile(path.join(publicDir, "index.html"), (err) => {
    if (err) res.type("text").send("UI henüz yok. public/index.html oluştur.");
  });
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`✅ Backend running on http://localhost:${PORT}`));
