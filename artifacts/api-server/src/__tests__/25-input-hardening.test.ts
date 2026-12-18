import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import app from "../app";
import { truncateAll } from "./helpers";
import { installTestAuthResolver, seedOperator } from "./auth-helpers";

describe("25 — input hardening: CORS allowlist, body limit, ticker validation", () => {
  beforeEach(async () => {
    installTestAuthResolver();
    await truncateAll();
  });

  it("echoes an explicitly allowed-style origin in CORS headers", async () => {
    const res = await request(app)
      .get("/api/me")
      .set("Origin", "http://localhost:5173");
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
  });

  it("omits CORS headers for a disallowed origin", async () => {
    const res = await request(app)
      .get("/api/me")
      .set("Origin", "https://evil.example.com");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("rejects an oversized JSON body (413 payload_too_large)", async () => {
    const op = await seedOperator({ role: "admin" });
    const res = await request(app)
      .post("/api/prices")
      .set(op.authHeader)
      .send({
        ticker: "LFTS11",
        businessDate: "2025-01-02",
        closePrice: "1.00",
        junk: "x".repeat(200_000),
      });
    expect(res.status).toBe(413);
    expect(res.body.error).toBe("payload_too_large");
  });

  it("rejects malformed JSON (400 invalid_json)", async () => {
    const res = await request(app)
      .post("/api/prices")
      .set("Content-Type", "application/json")
      .send('{"ticker": "LFTS11",}');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_json");
  });

  it("rejects an invalid ticker on fetch-yahoo (400 invalid_ticker)", async () => {
    const op = await seedOperator({ role: "viewer" });
    const res = await request(app)
      .get("/api/prices/fetch-yahoo")
      .query({ ticker: "../etc/passwd" })
      .set(op.authHeader);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_ticker");
  });
});
