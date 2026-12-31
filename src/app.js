import cors from "cors";
import express from "express";

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));
  app.use(cors());

  app.get("/api/health", (_request, response) => {
    response.status(200).json({
      status: "ok",
      service: "embeddable-widget-platform",
    });
  });

  app.use((error, _request, response, _next) => {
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
