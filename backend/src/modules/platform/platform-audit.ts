import type { Prisma } from "../../generated/prisma/client.ts";
import type { PlatformClient } from "./platform-database.ts";

/** Who acted. Neither, if nobody was identified, for example at a failed sign-in. */
export type PlatformActor = { administratorId: string } | { operatorName: string } | null;

export interface PlatformAuditEntry {
  actor: PlatformActor;
  action: `platform.${string}.${string}`;
  outcome?: "SUCCESS" | "FAILURE" | "DENIED";
  /** The administrator concerned, who may be another than the one who acted. */
  subjectId?: string;
  reason?: string;
  /** Only the values that changed. Never a password, token, link or hash, and never what was typed at sign-in. */
  before?: Prisma.InputJsonObject;
  after?: Prisma.InputJsonObject;
  requestId?: string;
}

/**
 * Writes the append-only audit trail of the platform.
 *
 * @param tx The transaction of the change, so that neither is saved without the other. A refusal has no change: it is
 * written in a transaction that commits.
 */
export async function recordPlatformAudit(
  tx: Pick<PlatformClient, "platformAuditLog">,
  { actor, subjectId, outcome = "SUCCESS", ...entry }: PlatformAuditEntry,
): Promise<void> {
  const actorType = actor === null ? "ANONYMOUS" : "administratorId" in actor ? "ADMINISTRATOR" : "OPERATOR";
  await tx.platformAuditLog.create({
    data: { ...entry, ...actor, actorType, outcome, entityType: "platform_administrator", entityId: subjectId },
    select: { id: true },
  });
}
