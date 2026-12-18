import { db, operators } from "@workspace/db";
import {
  setClerkUserIdResolverForTests,
  type OperatorRole,
} from "../middlewares/auth";

// Header used by tests to declare which operator identity a request acts as.
// It is only honoured by the test-only resolver installed below; the
// production resolver always reads the verified Clerk session instead.
export const TEST_USER_HEADER = "x-test-user-id";

// Install a deterministic, test-only identity resolver. Each request declares
// which operator it acts as via the x-test-user-id header (mapped to
// operators.external_auth_id). This exercises the REAL requireOperator path
// (DB lookup, active check, role) without weakening production auth — the seam
// throws outside NODE_ENV=test.
export function installTestAuthResolver(): void {
  setClerkUserIdResolverForTests((req) => {
    const v = req.header(TEST_USER_HEADER);
    return v && v.length > 0 ? v : null;
  });
}

export type SeededOperator = {
  id: string;
  externalAuthId: string;
  email: string;
  role: OperatorRole;
  isActive: boolean;
  /** Spread into supertest `.set(...)` to authenticate as this operator. */
  authHeader: Record<string, string>;
};

let seq = 0;

export async function seedOperator(params?: {
  role?: OperatorRole;
  isActive?: boolean;
  email?: string;
  externalAuthId?: string;
}): Promise<SeededOperator> {
  seq += 1;
  const externalAuthId =
    params?.externalAuthId ??
    `test-clerk-${seq}-${Math.random().toString(36).slice(2, 8)}`;
  const email = params?.email ?? `op${seq}-${Math.random().toString(36).slice(2, 8)}@brey.test`;
  const role: OperatorRole = params?.role ?? "admin";
  const isActive = params?.isActive ?? true;
  const [row] = await db
    .insert(operators)
    .values({ externalAuthId, email, role, isActive })
    .returning();
  return {
    id: row.id,
    externalAuthId: row.externalAuthId ?? externalAuthId,
    email: row.email,
    role: row.role as OperatorRole,
    isActive: row.isActive,
    authHeader: { [TEST_USER_HEADER]: externalAuthId },
  };
}
