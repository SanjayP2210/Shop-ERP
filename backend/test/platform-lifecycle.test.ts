import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { type Row, type Session, assertRejected } from "./support/database.ts";
import { type Shop, createShop } from "./support/fixtures.ts";
import { waitForLocks } from "./support/overlap.ts";
import {
  HASH, type Login, type Prepared, PlatformDatabase, addMember, addUser, invite, prepareBusiness, redeem,
} from "./support/platform.ts";

let on: PlatformDatabase;
before(async () => { on = await PlatformDatabase.create(); });
after(() => on?.drop());

const activate = (p: Prepared) => on.api.run(null, (s) => redeem(s, p.tokenHash));
const members = async (p: { tenantId: string }) => Object.fromEntries((await on.sql(
  "SELECT user_id, status || CASE WHEN disabled_by_platform_at IS NULL THEN '' ELSE ' marked' END AS state FROM business_memberships WHERE tenant_id = $1",
  [p.tenantId])).map((row) => [row.user_id, row.state]));
const givePassword = (userId: string) => on.api.run(null, (s) =>
  s.query("INSERT INTO user_credentials (user_id, password_hash, updated_at) VALUES ($1, $2, now())", [userId, HASH]));
const setBusiness = (login: Login, id: string, values: Row, tenant: string | null = id) =>
  login.run(tenant, (s) => s.update("businesses", id, values));

/** Runs `first` until just before its commit, starts `second`, which must wait for it, and lets `first` commit. */
async function overlap(
  first: (hold: () => Promise<void>) => Promise<unknown>, second: () => Promise<unknown>,
): Promise<PromiseSettledResult<unknown>[]> {
  let release!: () => void;
  let reached!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const isHeld = new Promise<void>((resolve) => (reached = resolve));
  const one = first(() => { reached(); return released; });
  await Promise.race([isHeld, one]);
  const two = second();
  two.catch(() => undefined);
  try {
    await waitForLocks(on.db, 1);
  } finally {
    release();
  }
  return Promise.allSettled([one, two]);
}
const outcome = (results: PromiseSettledResult<unknown>[]) => results.map((r) => r.status === "fulfilled" ? "done" : String(r.reason));

describe("suspension of a business", () => {
  let shop: Shop;
  before(async () => { shop = await createShop(on.db); });

  it("returns to the status before it, active or closed by the owner", async () => {
    for (const status of ["ACTIVE", "INACTIVE"]) {
      await setBusiness(on.api, shop.tenantId, { status });
      await setBusiness(on.platform, shop.tenantId, { status: "SUSPENDED", status_before_suspension: status }, null);
      const wrong = status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
      for (const login of [on.platform, on.api]) {
        await assertRejected(setBusiness(login, shop.tenantId, { status: wrong, status_before_suspension: null }), /returns to the status before it|only the platform/);
        await assertRejected(setBusiness(login, shop.tenantId, { status_before_suspension: wrong }), /cannot be changed/);
      }
      await assertRejected(setBusiness(on.platform, shop.tenantId, { status }), /status_before_suspension_check/);
      await setBusiness(on.platform, shop.tenantId, { status, status_before_suspension: null }, null);
    }
    await setBusiness(on.platform, shop.tenantId, { status: "ACTIVE" });
  });

  it("must record the right status", async () => {
    for (const recorded of [null, "INACTIVE", "SUSPENDED"]) {
      await assertRejected(
        setBusiness(on.platform, shop.tenantId, { status: "SUSPENDED", status_before_suspension: recorded }), /must record the status/);
    }
    await assertRejected(setBusiness(on.platform, shop.tenantId, { status_before_suspension: "ACTIVE" }), /cannot be changed/);
    await assertRejected(on.platform.run(null, (s) => s.insert("businesses", {
      code: "SUSP", name: "S", timezone: "Asia/Kolkata", currency: "INR", updated_at: new Date(),
      status: "SUSPENDED", status_before_suspension: "ACTIVE",
    })), /new business cannot be suspended/);
  });

  it("is neither set nor lifted by the application", async () => {
    const suspend = { status: "SUSPENDED", status_before_suspension: "ACTIVE" };
    await assertRejected(setBusiness(on.api, shop.tenantId, suspend), /only the platform/);
    await setBusiness(on.platform, shop.tenantId, suspend);
    await assertRejected(setBusiness(on.api, shop.tenantId, { status: "ACTIVE", status_before_suspension: null }), /only the platform/);
    // The application may still save something else, and closing and reopening works as before afterwards.
    await setBusiness(on.api, shop.tenantId, { phone: "9000000000" });
    await setBusiness(on.platform, shop.tenantId, { status: "ACTIVE", status_before_suspension: null });
    for (const status of ["INACTIVE", "ACTIVE"]) await setBusiness(on.api, shop.tenantId, { status });
  });

  it("happens once when two are attempted at the same moment", async () => {
    const suspend = (hold = () => Promise.resolve()) => on.platform.run(null, async (s) => {
      await s.update("businesses", shop.tenantId, { status: "SUSPENDED", status_before_suspension: "ACTIVE" });
      await hold();
    });
    const [first, second] = outcome(await overlap(suspend, () => suspend()));
    assert.equal(first, "done");
    // The second one is a suspension of a suspended business, which changes nothing.
    assert.equal(second, "done");
    const [row] = await on.sql("SELECT status, status_before_suspension AS before FROM businesses WHERE id = $1", [shop.tenantId]);
    assert.deepEqual(row, { status: "SUSPENDED", before: "ACTIVE" });
    await setBusiness(on.platform, shop.tenantId, { status: "ACTIVE", status_before_suspension: null });
  });

  it("knows no other status", () =>
    assertRejected(setBusiness(on.platform, shop.tenantId, { status: "CLOSED" }), /invalid input value for enum/));
});

