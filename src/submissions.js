import { z } from "zod";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { enrichGeo } from "./geo.js";
import { SideEffectQueue } from "./side-effects.js";

const envelopeSchema = z.object({
  widgetId: z.string().trim().min(1).max(100),
  values: z.record(z.string(), z.unknown()),
  honeypot: z.string().trim().max(200).optional(),
  website: z.string().trim().max(200).optional(),
  idempotencyKey: z.string().trim().min(1).max(100).optional(),
}).strict();

function jsonError(response, status, error, message, details = []) {
  return response.status(status).json({
    status,
    error,
    message,
    details,
  });
}

function visitorIp(request) {
  const forwarded = request.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  return request.ip || "0.0.0.0";
}

function fieldValueSchema(field) {
  let schema;

  if (field.type === "email") {
    schema = z.email().transform((value) => value.toLowerCase());
  } else if (field.type === "tel") {
    schema = z.string().trim().min(1).max(100);
  } else if (field.type === "textarea") {
    schema = z.string().trim().min(1).max(5000);
  } else {
    schema = z.string().trim().min(1).max(1000);
  }

  return field.required ? schema : schema.optional();
}

export function registerSubmissionRoutes(app, db) {
  const limits = app.locals.submissionLimits || {};
  const geoProviders = app.locals.geoProviders;
  const sideEffectQueue = app.locals.sideEffectQueue || new SideEffectQueue();
  const windowMs = Number(limits.windowMs || process.env.RATE_LIMIT_WINDOW_MS || 60000);
  const ipLimit = Number(limits.ipLimit || process.env.RATE_LIMIT_IP_MAX || 30);
  const widgetLimit = Number(limits.widgetLimit || process.env.RATE_LIMIT_WIDGET_MAX || 20);

  const ipLimiter = rateLimit({
    windowMs,
    limit: ipLimit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (request) => ipKeyGenerator(request.ip),
    handler: (_request, response) => jsonError(
      response,
      429,
      "Too Many Requests",
      "Submission limit exceeded. Please try again later.",
    ),
  });

  const widgetLimiter = rateLimit({
    windowMs,
    limit: widgetLimit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (request) => `widget:${request.body?.widgetId || "unknown"}`,
    handler: (_request, response) => jsonError(
      response,
      429,
      "Too Many Requests",
      "This widget is receiving too many submissions.",
    ),
  });

  app.post("/api/submissions", ipLimiter, widgetLimiter, async (request, response, next) => {
    const parsedEnvelope = envelopeSchema.safeParse(request.body);
    if (!parsedEnvelope.success) {
      return jsonError(
        response,
        400,
        "Validation Error",
        "Submission details are invalid.",
        parsedEnvelope.error.issues.map((issue) => ({
          field: issue.path.join(".") || "body",
          issue: issue.message,
        })),
      );
    }

    if (parsedEnvelope.data.honeypot || parsedEnvelope.data.website) {
      return response.status(400).json({
        status: 400,
        error: "Spam Rejected",
        message: "The submission was rejected.",
        details: [],
      });
    }

    try {
      const widget = await db.widget.findFirst({
        where: {
          id: parsedEnvelope.data.widgetId,
          isActive: true,
        },
      });

      if (!widget) {
        return jsonError(
          response,
          404,
          "Not Found",
          "The widget is not available.",
        );
      }

      const fields = Array.isArray(widget.fields) ? widget.fields : [];
      const shape = {};
      for (const field of fields) {
        if (typeof field?.name === "string") {
          shape[field.name] = fieldValueSchema(field);
        }
      }

      const valuesSchema = z.object(shape).strict();
      const parsedValues = valuesSchema.safeParse(parsedEnvelope.data.values);
      if (!parsedValues.success) {
        return jsonError(
          response,
          400,
          "Validation Error",
          "Submitted fields are invalid.",
          parsedValues.error.issues.map((issue) => ({
            field: issue.path.join(".") || "values",
            issue: issue.message,
          })),
        );
      }

      if (parsedEnvelope.data.idempotencyKey) {
        const existing = await db.submission.findFirst({
          where: {
            widgetId: widget.id,
            idempotencyKey: parsedEnvelope.data.idempotencyKey,
          },
        });

        if (existing) {
          return response.status(200).json({
            id: existing.id,
            status: "stored",
            duplicate: true,
          });
        }
      }

      const geo = await enrichGeo(
        visitorIp(request),
        geoProviders,
      );

      const submission = await db.submission.create({
        data: {
          tenantId: widget.tenantId,
          widgetId: widget.id,
          values: parsedValues.data,
          visitorIp: visitorIp(request),
          geo,
          status: "stored",
          idempotencyKey: parsedEnvelope.data.idempotencyKey || null,
        },
      });

      sideEffectQueue.enqueue({
        type: "submission.confirmation",
        id: submission.id,
        tenantId: submission.tenantId,
        widgetId: submission.widgetId,
        values: submission.values,
        geo: submission.geo,
        createdAt: submission.createdAt,
      });

      return response.status(201).json({
        id: submission.id,
        status: "stored",
        duplicate: false,
      });
    } catch (error) {
      if (error?.code === "P2002") {
        const existing = await db.submission.findFirst({
          where: {
            widgetId: parsedEnvelope.data.widgetId,
            idempotencyKey: parsedEnvelope.data.idempotencyKey,
          },
        });
        if (existing) {
          return response.status(200).json({
            id: existing.id,
            status: "stored",
            duplicate: true,
          });
        }
      }
      return next(error);
    }
  });
}
