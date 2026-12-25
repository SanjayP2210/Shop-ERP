import { describe, expect, it } from "@jest/globals";
import { Prisma } from "../generated/prisma/client.ts";
import { isLockConflict } from "./lock-conflict.ts";

const error = (code: string, originalCode?: string) =>
  new Prisma.PrismaClientKnownRequestError("Failed", {
    code,
    clientVersion: "test",
    meta: originalCode ? { driverAdapterError: { cause: { originalCode } } } : undefined,
  });

describe("isLockConflict", () => {
  it.each([
    ["a deadlock in a query of Prisma", error("P2034"), "deadlock"],
    ["a deadlock in a raw query", error("P2010", "40P01"), "deadlock"],
    ["a lock that took too long", error("P2010", "55P03"), "timeout"],
    ["a duplicate", error("P2002", "23505"), undefined],
    ["an error without details", error("P2010"), undefined],
    ["any other error", new Error("40P01"), undefined],
    ["nothing", undefined, undefined],
  ])("recognizes %s", (_what, thrown, expected) => {
    expect(isLockConflict(thrown)).toBe(expected);
  });
});
