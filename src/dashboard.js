import { z } from "zod";
import { requireAuth } from "./auth.js";

const listQuerySchema = z.object({
  widgetId: z.string().trim().min(1).max(100).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict();

function jsonError(response, status, error, message, details = []) {
  return response.status(status).json({
    status,
    error,
    message,
    details,
  });
}

export function registerDashboardRoutes(app, db) {
  app.get("/api/submissions", requireAuth, async (request, response, next) => {
    const parsed = listQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return jsonError(
        response,
        400,
        "Validation Error",
        "Submission filter parameters are invalid.",
        parsed.error.issues.map((issue) => ({
          field: issue.path.join(".") || "query",
          issue: issue.message,
        })),
      );
    }

    try {
      const tenantId = request.auth.tenantId;
      const where = { tenantId };

      if (parsed.data.widgetId) {
        where.widgetId = parsed.data.widgetId;
      }
      if (parsed.data.from || parsed.data.to) {
        where.createdAt = {};
        if (parsed.data.from) where.createdAt.gte = new Date(parsed.data.from);
        if (parsed.data.to) where.createdAt.lte = new Date(parsed.data.to);
      }

      const [submissions, total] = await Promise.all([
        db.submission.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: (parsed.data.page - 1) * parsed.data.limit,
          take: parsed.data.limit,
          include: {
            widget: {
              select: { id: true, title: true, type: true },
            },
          },
        }),
        db.submission.count({ where }),
      ]);

      return response.status(200).json({
        submissions,
        pagination: {
          page: parsed.data.page,
          limit: parsed.data.limit,
          total,
          totalPages: Math.ceil(total / parsed.data.limit),
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  app.get("/api/submissions/:id", requireAuth, async (request, response, next) => {
    try {
      const submission = await db.submission.findFirst({
        where: {
          id: request.params.id,
          tenantId: request.auth.tenantId,
        },
        include: {
          widget: {
            select: { id: true, title: true, type: true },
          },
        },
      });

      if (!submission) {
        return jsonError(
          response,
          404,
          "Not Found",
          "Submission not found.",
        );
      }

      return response.status(200).json(submission);
    } catch (error) {
      return next(error);
    }
  });

  app.get("/api/dashboard/stats", requireAuth, async (request, response, next) => {
    try {
      const tenantId = request.auth.tenantId;
      const submissions = await db.submission.findMany({
        where: { tenantId },
        select: {
          widgetId: true,
          geo: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      });

      const widgets = await db.widget.findMany({
        where: { tenantId },
        select: { id: true, title: true },
      });

      const widgetNames = new Map(widgets.map((widget) => [widget.id, widget.title]));
      const perWidget = new Map();
      const overTime = new Map();
      const geoBreakdown = new Map();

      for (const submission of submissions) {
        perWidget.set(
          submission.widgetId,
          (perWidget.get(submission.widgetId) || 0) + 1,
        );

        const day = submission.createdAt.toISOString().slice(0, 10);
        overTime.set(day, (overTime.get(day) || 0) + 1);

        if (submission.geo?.country) {
          geoBreakdown.set(
            submission.geo.country,
            (geoBreakdown.get(submission.geo.country) || 0) + 1,
          );
        }
      }

      return response.status(200).json({
        totalSubmissions: submissions.length,
        perWidget: [...perWidget.entries()].map(([widgetId, count]) => ({
          widgetId,
          title: widgetNames.get(widgetId) || null,
          count,
        })),
        submissionsOverTime: [...overTime.entries()].map(([date, count]) => ({
          date,
          count,
        })),
        geoBreakdown: [...geoBreakdown.entries()].map(([country, count]) => ({
          country,
          count,
        })),
      });
    } catch (error) {
      return next(error);
    }
  });
}
