import { randomUUID } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { hash } from "@node-rs/argon2";
import request from "supertest";
import type { TestDatabase } from "./database.ts";
import { next } from "./fixtures.ts";

export const PASSWORD = "correct horse battery";
const passwordHash = hash(PASSWORD, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });

export interface Account {
  id: string;
  email: string;
  phone: string;
}

let counter = 0;

/** A user who can sign in with {@link PASSWORD}, without any business. */
export async function createAccount(db: TestDatabase): Promise<Account> {
  const account = {
    id: randomUUID(),
    email: `${next("person")}@example.test`,
    phone: `+9198${String(++counter).padStart(8, "0")}`,
  };
  await db.pool.query(
    "INSERT INTO users (id, name, email, phone, updated_at) VALUES ($1, 'Test Person', $2, $3, now())",
    [account.id, account.email, account.phone],
  );
  await db.pool.query("INSERT INTO user_credentials (user_id, password_hash, updated_at) VALUES ($1, $2, now())", [
    account.id,
    await passwordHash,
  ]);
  return account;
}

/** Adds a user to a business, with a role that has exactly these permissions. */
export async function joinBusiness(
  db: TestDatabase,
  userId: string,
  tenantId: string,
  role = "STAFF",
  permissions: string[] = [],
): Promise<{ roleId: string }> {
  const { rows } = await db.pool.query<{ id: string }>(
    `INSERT INTO roles (id, tenant_id, code, name, updated_at) VALUES ($1, $2, $3, $3, now())
     ON CONFLICT (tenant_id, code) DO UPDATE SET updated_at = now() RETURNING id`,
    [randomUUID(), tenantId, role],
  );
  const roleId = rows[0]!.id;
  for (const code of permissions) {
    await db.pool.query("INSERT INTO permissions (id, code) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
      randomUUID(),
      code,
    ]);
    await db.pool.query(
      `INSERT INTO role_permissions (id, tenant_id, role_id, permission_id)
       SELECT $1, $2, $3, id FROM permissions WHERE code = $4 ON CONFLICT DO NOTHING`,
      [randomUUID(), tenantId, roleId, code],
    );
  }
  await db.pool.query(
    "INSERT INTO business_memberships (id, tenant_id, user_id, role_id, updated_at) VALUES ($1, $2, $3, $4, now())",
    [randomUUID(), tenantId, userId, roleId],
  );
  return { roleId };
}

/** One browser: it keeps cookies and has its own address. The application must run with TRUST_PROXY_HOPS=1. */
export class Browser {
  readonly http: ReturnType<typeof request.agent>;
  accessToken = "";

  constructor(app: NestExpressApplication) {
    const n = ++counter;
    this.http = request
      .agent(app.getHttpServer())
      .set("X-Forwarded-For", `10.${n >> 16}.${(n >> 8) & 255}.${n & 255}`)
      .set("X-CSRF-Protection", "1");
  }

  async login(identifier: string, password = PASSWORD): Promise<request.Response> {
    const response = await this.http.post("/api/v1/auth/login").send({ identifier, password });
    this.accessToken = response.body.data?.accessToken ?? "";
    return response;
  }

  async refresh(): Promise<request.Response> {
    const response = await this.http.post("/api/v1/auth/refresh");
    this.accessToken = response.body.data?.accessToken ?? this.accessToken;
    return response;
  }

  async select(businessId: string): Promise<request.Response> {
    const response = await this.post("/api/v1/auth/select-business", { businessId });
    this.accessToken = response.body.data?.accessToken ?? this.accessToken;
    return response;
  }

  get(path: string): request.Test {
    return this.http.get(path).set("Authorization", `Bearer ${this.accessToken}`);
  }

  put(path: string, body: object = {}): request.Test {
    return this.http.put(path).set("Authorization", `Bearer ${this.accessToken}`).send(body);
  }

  patch(path: string, body: object = {}): request.Test {
    return this.http.patch(path).set("Authorization", `Bearer ${this.accessToken}`).send(body);
  }

  delete(path: string): request.Test {
    return this.http.delete(path).set("Authorization", `Bearer ${this.accessToken}`);
  }

  post(path: string, body: object = {}): request.Test {
    return this.http.post(path).set("Authorization", `Bearer ${this.accessToken}`).send(body);
  }
}

/** The refresh token a response sets, as a Cookie header value. */
export function refreshCookie(response: request.Response): string {
  const [cookie] = (response.headers["set-cookie"] ?? []) as unknown as string[];
  return cookie?.split(";", 1)[0] ?? "";
}
