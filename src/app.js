import cors from "cors";
import express from "express";
import { registerAuthRoutes } from "./auth.js";
import { createDatabase } from "./db.js";
import { registerWidgetRoutes } from "./widgets.js";
import { registerWidgetDeliveryRoutes } from "./delivery.js";
import { registerSubmissionRoutes } from "./submissions.js";
import { registerDashboardRoutes } from "./dashboard.js";

export function createApp(options = {}) {
  const app = express();
  const db = options.db || createDatabase();
  app.locals.submissionLimits = options.submissionLimits;
  app.locals.geoProviders = options.geoProviders;
  app.locals.sideEffectQueue = options.sideEffectQueue;

  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));
  app.use(cors());

  registerAuthRoutes(app, db);
  registerWidgetRoutes(app, db);
  registerWidgetDeliveryRoutes(app, db);
  registerSubmissionRoutes(app, db);
  registerDashboardRoutes(app, db);

  app.get("/api/health", (_request, response) => {
    response.status(200).json({
      status: "ok",
      service: "embeddable-widget-platform",
    });
  });

  app.use((error, _request, response, _next) => {
    console.error(error);

    if (error instanceof SyntaxError && "body" in error) {
      return response.status(400).json({
        status: 400,
        error: "Bad Request",
        message: "Request body must contain valid JSON.",
        details: [],
      });
    }

    if (error?.type === "entity.too.large") {
      return response.status(413).json({
        status: 413,
        error: "Payload Too Large",
        message: "Request body exceeds the configured size limit.",
        details: [],
      });
    }

    return response.status(500).json({
      status: 500,
      error: "Internal Server Error",
      message: "An unexpected error occurred.",
      details: [],
    });
  });

  return app;
}
