require("dotenv").config();
const { prisma } = require("../src/lib/prisma");

async function main() {
  const plans = [
    {
      slug: "trial-7d",
      name: "7-day Free Trial",
      priceCents: 0,
      currency: "TRY",
      interval: "monthly",
      trialDays: 7,
    },
    {
      slug: "starter-month",
      name: "Starter Monthly",
      priceCents: 5000,
      currency: "TRY",
      interval: "monthly",
      trialDays: 0,
    },
  ];

  for (const p of plans) {
    await prisma.subscriptionPlan.upsert({
      where: { slug: p.slug },
      update: p,
      create: p,
    });
    console.log("Upserted plan:", p.slug);
  }

  console.log("Default plans seeded.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
