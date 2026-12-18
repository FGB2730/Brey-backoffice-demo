// Walk the Error.cause chain (set by drizzle/pg/etc.) and concatenate every
// message we find. Route-level regex checks must run against this string,
// not against `err.message` alone — otherwise lower-level details such as
// "violates foreign key constraint" (which live in the pg-driver cause)
// are invisible and the operator gets a generic 500 instead of a friendly
// 400/409.
export function collectErrorChain(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  let depth = 0;
  while (current && depth < 6) {
    if (current instanceof Error) {
      if (current.message) parts.push(current.message);
      current = (current as { cause?: unknown }).cause;
    } else {
      parts.push(String(current));
      current = null;
    }
    depth += 1;
  }
  return parts.join(" | ");
}
