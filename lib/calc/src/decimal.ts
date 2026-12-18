import Decimal from "decimal.js";

// Global precision & rounding policy for the calculation engine.
// HALF_EVEN ("banker's rounding") to minimize bias across many small roundings.
Decimal.set({
  precision: 40,
  rounding: Decimal.ROUND_HALF_EVEN,
  toExpNeg: -20,
  toExpPos: 40,
});

export { Decimal };

export type DecimalInput = string | number | Decimal;

export const D = (v: DecimalInput): Decimal => new Decimal(v);
export const ZERO = new Decimal(0);
export const ONE = new Decimal(1);

// Money in BRL is stored at 2 decimal places; HALF_EVEN.
export const toMoney = (v: DecimalInput): string =>
  D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_EVEN).toFixed(2);

// Cota at 8 decimal places (configurable per product, fixed at 8 for Phase 1).
export const toCota = (v: DecimalInput): string =>
  D(v).toDecimalPlaces(8, Decimal.ROUND_HALF_EVEN).toFixed(8);

// Units at 8 decimal places.
export const toUnits = (v: DecimalInput): string =>
  D(v).toDecimalPlaces(8, Decimal.ROUND_HALF_EVEN).toFixed(8);

// Quantity at 8 decimal places.
export const toQty = (v: DecimalInput): string =>
  D(v).toDecimalPlaces(8, Decimal.ROUND_HALF_EVEN).toFixed(8);

// Pass-through normalizer for arbitrary decimals: returns fixed-precision
// canonical string (no scientific notation).
export const toDecimalString = (v: DecimalInput, dp = 8): string =>
  D(v).toDecimalPlaces(dp, Decimal.ROUND_HALF_EVEN).toFixed(dp);

export const sumD = (xs: DecimalInput[]): Decimal =>
  xs.reduce<Decimal>((a, b) => a.plus(D(b)), ZERO);
