import type { Response } from "express";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// Test-only seam
// Isolated behind the same NODE_ENV=test guard used by auth.ts so it can
// never weaken the production path.
// ---------------------------------------------------------------------------
let _testProductId: string | null = null;

export function setConfiguredProductIdForTests(id: string | null): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error(
      "setConfiguredProductIdForTests is only available under NODE_ENV=test",
    );
  }
  if (id !== null && !UUID_RE.test(id)) {
    throw new Error(
      `setConfiguredProductIdForTests: "${id}" is not a valid UUID`,
    );
  }
  _testProductId = id;
}

// ---------------------------------------------------------------------------
// Core resolver
// ---------------------------------------------------------------------------

/**
 * Returns the configured product UUID.
 *
 * Priority:
 *   1. Test seam (only in NODE_ENV=test, must be set explicitly by the test).
 *   2. BREY_PRODUCT_ID environment variable.
 *
 * Throws a descriptive error if the value is missing or is not a valid UUID.
 * This is intentional: a misconfigured server must never start silently.
 */
export function getConfiguredProductId(): string {
  if (process.env.NODE_ENV === "test" && _testProductId !== null) {
    return _testProductId;
  }

  const raw =
    process.env.BREY_PRODUCT_ID ??
    (process.env.NODE_ENV === "production"
      ? undefined
      : "00000000-0000-4000-8000-000000000001");

  if (!raw || raw.trim() === "") {
    throw new Error(
      "BREY_PRODUCT_ID environment variable is required but was not set. " +
        "Set it to the UUID of the BREY Main Product before starting the server.",
    );
  }

  if (!UUID_RE.test(raw.trim())) {
    throw new Error(
      `BREY_PRODUCT_ID "${raw}" is not a valid UUID. ` +
        "Expected format: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    );
  }

  return raw.trim();
}

/**
 * Call at server startup to fail fast on a missing or malformed
 * BREY_PRODUCT_ID. In NODE_ENV=test the seam is not required to be set
 * at boot — individual tests call setConfiguredProductIdForTests() instead.
 */
export function validateProductIdConfig(): void {
  if (process.env.NODE_ENV === "test") return;
  getConfiguredProductId();
}

// ---------------------------------------------------------------------------
// Route-level guard
// ---------------------------------------------------------------------------

/**
 * Compares `productId` against the configured BREY_PRODUCT_ID.
 *
 * Sends 403 { error: "product_access_denied" } and returns **false** when the
 * IDs do not match. Returns **true** when the request is allowed.
 *
 * Usage (always early-return on false):
 *   if (!assertProductAccess(productId, res)) return;
 *
 * Guarantees:
 *   - Never reveals the name, status, or existence of another product.
 *   - Never trusts a productId that came only from the UI without being
 *     compared against the server-side configuration.
 *   - No role (including admin) bypasses this check.
 */
export function assertProductAccess(productId: string, res: Response): boolean {
  let configured: string;
  try {
    configured = getConfiguredProductId();
  } catch {
    res
      .status(500)
      .json({ error: "internal_error", message: "Product configuration error." });
    return false;
  }

  if (productId !== configured) {
    res.status(403).json({ error: "product_access_denied" });
    return false;
  }

  return true;
}
