import { after, before, describe, it } from "node:test";
import { type Row, assertRejected } from "./support/database.ts";
import { HASH, PlatformDatabase, newHash } from "./support/platform.ts";

describe("tables for the sign-in of administrators", () => {
  let on: PlatformDatabase;
  before(async () => { on = await PlatformDatabase.create(); });
  after(() => on?.drop());

  const link = (lifetime: string, values: Row = {}) => on.platform.run(null, async (s) => {
    await s.query("DELETE FROM platform_setup_tokens");
    const row: Row = { administrator_id: on.administratorId, token_hash: newHash(), purpose: "CREATE", ...values };
    const columns = Object.keys(row);
    await s.query(
      `INSERT INTO platform_setup_tokens (${columns.join(", ")}, expires_at)
       VALUES (${columns.map((_, i) => `$${i + 2}`).join(", ")}, clock_timestamp() + $1::interval)`,
      [lifetime, ...Object.values(row)]);
  });

  it("keeps a setup link for at most 30 minutes, whatever creation time is claimed", async () => {
    await link("30 minutes");
    await assertRejected(link("31 minutes"), /platform_setup_tokens_expiry_check/);
    await assertRejected(link("2 hours", { created_at: new Date(Date.now() + 7_200_000) }), /platform_setup_tokens_expiry_check/);
    await assertRejected(link("0 minutes"), /platform_setup_tokens_expiry_check/);
  });

  it("keeps one link per administrator", async () => {
    await link("10 minutes");
    await assertRejected(on.platform.run(null, (s) => s.query(
      `INSERT INTO platform_setup_tokens (administrator_id, token_hash, purpose, expires_at)
       VALUES ($1, $2, 'RESET', clock_timestamp() + interval '5 minutes')`, [on.administratorId, newHash()])), /platform_setup_tokens_pkey/);
  });

  it("stores hashes only", async () => {
    const credential = (password_hash: string) => on.platform.run(null, (s) => s.query(
      "INSERT INTO platform_credentials (administrator_id, password_hash, updated_at) VALUES ($1, $2, now())",
      [on.administratorId, password_hash]));
    await assertRejected(credential("a password in plain text"), /platform_credentials_password_hash_check/);
    await assertRejected(link("5 minutes", { token_hash: "x".repeat(43) }), /platform_setup_tokens_token_hash_check/);
    await credential(HASH);
    const session = await on.platform.run(null, (s) => s.insert("platform_sessions", {
      administrator_id: on.administratorId, expires_at: new Date(), idle_expires_at: new Date(),
    }));
    await assertRejected(on.platform.run(null, (s) => s.insert("platform_refresh_tokens", { session_id: session, token_hash: "y".repeat(43) })),
      /platform_refresh_tokens_token_hash_check/);
  });
});
