import type { PlatformAdministratorStatus } from "../../generated/prisma/client.ts";
import type { PlatformClient } from "./platform-database.ts";

const FREE_ATTEMPTS = 5;
const MAX_LOCK_MINUTES = 15;

/** How long sign-in stays locked after so many wrong passwords in a row: 1, 2, 4, 8 and then always 15 minutes. */
export const lockMinutes = (failedAttempts: number): number =>
  failedAttempts < FREE_ATTEMPTS ? 0 : Math.min(2 ** (failedAttempts - FREE_ATTEMPTS), MAX_LOCK_MINUTES);

/**
 * Locks an administrator until the transaction ends, and returns the status, or undefined if there is none.
 *
 * Everything that opens or ends a session, or changes a password, a setup link or the status, does this first, and
 * then reads what it checks. So of two at the same moment, the second one sees what the first one did: a sign-in with
 * an old password cannot open a session after the password was changed. It is `FOR NO KEY UPDATE`, because foreign
 * keys to the row must not wait for it.
 */
export async function lockAdministrator(
  tx: Pick<PlatformClient, "$queryRaw">,
  id: string,
): Promise<PlatformAdministratorStatus | undefined> {
  const [row] = await tx.$queryRaw<{ status: PlatformAdministratorStatus }[]>`
    SELECT status::text AS status FROM platform_administrators WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  return row?.status;
}