describe("invitation", () => {
  it("lives at most 24 hours, or one hour for a manual link, from the time of the database", async () => {
    const p = await prepareBusiness(on);
    const again = (values: Row) => on.platform.run(null, async (s) => {
      await s.query("UPDATE owner_invitations SET revoked_at = now() WHERE business_id = $1 AND revoked_at IS NULL", [p.tenantId]);
      return invite(s, on, p, p.userId, values);
    });
    for (const values of [{ lifetime: "24 hours 1 minute" }, { lifetime: "61 minutes", delivery: "MANUAL" }, { lifetime: "-1 second" },
      // A creation time in the future does not extend it.
      { lifetime: "48 hours", created_at: new Date(Date.now() + 86_400_000) }]) {
      await assertRejected(again(values), /owner_invitations_expiry_check/);
    }
    await again({ lifetime: "1 hour", delivery: "MANUAL" });
    await assertRejected(again({ tokenHash: "the-token-itself" }), /token_hash_check/);
  });

  it("is refused for an account that got its password while the platform looked at an old state", async () => {
    const [p, elsewhere] = [await prepareBusiness(on), await prepareBusiness(on)];
    await on.platform.run(null, (s) => s.update("owner_invitations", p.invitationId, { revoked_at: new Date() }));
    for (const isolation of ["REPEATABLE READ", "SERIALIZABLE"]) {
      for (const add of [(s: Session) => addMember(s, p, elsewhere.userId), (s: Session) => invite(s, on, p, p.userId)]) {
        await assertRejected(on.platform.run(p.tenantId, async (s) => {
          await s.query("SELECT count(user_id) FROM user_credentials");
          await add(s);
        }, isolation), /READ COMMITTED/);
      }
    }
  });

  it("records the time of the database when it is used or revoked", async () => {
    const [used, revoked] = [await prepareBusiness(on), await prepareBusiness(on)];
    await on.api.run(null, (s) => s.update("owner_invitations", used.invitationId, { consumed_at: "2001-01-01" }));
    await on.platform.run(null, (s) => s.query("UPDATE owner_invitations SET revoked_at = '-infinity' WHERE id = $1", [revoked.invitationId]));
    const rows = await on.sql("SELECT coalesce(consumed_at, revoked_at) > now() - interval '1 minute' AS recent FROM owner_invitations WHERE id IN ($1, $2)",
      [used.invitationId, revoked.invitationId]);
    assert.deepEqual(rows, [{ recent: true }, { recent: true }]);
  });

  it("is not used in an activated business, even if the schema owner put it there", async () => {
    const shop = await createShop(on.db);
    const { invitationId } = await on.db.run(null, async (s) => {
      await s.query("RESET ROLE");
      return invite(s, on, shop, shop.userId);
    });
    await assertRejected(
      on.api.run(null, (s) => s.update("owner_invitations", invitationId, { consumed_at: new Date() })), /was activated by its owner/);
  });

  it("is the only live one of its business", async () => {
    const p = await prepareBusiness(on);
    const second = () => on.platform.run(null, (s) => invite(s, on, p, p.userId));
    await assertRejected(second(), /owner_invitations_live_key/);
    await on.platform.run(null, (s) => s.update("owner_invitations", p.invitationId, { revoked_at: new Date() }));
    await second();
  });

  it("never changes, and stays revoked", async () => {
    const p = await prepareBusiness(on);
    const other = await prepareBusiness(on);
    // The superuser of the test server passes every grant, so these are the triggers.
    for (const change of [`business_id = '${other.tenantId}', user_id = '${other.userId}'`, "token_hash = repeat('a', 64)",
      "expires_at = expires_at + interval '1 minute'", "created_at = now()", "delivery = 'MANUAL'"]) {
      await assertRejected(on.sql(`UPDATE owner_invitations SET ${change} WHERE id = $1`, [p.invitationId]), /cannot be edited/);
    }
    const mark = (login: Login, values: Row) => login.run(null, (s) => s.update("owner_invitations", p.invitationId, values));
    await mark(on.platform, { revoked_at: new Date() });
    for (const login of [on.platform, on.api]) {
      await assertRejected(mark(login, { revoked_at: null }), /stays so/);
      await assertRejected(mark(login, { revoked_at: new Date(0) }), /stays so/);
    }
    await assertRejected(mark(on.api, { consumed_at: new Date() }), /revoked or has expired|one_mark/);
    await assertRejected(mark(on.api, { revoked_at: null, consumed_at: new Date() }), /stays so/);
    await assert.rejects(activate(p), /refused/);
  });

  it("is not created used or revoked, by any role", async () => {
    const p = await prepareBusiness(on);
    await on.platform.run(null, (s) => s.update("owner_invitations", p.invitationId, { revoked_at: new Date() }));
    for (const mark of ["consumed_at", "revoked_at"]) {
      await assertRejected(on.platform.run(null, (s) => invite(s, on, p, p.userId, { [mark]: new Date() })), /neither used nor revoked/);
      await assertRejected(on.db.run(null, async (s) => {
        await s.query("RESET ROLE");
        await invite(s, on, p, p.userId, { [mark]: new Date() });
      }), /neither used nor revoked/);
    }
  });

  it("belongs to a member of the business, whose account has no password", async () => {
    const p = await prepareBusiness(on);
    await on.platform.run(null, (s) => s.update("owner_invitations", p.invitationId, { revoked_at: new Date() }));
    const stranger = await on.platform.run(null, addUser);
    await assertRejected(on.platform.run(null, (s) => invite(s, on, p, stranger)), /business_id_user_id_fkey/);
    await givePassword(p.userId);
    await assertRejected(on.platform.run(null, (s) => invite(s, on, p, p.userId)), /has a password/);
  });

  it("is refused for an activated business, whatever tenant is set", async () => {
    const shop = await createShop(on.db);
    for (const tenant of [null, shop.tenantId]) {
      await assertRejected(on.platform.run(tenant, (s) => invite(s, on, shop, shop.userId)), /was activated by its owner/);
    }
  });

  it("does not outlive its expiry, not even while waiting for the lock", async () => {
    const p = await prepareBusiness(on);
    await on.platform.run(null, (s) => s.update("owner_invitations", p.invitationId, { revoked_at: new Date() }));
    const short = await on.platform.run(null, (s) => invite(s, on, p, p.userId, { lifetime: "700 milliseconds" }));
    const results = await overlap(
      (hold) => on.platform.run(null, async (s) => {
        await s.query("SELECT 1 FROM businesses WHERE id = $1 FOR NO KEY UPDATE", [p.tenantId]);
        await hold();
        await s.query("SELECT pg_sleep(1)");
      }),
      () => on.api.run(null, (s) => redeem(s, short.tokenHash)));
    assert.deepEqual(outcome(results), ["done", "Error: refused"]);
    // The trigger decides in the same way for an application that does not check.
    await assertRejected(
      on.api.run(null, (s) => s.update("owner_invitations", short.invitationId, { consumed_at: new Date() })), /has expired/);
  });
});

