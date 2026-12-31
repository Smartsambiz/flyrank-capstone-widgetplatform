import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";

const registerSchema = z.object({
  tenantName: z.string().trim().min(1).max(120),
  email: z.email().transform((email) => email.toLowerCase()),
  password: z.string().min(8).max(72),
});

const loginSchema = z.object({
  email: z.email().transform((email) => email.toLowerCase()),
  password: z.string().min(1).max(72),
});

export function getJwtSecret() {
  return process.env.JWT_SECRET || (process.env.NODE_ENV === "test"
    ? "test-only-secret"
    : "");
}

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

function issueToken(user) {
  const secret = getJwtSecret();
  if (!secret) {
    throw new Error("JWT_SECRET is not configured");
  }

  return jwt.sign(
    {
      userId: user.id,
      tenantId: user.tenantId,
      email: user.email,
    },
    secret,
    { expiresIn: process.env.JWT_EXPIRES_IN || "1h" },
  );
}

export function requireAuth(request, response, next) {
  const authorization = request.headers.authorization;
  if (!authorization?.startsWith("Bearer ")) {
    return jsonError(response, 401, "Unauthorized", "Bearer authentication is required.");
  }

  const token = authorization.slice("Bearer ".length).trim();
  const secret = getJwtSecret();

  if (!secret) {
    return jsonError(response, 500, "Server Configuration Error", "Authentication is not configured.");
  }

  try {
    const payload = jwt.verify(token, secret);
    request.auth = {
      userId: payload.userId,
      tenantId: payload.tenantId,
      email: payload.email,
    };
    return next();
  } catch {
    return jsonError(response, 401, "Unauthorized", "The access token is missing or invalid.");
  }
}

export function registerAuthRoutes(app, db) {
  app.post("/api/auth/register", async (request, response, next) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      return jsonError(
        response,
        400,
        "Validation Error",
        "Registration details are invalid.",
        validationDetails(parsed.error),
      );
    }

    try {
      const existingUser = await db.user.findUnique({
        where: { email: parsed.data.email },
      });

      if (existingUser) {
        return jsonError(
          response,
          409,
          "Conflict",
          "A user with this email already exists.",
        );
      }

      const passwordHash = await bcrypt.hash(parsed.data.password, 12);
      const result = await db.$transaction(async (transaction) => {
        const tenant = await transaction.tenant.create({
          data: { name: parsed.data.tenantName },
        });

        const user = await transaction.user.create({
          data: {
            tenantId: tenant.id,
            email: parsed.data.email,
            passwordHash,
          },
          include: { tenant: true },
        });

        return { tenant, user };
      });

      const accessToken = issueToken(result.user);
      return response.status(201).json({
        accessToken,
        tokenType: "Bearer",
        expiresIn: process.env.JWT_EXPIRES_IN || "1h",
        user: {
          id: result.user.id,
          email: result.user.email,
        },
        tenant: {
          id: result.tenant.id,
          name: result.tenant.name,
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  app.post("/api/auth/login", async (request, response, next) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return jsonError(
        response,
        400,
        "Validation Error",
        "Login details are invalid.",
        validationDetails(parsed.error),
      );
    }

    try {
      const user = await db.user.findUnique({
        where: { email: parsed.data.email },
        include: { tenant: true },
      });

      if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) {
        return jsonError(
          response,
          401,
          "Unauthorized",
          "Email or password is incorrect.",
        );
    }

      const accessToken = issueToken(user);
      return response.status(200).json({
        accessToken,
        tokenType: "Bearer",
        expiresIn: process.env.JWT_EXPIRES_IN || "1h",
        user: {
          id: user.id,
          email: user.email,
        },
        tenant: {
          id: user.tenant.id,
          name: user.tenant.name,
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  app.get("/api/auth/me", requireAuth, async (request, response, next) => {
    try {
      const user = await db.user.findFirst({
        where: {
          id: request.auth.userId,
          tenantId: request.auth.tenantId,
        },
        include: { tenant: true },
      });

      if (!user) {
        return jsonError(response, 401, "Unauthorized", "The authenticated account no longer exists.");
      }

      return response.status(200).json({
        user: {
          id: user.id,
          email: user.email,
        },
        tenant: {
          id: user.tenant.id,
          name: user.tenant.name,
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  app.get("/api/tenant/check/:tenantId", requireAuth, (request, response) => {
    if (request.params.tenantId !== request.auth.tenantId) {
      return jsonError(
        response,
        403,
        "Forbidden",
        "You cannot access another tenant.",
      );
    }

    return response.status(200).json({
      tenantId: request.auth.tenantId,
      allowed: true,
    });
  });
}
