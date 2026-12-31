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
  await db.$executeRawUnsafe(`
    CREATE TABLE "Widget" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "tenantId" TEXT NOT NULL,
      "type" TEXT NOT NULL,
      "title" TEXT NOT NULL,
      "description" TEXT,
      "fields" JSONB NOT NULL,
      "buttonText" TEXT NOT NULL,
      "displayOptions" JSONB NOT NULL,
      "isActive" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL,
      CONSTRAINT "Widget_tenantId_fkey" FOREIGN KEY ("tenantId")
        REFERENCES "Tenant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    )
  `);
  await db.$executeRawUnsafe(
    'CREATE INDEX "Widget_tenantId_isActive_idx" ON "Widget"("tenantId", "isActive")',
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

  describe("widget CRUD and tenant isolation", () => {
    async function register(email, tenantName) {
      const response = await request(createApp({ db }))
        .post("/api/auth/register")
        .send({
          tenantName,
          email,
          password: "password123",
        });

      expect(response.status).toBe(201);
      return response.body;
    }

    function auth(token) {
      return { Authorization: `Bearer ${token}` };
    }

    const widgetInput = {
      type: "signup",
      title: "Newsletter",
      description: "Join our newsletter",
      fields: [
        {
          name: "email",
          label: "Email address",
          type: "email",
          required: true,
        },
      ],
      buttonText: "Subscribe",
      displayOptions: {
        position: "bottom-right",
        delaySeconds: 5,
      },
      isActive: true,
    };

    it("creates, lists, reads, updates, and deletes a tenant widget", async () => {
      const owner = await register("widgets-owner@example.com", "Widget Tenant");
      const app = createApp({ db });

      const created = await request(app)
        .post("/api/widgets")
        .set(auth(owner.accessToken))
        .send(widgetInput);

      expect(created.status).toBe(201);
      expect(created.body.tenantId).toBe(owner.tenant.id);
      expect(created.body.title).toBe("Newsletter");

      const listed = await request(app)
        .get("/api/widgets")
        .set(auth(owner.accessToken));

      expect(listed.status).toBe(200);
      expect(listed.body.widgets).toHaveLength(1);

      const read = await request(app)
        .get(`/api/widgets/${created.body.id}`)
        .set(auth(owner.accessToken));

      expect(read.status).toBe(200);

      const updated = await request(app)
        .patch(`/api/widgets/${created.body.id}`)
        .set(auth(owner.accessToken))
        .send({ title: "Weekly Newsletter", isActive: false });

      expect(updated.status).toBe(200);
      expect(updated.body.title).toBe("Weekly Newsletter");
      expect(updated.body.isActive).toBe(false);

      const deleted = await request(app)
        .delete(`/api/widgets/${created.body.id}`)
        .set(auth(owner.accessToken));

      expect(deleted.status).toBe(204);
    });

    it("hides and protects another tenant's widget", async () => {
      const tenantA = await register("tenant-a@example.com", "Tenant A");
      const tenantB = await register("tenant-b@example.com", "Tenant B");
      const app = createApp({ db });

      const created = await request(app)
        .post("/api/widgets")
        .set(auth(tenantA.accessToken))
        .send(widgetInput);

      expect(created.status).toBe(201);

      const read = await request(app)
        .get(`/api/widgets/${created.body.id}`)
        .set(auth(tenantB.accessToken));
      expect(read.status).toBe(404);

      const update = await request(app)
        .patch(`/api/widgets/${created.body.id}`)
        .set(auth(tenantB.accessToken))
        .send({ title: "Taken over" });
      expect(update.status).toBe(404);

      const remove = await request(app)
        .delete(`/api/widgets/${created.body.id}`)
        .set(auth(tenantB.accessToken));
      expect(remove.status).toBe(404);

      const tenantARead = await request(app)
        .get(`/api/widgets/${created.body.id}`)
        .set(auth(tenantA.accessToken));
      expect(tenantARead.status).toBe(200);
    });

    it("rejects widget creation with invalid fields", async () => {
      const owner = await register("widget-validation@example.com", "Validation Tenant");

      const response = await request(createApp({ db }))
        .post("/api/widgets")
        .set(auth(owner.accessToken))
        .send({
          type: "invalid",
          title: "",
          fields: [],
          buttonText: "",
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe("Validation Error");
    });

    it("rejects duplicate widget field names", async () => {
      const owner = await register("widget-fields@example.com", "Field Tenant");

      const response = await request(createApp({ db }))
        .post("/api/widgets")
        .set(auth(owner.accessToken))
        .send({
          ...widgetInput,
          fields: [
            { name: "email", label: "Email", type: "email", required: true },
            { name: "email", label: "Again", type: "email", required: true },
          ],
        });

      expect(response.status).toBe(400);
    });

    it("requires authentication for widget CRUD", async () => {
      const app = createApp({ db });

      const list = await request(app).get("/api/widgets");
      const create = await request(app).post("/api/widgets").send(widgetInput);

      expect(list.status).toBe(401);
      expect(create.status).toBe(401);
    });
  });

  describe("public widget delivery", () => {
    async function register(email, tenantName) {
      const response = await request(createApp({ db }))
        .post("/api/auth/register")
        .send({
          tenantName,
          email,
          password: "password123",
        });

      expect(response.status).toBe(201);
      return response.body;
    }

    function auth(token) {
      return { Authorization: `Bearer ${token}` };
    }

    it("returns an embed snippet for a tenant-owned widget", async () => {
      const owner = await register("delivery-owner@example.com", "Delivery Tenant");
      const app = createApp({ db });

      const created = await request(app)
        .post("/api/widgets")
        .set(auth(owner.accessToken))
        .send({
          type: "signup",
          title: "Delivered Widget",
          fields: [
            { name: "email", label: "Email", type: "email", required: true },
          ],
          buttonText: "Subscribe",
          isActive: true,
        });

      expect(created.status).toBe(201);

      const embed = await request(app)
        .get(`/api/widgets/${created.body.id}/embed`)
        .set(auth(owner.accessToken));

      expect(embed.status).toBe(200);
      expect(embed.body.widgetId).toBe(created.body.id);
      expect(embed.body.snippet).toContain("widget.v1.js");
      expect(embed.body.snippet).toContain(created.body.id);
    });

    it("serves cached public config without tenant secrets", async () => {
      const owner = await register("config-owner@example.com", "Config Tenant");
      const app = createApp({ db });

      const created = await request(app)
        .post("/api/widgets")
        .set(auth(owner.accessToken))
        .send({
          type: "contact",
          title: "Public Config",
          description: "Send us a message",
          fields: [
            { name: "message", label: "Message", type: "textarea", required: true },
          ],
          buttonText: "Send",
          isActive: true,
        });

      const config = await request(app)
        .get(`/api/widgets/${created.body.id}/config`);

      expect(config.status).toBe(200);
      expect(config.headers["cache-control"]).toBe("public, max-age=60");
      expect(config.headers["access-control-allow-origin"]).toBe("*");
      expect(config.body).not.toHaveProperty("tenantId");
      expect(config.body).not.toHaveProperty("updatedAt");
      expect(config.body.title).toBe("Public Config");
    });

    it("serves the immutable versioned JavaScript bundle", async () => {
      const response = await request(createApp({ db }))
        .get("/widgets/widget.v1.js");

      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe(
        "public, max-age=31536000, immutable",
      );
      expect(response.headers["access-control-allow-origin"]).toBe("*");
      expect(response.headers["content-type"]).toContain("application/javascript");
      expect(response.text).toContain("Embeddable widget");
    });

    it("does not serve inactive or unknown widget config", async () => {
      const owner = await register("inactive-owner@example.com", "Inactive Tenant");
      const app = createApp({ db });

      const created = await request(app)
        .post("/api/widgets")
        .set(auth(owner.accessToken))
        .send({
          type: "cta",
          title: "Inactive Widget",
          fields: [],
          buttonText: "Continue",
          isActive: false,
        });

      expect(created.status).toBe(201);

      const inactive = await request(app)
        .get(`/api/widgets/${created.body.id}/config`);
      const unknown = await request(app)
        .get("/api/widgets/does-not-exist/config");

      expect(inactive.status).toBe(404);
      expect(unknown.status).toBe(404);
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