describe("first activation", () => {
  it("works once, and ends the access of the platform", async () => {
    const p = await prepareBusiness(on);
    await activate(p);
    const [row] = await on.sql(`SELECT first_activated_at IS NOT NULL AS activated, consumed_at IS NOT NULL AS consumed
      FROM businesses b JOIN owner_invitations i ON i.business_id = b.id WHERE b.id = $1`, [p.tenantId]);
    assert.deepEqual(row, { activated: true, consumed: true });
    await assert.rejects(activate(p), /refused/); // Replay.
    await assertRejected(on.api.run(null, (s) => s.update("owner_invitations", p.invitationId, { consumed_at: null })), /stays so/);

    for (const tenant of [null, p.tenantId]) {
      await assertRejected(on.platform.run(tenant, async (s) => addMember(s, p, await addUser(s))), /was activated by its owner/);
    }
    const [seen] = await on.platform.run(p.tenantId, (s) => s.query("SELECT count(*)::int AS count FROM payment_methods"));
    assert.equal(seen!.count, 0);
  });

  it("is permanent for every role", async () => {
    const shop = await createShop(on.db);
    for (const value of [null, new Date()]) {
      await assertRejected(setBusiness(on.api, shop.tenantId, { first_activated_at: value }), /permanent/);
      await assertRejected(on.sql("UPDATE businesses SET first_activated_at = $1 WHERE id = $2", [value, shop.tenantId]), /permanent/);
    }
  });

  it("leaves only the redeemer as a member, also of those who have a password or a mark", async () => {
    const p = await prepareBusiness(on);
    const elsewhere = await prepareBusiness(on);
    const [plain, marked, password] = await on.platform.run(p.tenantId, async (s) => {
      const users = [await addUser(s), await addUser(s), elsewhere.userId];
      for (const user of users) await addMember(s, p, user);
      return users as [string, string, string];
    });
    await on.platform.run(null, (s) => s.query(
      "UPDATE business_memberships SET status = 'INACTIVE', disabled_by_platform_at = now() WHERE tenant_id = $1 AND user_id = $2",
      [p.tenantId, marked]));
    await activate(elsewhere); // Gets a password through another business.
    assert.equal((await members(p))[marked], "INACTIVE marked");
    await activate(p);
    assert.deepEqual(await members(p), { [p.userId]: "ACTIVE", [plain]: "INACTIVE", [marked]: "INACTIVE", [password]: "INACTIVE" });
    assert.deepEqual(await members(elsewhere), { [elsewhere.userId]: "ACTIVE" });
  });

  it("needs exactly one redeemed invitation, of an active owner, with the tenant set", async () => {
    const first = { first_activated_at: new Date() };
    const none = await prepareBusiness(on);
    await assertRejected(setBusiness(on.api, none.tenantId, first), /exactly one redeemed invitation, and has 0/);

    const two = await prepareBusiness(on);
    const consume = (id: string) => on.api.run(null, (s) => s.update("owner_invitations", id, { consumed_at: new Date() }));
    await consume(two.invitationId);
    await assertRejected(setBusiness(on.api, two.tenantId, first, null), /with its tenant set/);
    await on.api.run(two.tenantId, (s) => s.query("UPDATE business_memberships SET status = 'INACTIVE' WHERE tenant_id = $1", [two.tenantId]));
    await assertRejected(setBusiness(on.api, two.tenantId, first), /only by an active owner/);
    const second = await on.platform.run(two.tenantId, async (s) => {
      const user = await addUser(s);
      await addMember(s, two, user);
      return invite(s, on, two, user);
    });
    await consume(second.invitationId);
    await assertRejected(setBusiness(on.api, two.tenantId, first), /and has 2/);
  });

  it("needs the role of an owner, which is not any role", async () => {
    const p = await prepareBusiness(on);
    await on.api.run(p.tenantId, (s) => s.update("roles", p.roleId, { code: "STAFF" }));
    await on.api.run(null, (s) => s.update("owner_invitations", p.invitationId, { consumed_at: new Date() }));
    await assertRejected(setBusiness(on.api, p.tenantId, { first_activated_at: new Date() }), /only by an active owner/);
  });

  it("revokes an invitation that is still live, and records the time of the database", async () => {
    const p = await prepareBusiness(on);
    await on.api.run(null, (s) => s.update("owner_invitations", p.invitationId, { consumed_at: new Date() }));
    const second = await on.platform.run(p.tenantId, async (s) => {
      const user = await addUser(s);
      await addMember(s, p, user);
      return invite(s, on, p, user);
    });
    await setBusiness(on.api, p.tenantId, { first_activated_at: "2001-01-01" });
    const [row] = await on.sql(`SELECT i.revoked_at IS NOT NULL AS revoked, b.first_activated_at > now() - interval '1 minute' AS recent
      FROM owner_invitations i JOIN businesses b ON b.id = i.business_id WHERE i.id = $1`, [second.invitationId]);
    assert.deepEqual(row, { revoked: true, recent: true });
    await assert.rejects(on.api.run(null, (s) => redeem(s, second.tokenHash)), /refused/);
  });

  it("is refused in a transaction that could miss what was committed during its wait", async () => {
    const p = await prepareBusiness(on);
    for (const isolation of ["REPEATABLE READ", "SERIALIZABLE"]) {
      await assertRejected(on.api.run(null, (s) => redeem(s, p.tokenHash), isolation), /READ COMMITTED/);
    }
    await activate(p);
  });

  it("is refused while the business is suspended, and works after that", async () => {
    const p = await prepareBusiness(on);
    await setBusiness(on.platform, p.tenantId, { status: "SUSPENDED", status_before_suspension: "ACTIVE" });
    await assert.rejects(activate(p), /refused/);
    // The database refuses it too, for an application that does not check.
    await assertRejected(on.api.run(p.tenantId, async (s) => {
      await s.update("owner_invitations", p.invitationId, { consumed_at: new Date() });
      await s.update("businesses", p.tenantId, { first_activated_at: new Date() });
    }), /SUSPENDED business cannot be activated/);
    await setBusiness(on.platform, p.tenantId, { status: "ACTIVE", status_before_suspension: null });
    await activate(p);
  });

  it("happens once when an invitation is redeemed twice at the same moment", async () => {
    const p = await prepareBusiness(on);
    const results = await overlap((hold) => on.api.run(null, (s) => redeem(s, p.tokenHash, hold)), () => activate(p));
    assert.deepEqual(outcome(results), ["done", "Error: refused"]);
  });

  it("loses against a revocation that commits first, and wins against a later one", async () => {
    const first = await prepareBusiness(on);
    const revoke = (p: Prepared, hold = () => Promise.resolve()) => on.platform.run(null, async (s) => {
      await s.update("owner_invitations", p.invitationId, { revoked_at: new Date() });
      await hold();
    });
    const lost = await overlap((hold) => revoke(first, hold), () => activate(first));
    assert.equal(lost[0]!.status, "fulfilled");
    assert.match(outcome(lost)[1]!, /revoked or has expired|one_mark|refused/);
    const [untouched] = await on.sql("SELECT first_activated_at FROM businesses WHERE id = $1", [first.tenantId]);
    assert.equal(untouched!.first_activated_at, null);
    assert.deepEqual(await on.sql("SELECT 1 FROM user_credentials WHERE user_id = $1", [first.userId]), []);

    const later = await prepareBusiness(on);
    const won = outcome(await overlap((hold) => on.api.run(null, (s) => redeem(s, later.tokenHash, hold)), () => revoke(later)));
    assert.equal(won[0], "done");
    assert.match(won[1]!, /one_mark|stays so/);
  });

  // Each is held open across the activation, and the other way round.
  const inserts: [string, (s: Session, p: Prepared) => Promise<unknown>, RegExp][] = [
    ["membership", async (s, p) => addMember(s, p, await addUser(s)), /activated/],
    ["role", (s, p) => s.insert("roles", { tenant_id: p.tenantId, code: "SPY", name: "Spy", updated_at: new Date() }), /activated|row-level/],
    ["payment method", (s, p) => s.insert("payment_methods", { tenant_id: p.tenantId, name: "Spy", kind: "UPI", updated_at: new Date() }), /activated|row-level/],
    ["expense category", (s, p) => s.insert("expense_categories", { tenant_id: p.tenantId, name: "Spy", updated_at: new Date() }), /activated|row-level/],
    ["account", (s, p) => s.insert("financial_accounts", { tenant_id: p.tenantId, name: "Spy", kind: "BANK", updated_at: new Date() }), /activated|row-level/],
    ["permission of a role", async (s, p) => {
      const [permission] = await s.query("SELECT id FROM permissions WHERE code = 'test:race'");
      await s.insert("role_permissions", { tenant_id: p.tenantId, role_id: p.roleId, permission_id: permission!.id });
    }, /activated/],
    ["default account", async (s, p) => {
      const [ids] = await s.query(`SELECT m.id AS payment_method_id, a.id AS financial_account_id FROM payment_methods m, financial_accounts a
        WHERE m.name = 'Without account' AND a.kind = 'CASH'`);
      await s.insert("payment_method_accounts", { tenant_id: p.tenantId, ...ids, updated_at: new Date() });
    }, /activated/],
  ];
  before(() => on.sql("INSERT INTO permissions (id, code) VALUES (gen_random_uuid(), 'test:race')"));
  const prepareForRace = async () => {
    const p = await prepareBusiness(on);
    await on.platform.run(p.tenantId, (s) => s.insert("payment_methods", {
      tenant_id: p.tenantId, name: "Without account", kind: "CASH", updated_at: new Date(),
    }));
    return p;
  };
  for (const [name, insert, refusal] of inserts) {
    it(`waits for a ${name} that is being added, and refuses one that waits for it`, async () => {
      const added = await prepareForRace();
      const before = outcome(await overlap(
        (hold) => on.platform.run(added.tenantId, async (s) => { await insert(s, added); await hold(); }), () => activate(added)));
      assert.deepEqual(before, ["done", "done"]);
      const active = Object.entries(await members(added)).filter(([, state]) => state === "ACTIVE");
      assert.deepEqual(active, [[added.userId, "ACTIVE"]]);

      const late = await prepareForRace();
      const after = outcome(await overlap(
        (hold) => on.api.run(null, (s) => redeem(s, late.tokenHash, hold)),
        () => on.platform.run(late.tenantId, (s) => insert(s, late))));
      assert.equal(after[0], "done");
      assert.match(after[1]!, refusal);
    });
  }

  it("refuses an invitation that waits for it", async () => {
    const p = await prepareBusiness(on);
    const second = await on.platform.run(p.tenantId, async (s) => {
      const user = await addUser(s);
      await addMember(s, p, user);
      return user;
    });
    const results = outcome(await overlap(
      (hold) => on.api.run(null, (s) => redeem(s, p.tokenHash, hold)), () => on.platform.run(null, (s) => invite(s, on, p, second))));
    assert.equal(results[0], "done");
    assert.match(results[1]!, /was activated by its owner/);
  });

  it("refuses a platform insert with an old view of the business", async () => {
    const p = await prepareBusiness(on);
    await assertRejected(on.platform.run(p.tenantId, async (s) => {
      await s.query("SELECT count(*) FROM businesses");
      await activate(p);
      await addMember(s, p, await addUser(s));
    }, "REPEATABLE READ"), /READ COMMITTED/);
  });
});

