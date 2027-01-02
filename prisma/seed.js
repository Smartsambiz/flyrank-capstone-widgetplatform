import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "../generated/prisma/client.ts";

const adapter = new PrismaBetterSqlite3({
  url: process.env.DATABASE_URL || "file:./dev.db",
});
const db = new PrismaClient({ adapter });

try {
  const tenant = await db.tenant.upsert({
    where: { id: "demo-tenant" },
    update: { name: "Demo Tenant" },
    create: { id: "demo-tenant", name: "Demo Tenant" },
  });

  await db.user.upsert({
    where: { email: "demo-owner@example.com" },
    update: {},
    create: {
      tenantId: tenant.id,
      email: "demo-owner@example.com",
      passwordHash: await bcrypt.hash("password123", 12),
    },
  });

  const widget = await db.widget.upsert({
    where: { id: "demo-widget" },
    update: {
      tenantId: tenant.id,
      type: "signup",
      title: "Demo Newsletter",
      description: "Join the demo newsletter",
      fields: [
        { name: "email", label: "Email address", type: "email", required: true },
      ],
      buttonText: "Subscribe",
      displayOptions: { position: "inline" },
      isActive: true,
    },
    create: {
      id: "demo-widget",
      tenantId: tenant.id,
      type: "signup",
      title: "Demo Newsletter",
      description: "Join the demo newsletter",
      fields: [
        { name: "email", label: "Email address", type: "email", required: true },
      ],
      buttonText: "Subscribe",
      displayOptions: { position: "inline" },
      isActive: true,
    },
  });

  await db.submission.upsert({
    where: {
      widgetId_idempotencyKey: {
        widgetId: widget.id,
        idempotencyKey: "demo-submission",
      },
    },
    update: {},
    create: {
      tenantId: tenant.id,
      widgetId: widget.id,
      values: { email: "demo-visitor@example.com" },
      visitorIp: "1.1.1.1",
      geo: {
        provider: "demo",
        country: "Australia",
        region: "Queensland",
        city: "Brisbane",
      },
      status: "stored",
      idempotencyKey: "demo-submission",
    },
  });

  console.log("Seeded demo tenant, owner, widget, and submission.");
  console.log("Login: demo-owner@example.com");
  console.log("Password: password123");
  console.log(`Widget ID: ${widget.id}`);
} finally {
  await db.$disconnect();
}
