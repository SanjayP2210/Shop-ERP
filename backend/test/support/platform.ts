import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { type Row, Session, TestDatabase, databaseUrl, withServer } from "./database.ts";
import { next } from "./fixtures.ts";

/** Signed in to PostgreSQL as a restricted login, not as a superuser that takes a role. */
export class Login {
  readonly name: string;
  private readonly pool: pg.Pool;

  constructor(database: string, name: string, password: string) {
    this.name = name;
    const url = new URL(databaseUrl(database));
    url.username = name;
    url.password = password;
    this.pool = new pg.Pool({ connectionString: url.toString(), max: 5 });
  }

  /** One transaction. The tenant setting is what each role can choose freely. */
  async run<T>(
    tenantId: string | null,
    work: (session: Session) => Promise<T>,
    isolation = "READ COMMITTED",
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
      if (tenantId) await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const result = await work(new Session(client));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  end = (): Promise<void> => this.pool.end();
}

/** A migrated database with a login for the platform and one for the application, as on a server. */
export class PlatformDatabase {
  readonly db: TestDatabase;
  readonly platform: Login;
  readonly api: Login;
  administratorId = "";

  private constructor(db: TestDatabase, password: string) {
    this.db = db;
    this.platform = new Login(db.name, `${db.name}_platform`, password);
    this.api = new Login(db.name, `${db.name}_api`, password);
  }

  static async create(): Promise<PlatformDatabase> {
    const password = randomUUID();
    const created = new PlatformDatabase(await TestDatabase.create(), password);
    await withServer(async (client) => {
      for (const [login, group] of [
        [created.platform, "shop_erp_platform"],
        [created.api, "shop_erp_app"],
      ] as const) {
        await client.query(`CREATE ROLE ${login.name} LOGIN PASSWORD '${password}' IN ROLE ${group}`);
      }
    });
    created.administratorId = await created.platform.run(null, (s) =>
      s.insert("platform_administrators", {
        name: "Operator",
        email: "operator@example.test",
        updated_at: new Date(),
      }),
    );
    return created;
  }

  async drop(): Promise<void> {
    await this.platform.end();
    await this.api.end();
    await this.db.drop();
    await withServer((client) => client.query(`DROP ROLE ${this.platform.name}, ${this.api.name}`));
  }