describe("members, as the platform", () => {
  const set = (login: Login, p: { tenantId: string }, userId: string, values: string) => login.run(p.tenantId, (s) =>
    s.query(`UPDATE business_memberships SET ${values}, updated_at = now() WHERE tenant_id = $1 AND user_id = $2`, [p.tenantId, userId]));
  const DISABLE = "status = 'INACTIVE', disabled_by_platform_at = now()";
  const ENABLE = "status = 'ACTIVE', disabled_by_platform_at = NULL";

  it("are added only as active ones without a mark, whose account has no password", async () => {
    const p = await prepareBusiness(on);
    const withPassword = await on.platform.run(null, addUser);
    await givePassword(withPassword);
    for (const [user, values] of [[withPassword, {}], [null, { status: "INACTIVE" }],
      [null, { status: "INACTIVE", disabled_by_platform_at: new Date() }]] as [string | null, Row][]) {
      await assertRejected(on.platform.run(p.tenantId, async (s) => addMember(s, p, user ?? await addUser(s), values)), /adds only active members/);
    }
  });

  it("are disabled with a mark, and only marked ones are enabled", async () => {
    const shop = await createShop(on.db);
    for (const values of ["status = 'INACTIVE'", "status = status", ENABLE]) {
      await assertRejected(set(on.platform, shop, shop.userId, values), /only disables a member/);
    }
    await assertRejected(set(on.platform, shop, shop.userId, "disabled_by_platform_at = now()"), /only disables a member/);
    await set(on.platform, shop, shop.userId, DISABLE);
    await assertRejected(set(on.platform, shop, shop.userId, "disabled_by_platform_at = NULL"), /only disables a member/);
    await set(on.platform, shop, shop.userId, ENABLE);
    assert.deepEqual(await members(shop), { [shop.userId]: "ACTIVE" });
  });

  it("are changed only after a wait for whoever holds the business", async () => {
    const shop = await createShop(on.db);
    const results = await overlap((hold) => on.api.run(null, async (s) => {
      await s.query("SELECT 1 FROM businesses WHERE id = $1 FOR NO KEY UPDATE", [shop.tenantId]);
      await hold();
    }), () => set(on.platform, shop, shop.userId, "status = 'INACTIVE', disabled_by_platform_at = '2001-01-01'"));
    assert.deepEqual(outcome(results), ["done", "done"]);
    const [row] = await on.sql("SELECT disabled_by_platform_at > now() - interval '1 minute' AS recent FROM business_memberships WHERE tenant_id = $1", [shop.tenantId]);
    assert.equal(row!.recent, true);
  });

  it("are not enabled again after the business decided about them", async () => {
    const shop = await createShop(on.db);
    // Removed by the business.
    await set(on.api, shop, shop.userId, "status = 'INACTIVE'");
    await assertRejected(set(on.platform, shop, shop.userId, ENABLE), /only disables a member/);
    await assertRejected(set(on.platform, shop, shop.userId, DISABLE), /only disables a member/);
    // Disabled by the platform, and then by the business, which changes no status.
    await set(on.api, shop, shop.userId, "status = 'ACTIVE'");
    await set(on.platform, shop, shop.userId, DISABLE);
    await set(on.api, shop, shop.userId, "status = 'INACTIVE'");
    await assertRejected(set(on.platform, shop, shop.userId, ENABLE), /only disables a member/);
    // The application cannot set the mark.
    await set(on.api, shop, shop.userId, "disabled_by_platform_at = now()");
    assert.deepEqual(await members(shop), { [shop.userId]: "INACTIVE" });
  });

  it("are guarded also when the caller hides the tables with temporary ones", async () => {
    const shop = await createShop(on.db);
    await assertRejected(on.platform.run(shop.tenantId, async (s) => {
      await s.query("CREATE TEMPORARY TABLE businesses (id uuid, first_activated_at timestamptz)");
      await s.query("CREATE TEMPORARY TABLE user_credentials (user_id uuid)");
      await s.query("INSERT INTO businesses VALUES ($1, NULL)", [shop.tenantId]);
      await s.query("SET LOCAL search_path = pg_temp, public");
      await addMember(s, shop, await addUser(s));
    }), /was activated by its owner/);
  });
});
