import { randomUUID } from "node:crypto";

export const DEMO_USERNAME = "demo-operador";
export const DEMO_PASSWORD = "demo-brey-2026";

type DemoSession = {
  id: string;
  email: string;
  role: "admin";
  isActive: true;
};

const sessions = new Map<string, DemoSession>();

export function createDemoSession(username: unknown, password: unknown): string | null {
  if (username !== DEMO_USERNAME || password !== DEMO_PASSWORD) return null;
  const token = randomUUID();
  sessions.set(token, {
    id: "demo-operator",
    email: "demo-operador@brey.test",
    role: "admin",
    isActive: true,
  });
  return token;
}

export function getDemoSession(token: string | undefined): DemoSession | null {
  if (!token) return null;
  return sessions.get(token) ?? null;
}