  /** As the superuser of the test server, to look at or prepare what no restricted role may. */
  sql = async <T extends Row = Row>(text: string, values: unknown[] = []): Promise<T[]> =>
    (await this.db.pool.query<T>(text, values)).rows;
}

export const newHash = (): string => createHash("sha256").update(randomBytes(32)).digest("hex");

/** A business that the platform prepared and no owner has activated. */
export interface Prepared {
  tenantId: string;
  roleId: string;
  userId: string;
  invitationId: string;
  tokenHash: string;
}

export const addUser = (s: Session): Promise<string> =>
  s.insert("users", { name: "New Owner", email: `${next("owner")}@example.test`, updated_at: new Date() });

export const addMember = (s: Session, p: Pick<Prepared, "tenantId" | "roleId">, userId: string, values: Row = {}) =>
  s.insert("business_memberships", {
    tenant_id: p.tenantId,
    user_id: userId,
    role_id: p.roleId,
    updated_at: new Date(),
    ...values,
  });

/** Lets PostgreSQL calculate the expiry, because its clock decides. */
export async function invite(
  s: Session,
  on: PlatformDatabase,
  p: Pick<Prepared, "tenantId">,
  userId: string,
  { lifetime = "24 hours", delivery = "EMAIL", tokenHash = newHash(), ...values }: Row = {},
): Promise<{ invitationId: string; tokenHash: string }> {
  const [clock] = await s.query("SELECT clock_timestamp() + $1::interval AS expires_at", [lifetime]);
  const invitationId = await s.insert("owner_invitations", {
    business_id: p.tenantId,
    user_id: userId,
    token_hash: tokenHash,
    delivery,
    expires_at: clock!.expires_at,
    created_by_id: on.administratorId,
    ...values,
  });
  return { invitationId, tokenHash: tokenHash as string };
}

/** What the platform will do to create a business, with the rights of its login only. */
export async function prepareBusiness(on: PlatformDatabase): Promise<Prepared> {
  const tenantId = randomUUID();
  return on.platform.run(tenantId, async (s) => {
    const updated_at = new Date();
    const t = { tenant_id: tenantId, updated_at };
    await s.insert("businesses", {
      id: tenantId,
      code: next("PLAT"),
      name: "Prepared",
      timezone: "Asia/Kolkata",
      currency: "INR",
      first_activated_at: null,
      updated_at,
    });
    const roleId = await s.insert("roles", { ...t, code: "BUSINESS_OWNER", name: "Owner" });
    const cash = await s.insert("payment_methods", { ...t, name: "Cash", kind: "CASH" });
    const drawer = await s.insert("financial_accounts", { ...t, name: "Cash", kind: "CASH" });
    await s.insert("payment_method_accounts", { ...t, payment_method_id: cash, financial_account_id: drawer });
    await s.insert("expense_categories", { ...t, name: "Rent" });
    const userId = await addUser(s);
    await addMember(s, { tenantId, roleId }, userId);
    const invitation = await invite(s, on, { tenantId }, userId);
    await s.insert("audit_logs", {
      tenant_id: tenantId,
      action: "platform.business.create",
      entity_type: "business",
      entity_id: tenantId,
    });
    await s.insert("platform_audit_logs", {
      actor_type: "ADMINISTRATOR",
      administrator_id: on.administratorId,
      action: "platform.business.create",
      entity_type: "business",
      entity_id: tenantId,
      business_id: tenantId,
      outcome: "SUCCESS",
    });
    return { tenantId, roleId, userId, ...invitation };
  });
}

export const HASH = "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ$dGVzdC1vbmx5";

/**
 * Redeems an invitation in the documented steps ("Redemption and first activation" in the database design), with the
 * rights of the application. The endpoint comes with R-E. Fails with "refused" where the application has to refuse.
 */
export async function redeem(s: Session, tokenHash: string, beforeActivation = () => Promise.resolve()): Promise<void> {
  const [found] = await s.query("SELECT business_id FROM owner_invitations WHERE token_hash = $1", [tokenHash]);
  if (!found) throw new Error("refused");
  await s.query("SELECT 1 FROM businesses WHERE id = $1 FOR NO KEY UPDATE", [found.business_id]);
  await s.query("SELECT set_config('app.tenant_id', $1, true)", [found.business_id]);
  const [live] = await s.query(
    `
    SELECT i.id, i.user_id FROM owner_invitations i
    JOIN businesses b ON b.id = i.business_id
    JOIN users u ON u.id = i.user_id
    JOIN business_memberships m ON m.tenant_id = i.business_id AND m.user_id = i.user_id
    JOIN roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE i.token_hash = $1 AND i.consumed_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > clock_timestamp()
      AND b.first_activated_at IS NULL AND b.status = 'ACTIVE' AND u.status = 'ACTIVE'
      AND m.status = 'ACTIVE' AND m.disabled_by_platform_at IS NULL AND r.code = 'BUSINESS_OWNER'
      AND NOT EXISTS (SELECT FROM user_credentials c WHERE c.user_id = u.id)`,
    [tokenHash],
  );
  if (!live) throw new Error("refused");
  await s.query("INSERT INTO user_credentials (user_id, password_hash, updated_at) VALUES ($1, $2, now())", [
    live.user_id,
    HASH,
  ]);
  await s.query("UPDATE owner_invitations SET consumed_at = clock_timestamp() WHERE id = $1", [live.id]);
  await beforeActivation();
  const activated = await s.query(
    "UPDATE businesses SET first_activated_at = clock_timestamp() WHERE id = $1 AND first_activated_at IS NULL RETURNING id",
    [found.business_id],
  );
  if (activated.length !== 1) throw new Error("refused");
}
