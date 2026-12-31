import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db.js";

let db;

beforeAll(async () => {
  process.env.NODE_ENV = "test";
  db = createDatabase(":memory:");

  await db.$executeRawUnsafe(`
    CREATE TABLE "Tenant" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "name" TEXT NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )
  `);
  await db.$executeRawUnsafe(`
    CREATE TABLE "User" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "tenantId" TEXT NOT NULL,
      "email" TEXT NOT NULL,
      "passwordHash" TEXT NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "User_tenantId_fkey" FOREIGN KEY ("tenantId")
        REFERENCES "Tenant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    )
  `);
  await db.$executeRawUnsafe(
    'CREATE UNIQUE INDEX "User_email_key" ON "User"("email")',
  );
  await db.$executeRawUnsafe(
    'CREATE INDEX "User_tenantId_idx" ON "User"("tenantId")',
  );
});

afterAll(async () => {
  await db?.$disconnect();
});

describe("health endpoint", () => {
  it("reports that the service is available", async () => {
    const response = await request(createApp({ db })).get("/api/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: "ok",
      service: "embeddable-widget-platform",
    });
  });

  describe("authentication and tenant isolation", () => {
    it("registers an owner and returns a tenant-bound access token", async () => {
      const response = await request(createApp({ db }))
        .post("/api/auth/register")
        .send({
          tenantName: "Tenant One",
          email: "owner@example.com",
          password: "password123",
        });

      expect(response.status).toBe(201);
      expect(response.body.accessToken).toBeTypeOf("string");
      expect(response.body.tenant.id).toBeTypeOf("string");

      const meResponse = await request(createApp({ db }))
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${response.body.accessToken}`);

      expect(meResponse.status).toBe(200);
      expect(meResponse.body.tenant.id).toBe(response.body.tenant.id);
    });

    it("logs in with the normalized email", async () => {
      const response = await request(createApp({ db }))
        .post("/api/auth/login")
        .send({
          email: "OWNER@EXAMPLE.COM",
          password: "password123",
        });

      expect(response.status).toBe(200);
      expect(response.body.accessToken).toBeTypeOf("string");
    });

    it("rejects missing and invalid tokens", async () => {
      const app = createApp({ db });

      const missing = await request(app).get("/api/auth/me");
      const invalid = await request(app)
        .get("/api/auth/me")
        .set("Authorization", "Bearer not-a-token");

      expect(missing.status).toBe(401);
      expect(invalid.status).toBe(401);
    });

    it("does not allow a tenant token to access another tenant", async () => {
      const first = await request(createApp({ db }))
        .post("/api/auth/register")
        .send({
          tenantName: "Tenant One",
          email: "owner2@example.com",
          password: "password123",
        });

      const second = await request(createApp({ db }))
        .post("/api/auth/register")
        .send({
          tenantName: "Tenant Two",
          email: "owner3@example.com",
          password: "password123",
        });

      const forbidden = await request(createApp({ db }))
        .get(`/api/tenant/check/${second.body.tenant.id}`)
        .set("Authorization", `Bearer ${first.body.accessToken}`);

      expect(forbidden.status).toBe(403);
    });

    it("returns 409 when the same email is registered twice", async () => {
      const response = await request(createApp({ db }))
        .post("/api/auth/register")
        .send({
          tenantName: "Duplicate Owner",
          email: "owner@example.com",
          password: "password123",
        });

      expect(response.status).toBe(409);
    });
  });
});
