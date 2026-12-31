import { z } from "zod";
import { requireAuth } from "./auth.js";

const fieldSchema = z.object({
  name: z.string().trim().min(1).max(50),
  label: z.string().trim().min(1).max(120),
  type: z.enum(["text", "email", "tel", "textarea"]),
  required: z.boolean().default(false),
}).strict();

const widgetFields = {
  type: z.enum(["signup", "contact", "cta"]),
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  fields: z.array(fieldSchema).max(20),
  buttonText: z.string().trim().min(1).max(60),
  displayOptions: z.object({
    position: z.enum(["inline", "bottom-right", "bottom-left", "center"]).optional(),
    delaySeconds: z.number().int().min(0).max(86400).optional(),
  }).strict().optional().default({}),
  isActive: z.boolean().optional().default(true),
};

const createWidgetSchema = z.object(widgetFields).strict();
const updateWidgetSchema = z.object(widgetFields).partial().strict();

function jsonError(response, status, error, message, details = []) {
  return response.status(status).json({
    status,
    error,
    message,
    details,
  });
}

function validationDetails(error) {
  return error.issues.map((issue) => ({
    field: issue.path.join(".") || "body",
    issue: issue.message,
  }));
}

function notFound(response) {
  return jsonError(
    response,
    404,
    "Not Found",
    "Widget not found.",
  );
}

export function registerWidgetRoutes(app, db) {
  app.post("/api/widgets", requireAuth, async (request, response, next) => {
    const parsed = createWidgetSchema.safeParse(request.body);
    if (!parsed.success) {
      return jsonError(
        response,
        400,
        "Validation Error",
        "Widget details are invalid.",
        validationDetails(parsed.error),
      );
    }

    try {
      const names = parsed.data.fields.map((field) => field.name);
      if (new Set(names).size !== names.length) {
        return jsonError(
          response,
          400,
          "Validation Error",
          "Widget field names must be unique.",
          [{ field: "fields", issue: "Field names must not be repeated." }],
        );
      }

      const widget = await db.widget.create({
        data: {
          tenantId: request.auth.tenantId,
          type: parsed.data.type,
          title: parsed.data.title,
          description: parsed.data.description,
          fields: parsed.data.fields,
          buttonText: parsed.data.buttonText,
          displayOptions: parsed.data.displayOptions,
          isActive: parsed.data.isActive,
        },
      });

      return response.status(201).json(widget);
    } catch (error) {
      return next(error);
    }
  });

  app.get("/api/widgets", requireAuth, async (request, response, next) => {
    try {
      const widgets = await db.widget.findMany({
        where: { tenantId: request.auth.tenantId },
        orderBy: { createdAt: "desc" },
      });
      return response.status(200).json({ widgets });
    } catch (error) {
      return next(error);
    }
  });

  app.get("/api/widgets/:id", requireAuth, async (request, response, next) => {
    try {
      const widget = await db.widget.findFirst({
        where: {
          id: request.params.id,
          tenantId: request.auth.tenantId,
        },
      });

      if (!widget) {
        return notFound(response);
      }

      return response.status(200).json(widget);
    } catch (error) {
      return next(error);
    }
  });

  app.patch("/api/widgets/:id", requireAuth, async (request, response, next) => {
    const parsed = updateWidgetSchema.safeParse(request.body);
    if (!parsed.success) {
      return jsonError(
        response,
        400,
        "Validation Error",
        "Widget details are invalid.",
        validationDetails(parsed.error),
      );
    }

    if (Object.keys(parsed.data).length === 0) {
      return jsonError(
        response,
        400,
        "Validation Error",
        "At least one widget field must be provided.",
      );
    }

    if (parsed.data.fields) {
      const names = parsed.data.fields.map((field) => field.name);
      if (new Set(names).size !== names.length) {
        return jsonError(
          response,
          400,
          "Validation Error",
          "Widget field names must be unique.",
          [{ field: "fields", issue: "Field names must not be repeated." }],
        );
      }
    }

    try {
      const existing = await db.widget.findFirst({
        where: {
          id: request.params.id,
          tenantId: request.auth.tenantId,
        },
      });

      if (!existing) {
        return notFound(response);
      }

      const widget = await db.widget.update({
        where: { id: existing.id },
        data: parsed.data,
      });

      return response.status(200).json(widget);
    } catch (error) {
      return next(error);
    }
  });

  app.delete("/api/widgets/:id", requireAuth, async (request, response, next) => {
    try {
      const deleted = await db.widget.deleteMany({
        where: {
          id: request.params.id,
          tenantId: request.auth.tenantId,
        },
      });

      if (deleted.count === 0) {
        return notFound(response);
      }

      return response.status(204).send();
    } catch (error) {
      return next(error);
    }
  });
}
