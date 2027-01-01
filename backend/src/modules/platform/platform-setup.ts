import type { PrismaClient } from "../../generated/prisma/client.ts";
import { createToken, hashToken } from "../auth/tokens.ts";
import { recordPlatformAudit } from "./platform-audit.ts";
import { PLATFORM_TRANSACTION, type PlatformClient } from "./platform-database.ts";
import { lockAdministrator } from "./platform-lock.ts";

// What the server commands do (scripts/platform-admin.ts). Nobody can sign in before the first administrator exists,
// so this one, and anybody who has lost the password, gets a link from somebody with access to the server. No command
// ever handles a password: the person chooses it on the page that the link opens.

/** The command was understood and refused. Nothing was changed. */
export class SetupRefused extends Error {}

export interface Operator {
  /** Who runs the command, as they typed it. The command cannot check it. */
  operator: string;
}

export interface SetupLink {
  name: string;
  email: string;
  /** Shown once. Only its hash is stored. */
  token: string;
}

/** Commands that decide by counting administrators wait for each other. */
const lockAll = (tx: PlatformClient) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('platform_administrators', 0))`;

/**
 * Creates the first administrator of an installation. Repeating it for the same address replaces a link that was
 * lost. Once anybody has completed a setup it is refused, and {@link replaceAdministrator} is the way.
 */
export async function createFirstAdministrator(
  client: PrismaClient,
  { email, name, operator }: Operator & { email: string; name: string },
): Promise<SetupLink> {
  const refusal = await client.$transaction(async (tx) => {
    await lockAll(tx);
    // The rows as well, before they are read: a setup that is being completed at this moment must not be undone.
    await tx.$executeRaw`SELECT 1 FROM platform_administrators ORDER BY id FOR NO KEY UPDATE`;
    const others = await tx.platformAdministrator.findMany({
      where: { OR: [{ setupCompletedAt: { not: null } }, { status: "PENDING" }, { email }] },
      select: { id: true, email: true, name: true, status: true, setupCompletedAt: true },
    });
    const actor = { operatorName: operator };
    const refuse = async (reason: string) => {
      await recordPlatformAudit(tx, { actor, action: "platform.bootstrap.refused", outcome: "DENIED", reason });
      return new SetupRefused(reason);
    };
    if (others.some(({ setupCompletedAt }) => setupCompletedAt !== null)) {
      return refuse("This installation has an administrator already. Use platform:recover-admin");
    }
    const pending = others.find(({ status }) => status === "PENDING");
    if (pending && pending.email !== email) {
      return refuse(`${pending.email} has not finished the setup. If that address is wrong, cancel it first`);
    }
    const existing = pending ?? others[0];
    const id = existing?.id ?? (await createPending(tx, { email, name }));
    await tx.platformAdministrator.update({ where: { id }, data: { status: "PENDING", name }, select: { id: true } });
    const token = await replaceLink(tx, id, "CREATE");
    const action = existing ? "platform.bootstrap.reissue" : "platform.bootstrap.create";
    await recordPlatformAudit(tx, { actor, action, subjectId: id, after: { name, email } });
    return { name, email, token };
  }, PLATFORM_TRANSACTION);
  // Thrown only now, so that the record of the refusal is saved.
  if (refusal instanceof SetupRefused) throw refusal;
  return refusal;
}

/** Takes the password away, ends every session and gives a link for a new one. Also for a disabled administrator. */
export async function resetAdministrator(
  client: PrismaClient,
  { email, operator, reason }: Operator & { email: string; reason: string },
): Promise<SetupLink> {
  return client.$transaction(async (tx) => {
    const { id, name, before } = await take(tx, email);
    await tx.platformAdministrator.update({ where: { id }, data: { status: "PENDING" }, select: { id: true } });
    const token = await replaceLink(tx, id, "RESET");
    await recordPlatformAudit(tx, {
      actor: { operatorName: operator },
      action: "platform.recovery.reset",
      subjectId: id,
      reason,
      before,
      after: { status: "PENDING" },
    });
    return { name, email, token };
  }, PLATFORM_TRANSACTION);
}

/** Creates one more administrator, for when nobody who can sign in is left. The others stay as they are. */
export async function replaceAdministrator(
  client: PrismaClient,
  { email, name, operator, reason }: Operator & { email: string; name: string; reason: string },
): Promise<SetupLink> {
  return client.$transaction(async (tx) => {
    await lockAll(tx);
    if (await tx.platformAdministrator.findUnique({ where: { email }, select: { id: true } })) {
      throw new SetupRefused(`${email} is an administrator already. Leave out --new to reset the password`);
    }
    if (
      !(await tx.platformAdministrator.findFirst({ where: { setupCompletedAt: { not: null } }, select: { id: true } }))
    ) {
      throw new SetupRefused("This installation has no administrator yet. Use platform:bootstrap-admin");
    }
    const id = await createPending(tx, { email, name });
    const token = await replaceLink(tx, id, "CREATE");
    await recordPlatformAudit(tx, {
      actor: { operatorName: operator },
      action: "platform.recovery.create",
      subjectId: id,
      reason,
      after: { name, email },
    });
    return { name, email, token };
  }, PLATFORM_TRANSACTION);
}

/** Closes an account that nobody has set up, for example because of a mistyped address. Its link stops working. */
export async function cancelPendingAdministrator(
  client: PrismaClient,
  { email, operator, reason }: Operator & { email: string; reason: string },
): Promise<void> {
  await client.$transaction(async (tx) => {
    const { id, before } = await take(tx, email, "PENDING");
    await tx.platformAdministrator.update({ where: { id }, data: { status: "INACTIVE" }, select: { id: true } });
    await recordPlatformAudit(tx, {
      actor: { operatorName: operator },
      action: "platform.recovery.cancel",
      subjectId: id,
      reason,
      before,
      after: { status: "INACTIVE" },
    });
  }, PLATFORM_TRANSACTION);
}

/** Locks an administrator, and removes everything that gives access: password, link and sessions. */
async function take(tx: PlatformClient, email: string, required?: "PENDING") {
  const found = await tx.platformAdministrator.findUnique({ where: { email }, select: { id: true, name: true } });
  const status = found && (await lockAdministrator(tx, found.id));
  if (!found || !status) throw new SetupRefused(`There is no administrator with the address ${email}`);
  if (required && status !== required) {
    throw new SetupRefused(`${email} is not waiting for a setup, so there is nothing to cancel`);
  }
  const { id: administratorId, name } = found;
  await tx.platformSetupToken.deleteMany({ where: { administratorId } });
  await tx.platformCredential.deleteMany({ where: { administratorId } });
  await tx.platformSession.updateMany({ where: { administratorId, revokedAt: null }, data: { revokedAt: new Date() } });
  return { id: administratorId, name, before: { status } };
}

async function createPending(tx: PlatformClient, { email, name }: { email: string; name: string }): Promise<string> {
  const { id } = await tx.platformAdministrator.create({ data: { email, name }, select: { id: true } });
  return id;
}

/** The one link of an administrator, for 30 minutes by the clock of the database, which also enforces the limit. */
async function replaceLink(tx: PlatformClient, id: string, purpose: "CREATE" | "RESET"): Promise<string> {
  const token = createToken();
  await lockAdministrator(tx, id);
  await tx.platformSetupToken.deleteMany({ where: { administratorId: id } });
  await tx.$executeRaw`
    INSERT INTO platform_setup_tokens (administrator_id, token_hash, purpose, expires_at)
    VALUES (${id}::uuid, ${hashToken(token)}, ${purpose}::"PlatformSetupPurpose", clock_timestamp() + interval '30 minutes')`;
  return token;
}
