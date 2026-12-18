import type { Request, Response, NextFunction, RequestHandler } from "express";
import { getAuth } from "@clerk/express";
import { db, operators } from "@workspace/db";
import { eq } from "drizzle-orm";
import { getDemoSession } from "./demo-session";

export type OperatorRole = "admin" | "operator" | "viewer";

export type OperatorContext = {
  id: string;
  externalAuthId: string;
  email: string;
  role: OperatorRole;
  isActive: boolean;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      operator?: OperatorContext;
    }
  }
}

// Resolver for the verified Clerk user id. Isolated behind a seam so tests can
// inject a deterministic identity WITHOUT weakening the production code path.
export type ClerkUserIdResolver = (req: Request) => string | null;

const defaultResolver: ClerkUserIdResolver = (req) => {
  const auth = getAuth(req);
  return (auth?.sessionClaims?.sub as string | undefined) ?? auth?.userId ?? null;
};

let resolveClerkUserId: ClerkUserIdResolver = defaultResolver;

// Test-only seam. Throws outside NODE_ENV=test so it can never be used to
// bypass authentication in dev or production.
export function setClerkUserIdResolverForTests(
  resolver: ClerkUserIdResolver | null,
): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error(
      "setClerkUserIdResolverForTests is only available under NODE_ENV=test",
    );
  }
  resolveClerkUserId = resolver ?? defaultResolver;
}

// requireOperator: verifies the Clerk session, maps it to an operators row by
// external_auth_id, and attaches a trusted operator context to the request.
// Role and identity are NEVER taken from client-controlled headers.
export const requireOperator: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authorization = req.headers.authorization;
  const bearer = authorization?.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : undefined;
  const demoSession = getDemoSession(bearer);
  if (demoSession) {
    req.operator = {
      ...demoSession,
      externalAuthId: "demo-operador",
    };
    next();
    return;
  }

  let userId: string | null;
  try {
    userId = resolveClerkUserId(req);
  } catch {
    userId = null;
  }
  if (!userId) {
    res.status(401).json({ error: "unauthorized", message: "Autenticação necessária." });
    return;
  }

  let row;
  try {
    [row] = await db
      .select()
      .from(operators)
      .where(eq(operators.externalAuthId, userId))
      .limit(1);
  } catch (err) {
    next(err);
    return;
  }

  if (!row) {
    res.status(403).json({
      error: "not_an_operator",
      message:
        "Sua conta não está autorizada a acessar o backoffice. Solicite acesso a um administrador.",
    });
    return;
  }
  if (!row.isActive) {
    res.status(403).json({
      error: "operator_inactive",
      message: "Seu acesso de operador está inativo. Contate um administrador.",
    });
    return;
  }

  req.operator = {
    id: row.id,
    externalAuthId: row.externalAuthId ?? userId,
    email: row.email,
    role: row.role as OperatorRole,
    isActive: row.isActive,
  };
  next();
};

// requireRole: gate a route on an explicit allow-list of roles. Must be mounted
// after requireOperator so req.operator is populated from a trusted source.
export function requireRole(...allowed: OperatorRole[]): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const op = req.operator;
    if (!op) {
      res.status(401).json({ error: "unauthorized", message: "Autenticação necessária." });
      return;
    }
    if (!allowed.includes(op.role)) {
      res.status(403).json({
        error: "forbidden_role",
        message: "Você não tem permissão para executar esta operação.",
      });
      return;
    }
    next();
  };
}
