import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

export const TEMPLATE_DATABASE = "shop_erp_test_template";

try {
  process.loadEnvFile();
} catch {
  // No .env file: variables come from the environment.
}

export function databaseUrl(name?: string): string {
  const value = process.env.TEST_DATABASE_URL;
  if (!value) throw new Error("Set TEST_DATABASE_URL to a disposable PostgreSQL server (see .env.example).");
  const url = new URL(value);
  if (name) url.pathname = `/${name}`;
  return url.toString();
}

export async function withServer(work: (client: pg.Client) => Promise<unknown>): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

export type Row = Record<string, unknown>;

/** Runs statements as the restricted application role inside one transaction. */
export class Session {
  private readonly client: pg.PoolClient;

  constructor(client: pg.PoolClient) {
    this.client = client;
  }

  async query<T extends Row = Row>(sql: string, values: unknown[] = []): Promise<T[]> {
    return (await this.client.query<T>(sql, values)).rows;
  }

  /** Inserts a row with a generated ID and returns the ID. */
  async insert(table: string, values: Row): Promise<string> {
    const row: Row = { id: randomUUID(), ...values };
    const columns = Object.keys(row);
    await this.query(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(row),
    );
    return row.id as string;
  }

  async update(table: string, id: string, values: Row): Promise<void> {
    const columns = Object.keys(values);
    const rows = await this.query(
      `UPDATE ${table} SET ${columns.map((c, i) => `${c} = $${i + 2}`).join(", ")} WHERE id = $1 RETURNING id`,
      [id, ...Object.values(values)],
    );
    assert.equal(rows.length, 1, `expected to update one ${table} row`);
  }
}

export class TestDatabase {
  readonly name: string;
  readonly pool: pg.Pool;

  private constructor(name: string) {
    this.name = name;
    this.pool = new pg.Pool({ connectionString: databaseUrl(name), max: 5 });
  }

  static async create(): Promise<TestDatabase> {
    const name = `shop_erp_test_${randomUUID().replaceAll("-", "")}`;
    await withServer((client) => client.query(`CREATE DATABASE ${name} TEMPLATE ${TEMPLATE_DATABASE}`));
    return new TestDatabase(name);
  }

  async drop(): Promise<void> {
    await this.pool.end();
    await withServer((client) => client.query(`DROP DATABASE ${this.name} WITH (FORCE)`));
  }

  /** Inserts what the application role may not, as the superuser of the test server. Returns the ID. */
  async insert(table: "businesses" | "users", values: Row): Promise<string> {
    const client = await this.pool.connect();
    try {
      return await new Session(client).insert(table, values);
    } finally {
      client.release();
    }
  }

  /** One transaction as the application role, with the tenant set as the backend will set it. */
  async run<T>(tenantId: string | null, work: (session: Session) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE shop_erp_app");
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
}

/** Asserts that PostgreSQL rejected the work, by constraint name or message. */
export async function assertRejected(work: Promise<unknown>, expected: RegExp): Promise<void> {
  await assert.rejects(work, (error: unknown) => {
    assert.ok(error instanceof pg.DatabaseError, `not a database error: ${String(error)}`);
    assert.match(`${error.constraint ?? ""} ${error.message}`, expected);
    return true;
  });
}
