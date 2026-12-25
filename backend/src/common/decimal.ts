import { Prisma } from "../generated/prisma/client.ts";

/**
 * Calculates money, costs and quantities exactly (ADR-004). The decimals of Prisma keep 20 digits, which
 * is less than a price times a quantity can have, so a calculation starts with {@link exact}.
 */
const Exact = Prisma.Decimal.clone({ precision: 80, rounding: Prisma.Decimal.ROUND_HALF_UP });

export type Decimal = Prisma.Decimal;

export const exact = (value: Decimal | string | number): Decimal => new Exact(value);

export const ZERO = exact(0);

export const sum = (values: readonly Decimal[]): Decimal => values.reduce((total, value) => total.plus(value), ZERO);

/** Half-up to the scale of money, NUMERIC(18,2). */
export const toMoney = (value: Decimal): Decimal => value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** Half-up to the scale of unit costs, NUMERIC(18,4). */
export const toUnitCost = (value: Decimal): Decimal => value.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);

/** Whether the value fits NUMERIC(18, scale). */
export const fits = (value: Decimal, scale: number): boolean => value.abs().lessThan(exact(10).pow(18 - scale));
