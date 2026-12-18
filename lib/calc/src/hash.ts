import { createHash } from "node:crypto";

/**
 * Canonical JSON: keys sorted recursively, no whitespace, deterministic ordering.
 * Used to compute reproducible SHA-256 hashes of engine inputs/outputs.
 */
export const canonicalJson = (value: unknown): string => {
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Non-finite number cannot be serialized canonically");
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o).sort();
    return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(o[k])).join(",") + "}";
  }
  if (value === undefined) return "null";
  throw new Error(`Cannot serialize value of type ${typeof value}`);
};

export const sha256Hex = (s: string): string =>
  createHash("sha256").update(s, "utf8").digest("hex");

export const hashObject = (v: unknown): string => sha256Hex(canonicalJson(v));
