import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db.js";
import { enrichGeo } from "../src/geo.js";
import { SideEffectQueue } from "../src/side-effects.js";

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
  await db.$executeRawUnsafe(`
    CREATE TABLE "Submission" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "tenantId" TEXT NOT NULL,
      "widgetId" TEXT NOT NULL,
      "values" JSONB NOT NULL,
      "visitorIp" TEXT NOT NULL,
      "geo" JSONB,
      "status" TEXT NOT NULL DEFAULT 'stored',
      "idempotencyKey" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "Submission_tenantId_fkey" FOREIGN KEY ("tenantId")
        REFERENCES "Tenant" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
      CONSTRAINT "Submission_widgetId_fkey" FOREIGN KEY ("widgetId")
        REFERENCES "Widget" ("id") ON DELETE CASCADE ON UPDATE CASCADE
    )
  `);
  await db.$executeRawUnsafe(
    'CREATE UNIQUE INDEX "Submission_widgetId_idempotencyKey_key" ON "Submission"("widgetId", "idempotencyKey")',
  );
  await db.$executeRawUnsafe(
    'CREATE INDEX "Submission_tenantId_widgetId_createdAt_idx" ON "Submission"("tenantId", "widgetId", "createdAt")',
  );
  await db.$executeRawUnsafe(
    'CREATE INDEX "Submission_tenantId_createdAt_idx" ON "Submission"("tenantId", "createdAt")',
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

  describe("public submissions", () => {
    async function createWidgetAndOwner() {
      const owner = await request(createApp({ db }))
        .post("/api/auth/register")
        .send({
          tenantName: "Submission Tenant",
          email: `submission-${Date.now()}-${Math.random()}@example.com`,
          password: "password123",
        });

      const widget = await request(createApp({ db }))
        .post("/api/widgets")
        .set("Authorization", `Bearer ${owner.body.accessToken}`)
        .send({
          type: "contact",
          title: "Contact Us",
          fields: [
            { name: "name", label: "Name", type: "text", required: true },
            { name: "email", label: "Email", type: "email", required: true },
            { name: "message", label: "Message", type: "textarea", required: false },
          ],
          buttonText: "Send",
          isActive: true,
        });

      return { owner: owner.body, widget: widget.body };
    }

    it("stores a valid cross-origin submission", async () => {
      const { owner, widget } = await createWidgetAndOwner();
      const response = await request(createApp({ db }))
        .post("/api/submissions")
        .set("Origin", "http://localhost:3001")
        .send({
          widgetId: widget.id,
          values: {
            name: "Ada",
            email: "ADA@example.com",
            message: "Hello",
          },
        });

      expect(response.status).toBe(201);
      expect(response.body.status).toBe("stored");
      expect(response.headers["access-control-allow-origin"]).toBe("*");

      const stored = await db.submission.findUnique({
        where: { id: response.body.id },
      });
      expect(stored.tenantId).toBe(owner.tenant.id);
      expect(stored.widgetId).toBe(widget.id);
    });

    it("handles browser preflight requests", async () => {
      const response = await request(createApp({ db }))
        .options("/api/submissions")
        .set("Origin", "http://localhost:3001")
        .set("Access-Control-Request-Method", "POST")
        .set("Access-Control-Request-Headers", "content-type");

      expect(response.status).toBe(204);
      expect(response.headers["access-control-allow-origin"]).toBe("*");
      expect(response.headers["access-control-allow-methods"]).toContain("POST");
    });

    it("rejects malformed and missing fields", async () => {
      const { widget } = await createWidgetAndOwner();
      const app = createApp({ db });

      const missing = await request(app)
        .post("/api/submissions")
        .send({
          widgetId: widget.id,
          values: { name: "Ada" },
        });
      const unknown = await request(app)
        .post("/api/submissions")
        .send({
          widgetId: widget.id,
          values: {
            name: "Ada",
            email: "ada@example.com",
            secret: "not allowed",
          },
        });

      expect(missing.status).toBe(400);
      expect(missing.body.error).toBe("Validation Error");
      expect(unknown.status).toBe(400);
    });

    it("rejects oversized payloads with 413", async () => {
      const response = await request(createApp({ db }))
        .post("/api/submissions")
        .set("Content-Type", "application/json")
        .send(JSON.stringify({
          widgetId: "widget",
          values: { text: "x".repeat(70000) },
        }));

      expect(response.status).toBe(413);
      expect(response.body.error).toBe("Payload Too Large");
    });

    it("rejects a filled honeypot field", async () => {
      const { widget } = await createWidgetAndOwner();
      const response = await request(createApp({ db }))
        .post("/api/submissions")
        .send({
          widgetId: widget.id,
          values: {
            name: "Bot",
            email: "bot@example.com",
          },
          website: "https://spam.example",
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe("Spam Rejected");
    });

    it("stores an idempotent submission once", async () => {
      const { widget } = await createWidgetAndOwner();
      const app = createApp({ db });
      const body = {
        widgetId: widget.id,
        idempotencyKey: "submission-key-1",
        values: {
          name: "Ada",
          email: "ada@example.com",
        },
      };

      const first = await request(app).post("/api/submissions").send(body);
      const second = await request(app).post("/api/submissions").send(body);

      expect(first.status).toBe(201);
      expect(second.status).toBe(200);
      expect(second.body.id).toBe(first.body.id);
      expect(second.body.duplicate).toBe(true);

      const count = await db.submission.count({
        where: {
          widgetId: widget.id,
          idempotencyKey: "submission-key-1",
        },
      });
      expect(count).toBe(1);
    });

    it("returns 404 for an unknown or inactive widget", async () => {
      const unknown = await request(createApp({ db }))
        .post("/api/submissions")
        .send({
          widgetId: "missing-widget",
          values: {},
        });

      expect(unknown.status).toBe(404);
      expect(unknown.body.error).toBe("Not Found");
    });

    it("returns 429 during a burst and allows traffic after the window", async () => {
      const { widget } = await createWidgetAndOwner();
      const app = createApp({
        db,
        submissionLimits: {
          windowMs: 100,
          ipLimit: 2,
          widgetLimit: 2,
        },
      });
      const body = (key) => ({
        widgetId: widget.id,
        idempotencyKey: key,
        values: {
          name: "Ada",
          email: "ada@example.com",
        },
      });

      const first = await request(app).post("/api/submissions").send(body("burst-1"));
      const second = await request(app).post("/api/submissions").send(body("burst-2"));
      const burst = await request(app).post("/api/submissions").send(body("burst-3"));

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(burst.status).toBe(429);
      expect(burst.body.error).toBe("Too Many Requests");

      await new Promise((resolve) => setTimeout(resolve, 150));

      const recovered = await request(app)
        .post("/api/submissions")
        .send(body("burst-recovered"));

      expect(recovered.status).toBe(201);
    });
  });

  describe("geo enrichment fallback", () => {
    it("uses provider A when it succeeds", async () => {
      let providerBCalled = false;
      const geo = await enrichGeo("8.8.8.8", [
        async () => ({
          provider: "ip-api",
          country: "United States",
          region: "Virginia",
          city: "Ashburn",
        }),
        async () => {
          providerBCalled = true;
          return { provider: "ipapi-co" };
        },
      ]);

      expect(geo.country).toBe("United States");
      expect(providerBCalled).toBe(false);
    });

    it("falls back to provider B when provider A fails", async () => {
      const geo = await enrichGeo("8.8.4.4", [
        async () => {
          throw new Error("Provider A unavailable");
        },
        async () => ({
          provider: "ipapi-co",
          country: "United States",
          region: "California",
          city: "Mountain View",
        }),
      ]);

      expect(geo.provider).toBe("ipapi-co");
      expect(geo.city).toBe("Mountain View");
    });

    it("returns null when both providers fail", async () => {
      const geo = await enrichGeo("1.1.1.1", [
        async () => {
          throw new Error("Provider A unavailable");
        },
        async () => {
          throw new Error("Provider B unavailable");
        },
      ]);

      expect(geo).toBeNull();
    });

    it("stores provider B enrichment and stores without geo when both fail", async () => {
      const owner = await request(createApp({ db }))
        .post("/api/auth/register")
        .send({
          tenantName: "Geo Tenant",
          email: `geo-${Date.now()}-${Math.random()}@example.com`,
          password: "password123",
        });

      const widget = await request(createApp({ db }))
        .post("/api/widgets")
        .set("Authorization", `Bearer ${owner.body.accessToken}`)
        .send({
          type: "contact",
          title: "Geo Widget",
          fields: [
            { name: "email", label: "Email", type: "email", required: true },
          ],
          buttonText: "Send",
          isActive: true,
        });

      const fallbackApp = createApp({
        db,
        geoProviders: [
          async () => {
            throw new Error("Provider A unavailable");
          },
          async () => ({
            provider: "ipapi-co",
            country: "United States",
            region: "California",
            city: "Mountain View",
          }),
        ],
      });

      const enriched = await request(fallbackApp)
        .post("/api/submissions")
        .set("X-Forwarded-For", "8.8.8.8")
        .send({
          widgetId: widget.body.id,
          idempotencyKey: "geo-fallback",
          values: { email: "geo@example.com" },
        });

      expect(enriched.status).toBe(201);
      const enrichedRow = await db.submission.findUnique({
        where: { id: enriched.body.id },
      });
      expect(enrichedRow.geo.provider).toBe("ipapi-co");
      expect(enrichedRow.visitorIp).toBe("8.8.8.8");

      const noGeoApp = createApp({
        db,
        geoProviders: [
          async () => {
            throw new Error("Provider A unavailable");
          },
          async () => {
            throw new Error("Provider B unavailable");
          },
        ],
      });

      const storedWithoutGeo = await request(noGeoApp)
        .post("/api/submissions")
        .set("X-Forwarded-For", "1.1.1.1")
        .send({
          widgetId: widget.body.id,
          idempotencyKey: "geo-none",
          values: { email: "nogeo@example.com" },
        });

      expect(storedWithoutGeo.status).toBe(201);
      const noGeoRow = await db.submission.findUnique({
        where: { id: storedWithoutGeo.body.id },
      });
      expect(noGeoRow.geo).toBeNull();
    });
  });

  describe("safe side effects", () => {
    it("retries a failing side effect and sends a failure alert", async () => {
      let sendAttempts = 0;
      let alerted = false;
      const queue = new SideEffectQueue({
        retries: 3,
        retryDelayMs: 5,
        send: async () => {
          sendAttempts += 1;
          throw new Error("Webhook unavailable");
        },
        alert: () => {
          alerted = true;
        },
      });

      queue.enqueue({ type: "submission.confirmation", id: "submission-1" });
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(sendAttempts).toBe(3);
      expect(alerted).toBe(true);
    });

    it("does not change a successful stored submission when the side effect fails", async () => {
      const owner = await request(createApp({ db }))
        .post("/api/auth/register")
        .send({
          tenantName: "Side Effect Tenant",
          email: `side-effect-${Date.now()}-${Math.random()}@example.com`,
          password: "password123",
        });

      const widget = await request(createApp({ db }))
        .post("/api/widgets")
        .set("Authorization", `Bearer ${owner.body.accessToken}`)
        .send({
          type: "contact",
          title: "Safe Side Effect Widget",
          fields: [
            { name: "email", label: "Email", type: "email", required: true },
          ],
          buttonText: "Send",
          isActive: true,
        });

      const failingQueue = new SideEffectQueue({
        retries: 1,
        send: async () => {
          throw new Error("Email provider unavailable");
        },
        alert: () => {},
      });

      const app = createApp({
        db,
        geoProviders: [
          async () => null,
          async () => null,
        ],
        sideEffectQueue: failingQueue,
      });

      const response = await request(app)
        .post("/api/submissions")
        .send({
          widgetId: widget.body.id,
          idempotencyKey: "safe-side-effect",
          values: { email: "safe@example.com" },
        });

      expect(response.status).toBe(201);
      expect(response.body.status).toBe("stored");

      await new Promise((resolve) => setTimeout(resolve, 50));

      const stored = await db.submission.findUnique({
        where: { id: response.body.id },
      });
      expect(stored).not.toBeNull();
    });
  });

  describe("owner dashboard", () => {
    async function createOwnerAndWidget(email, tenantName) {
      const owner = await request(createApp({ db }))
        .post("/api/auth/register")
        .send({
          tenantName,
          email,
          password: "password123",
        });

      const widget = await request(createApp({ db }))
        .post("/api/widgets")
        .set("Authorization", `Bearer ${owner.body.accessToken}`)
        .send({
          type: "contact",
          title: "Dashboard Widget",
          fields: [
            { name: "email", label: "Email", type: "email", required: true },
          ],
          buttonText: "Send",
          isActive: true,
        });

      return { owner: owner.body, widget: widget.body };
    }

    it("lists and reads submissions for the authenticated tenant", async () => {
      const { owner, widget } = await createOwnerAndWidget(
        `dashboard-${Date.now()}-${Math.random()}@example.com`,
        "Dashboard Tenant",
      );
      const app = createApp({
        db,
        geoProviders: [
          async () => ({
            provider: "ip-api",
            country: "United States",
            region: "Virginia",
            city: "Ashburn",
          }),
        ],
      });

      const first = await request(app)
        .post("/api/submissions")
        .set("X-Forwarded-For", "8.8.8.8")
        .send({
          widgetId: widget.id,
          idempotencyKey: "dashboard-1",
          values: { email: "one@example.com" },
        });
      const second = await request(app)
        .post("/api/submissions")
        .set("X-Forwarded-For", "8.8.4.4")
        .send({
          widgetId: widget.id,
          idempotencyKey: "dashboard-2",
          values: { email: "two@example.com" },
        });

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);

      const headers = { Authorization: `Bearer ${owner.accessToken}` };
      const list = await request(app)
        .get(`/api/submissions?widgetId=${widget.id}&page=1&limit=10`)
        .set(headers);
      const detail = await request(app)
        .get(`/api/submissions/${first.body.id}`)
        .set(headers);

      expect(list.status).toBe(200);
      expect(list.body.submissions.length).toBeGreaterThanOrEqual(2);
      expect(list.body.pagination.total).toBeGreaterThanOrEqual(2);
      expect(detail.status).toBe(200);
      expect(detail.body.tenantId).toBe(owner.tenant.id);
      expect(detail.body.widget.title).toBe("Dashboard Widget");
    });

    it("hides another tenant's submissions and dashboard stats", async () => {
      const tenantA = await createOwnerAndWidget(
        `dashboard-a-${Date.now()}-${Math.random()}@example.com`,
        "Dashboard A",
      );
      const tenantB = await createOwnerAndWidget(
        `dashboard-b-${Date.now()}-${Math.random()}@example.com`,
        "Dashboard B",
      );
      const app = createApp({
        db,
        geoProviders: [async () => null],
      });

      const submission = await request(app)
        .post("/api/submissions")
        .send({
          widgetId: tenantA.widget.id,
          idempotencyKey: "dashboard-hidden",
          values: { email: "hidden@example.com" },
        });
      expect(submission.status).toBe(201);

      const detail = await request(app)
        .get(`/api/submissions/${submission.body.id}`)
        .set("Authorization", `Bearer ${tenantB.owner.accessToken}`);
      expect(detail.status).toBe(404);

      const list = await request(app)
        .get("/api/submissions")
        .set("Authorization", `Bearer ${tenantB.owner.accessToken}`);
      expect(list.status).toBe(200);
      expect(list.body.submissions.every((row) => row.tenantId === tenantB.owner.tenant.id)).toBe(true);

      const stats = await request(app)
        .get("/api/dashboard/stats")
        .set("Authorization", `Bearer ${tenantB.owner.accessToken}`);
      expect(stats.status).toBe(200);
      expect(stats.body.totalSubmissions).toBe(0);
    });

    it("returns tenant-filtered dashboard aggregates", async () => {
      const { owner, widget } = await createOwnerAndWidget(
        `dashboard-stats-${Date.now()}-${Math.random()}@example.com`,
        "Stats Tenant",
      );
      const app = createApp({
        db,
        geoProviders: [
          async () => ({
            provider: "ip-api",
            country: "Canada",
            region: "Ontario",
            city: "Toronto",
          }),
        ],
      });

      await request(app)
        .post("/api/submissions")
        .set("X-Forwarded-For", "8.8.8.8")
        .send({
          widgetId: widget.id,
          idempotencyKey: "stats-one",
          values: { email: "stats@example.com" },
        });

      const stats = await request(app)
        .get("/api/dashboard/stats")
        .set("Authorization", `Bearer ${owner.accessToken}`);

      expect(stats.status).toBe(200);
      expect(stats.body.totalSubmissions).toBeGreaterThanOrEqual(1);
      expect(stats.body.perWidget.some((row) => row.widgetId === widget.id)).toBe(true);
      expect(stats.body.submissionsOverTime.length).toBeGreaterThanOrEqual(1);
      expect(stats.body.geoBreakdown.some((row) => row.country === "Canada")).toBe(true);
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
