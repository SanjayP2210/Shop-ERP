import { Prisma } from "../generated/prisma/client.ts";

const DEADLOCK = ["40P01", "40001"];
const LOCK_TIMEOUT = "55P03";

/**
 * Whether PostgreSQL ended the transaction because of the locks of others. Prisma has a code of its own
 * for a deadlock, but not in a raw query, and none for a lock that took too long.
 */
export function isLockConflict(error: unknown): "deadlock" | "timeout" | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return undefined;
  if (error.code === "P2034") return "deadlock";
  // The code comes from the driver adapter, and Prisma does not type it.
  const meta = error.meta as { driverAdapterError?: { cause?: { originalCode?: string } } } | undefined;
  const code = meta?.driverAdapterError?.cause?.originalCode ?? "";
  if (DEADLOCK.includes(code)) return "deadlock";
  return code === LOCK_TIMEOUT ? "timeout" : undefined;
}
