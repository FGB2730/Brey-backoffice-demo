import { db, products } from "@workspace/db";
import { eq } from "drizzle-orm";

export const getProductByExternalId = async (externalId: string) => {
  const rows = await db.select().from(products).where(eq(products.externalId, externalId)).limit(1);
  return rows[0] ?? null;
};

export const getProductById = async (id: string) => {
  const rows = await db.select().from(products).where(eq(products.id, id)).limit(1);
  return rows[0] ?? null;
};

export const upsertProduct = async (params: {
  externalId: string;
  name: string;
  feeRateAnnual?: string;
  feeBasisDays?: number;
  activeFrom: string;
}) => {
  const existing = await getProductByExternalId(params.externalId);
  if (existing) return existing;
  const [row] = await db
    .insert(products)
    .values({
      externalId: params.externalId,
      name: params.name,
      feeRateAnnual: params.feeRateAnnual ?? "0.02",
      feeBasisDays: params.feeBasisDays ?? 252,
      activeFrom: params.activeFrom,
    })
    .returning();
  if (!row) throw new Error("failed to insert product");
  return row;
};
