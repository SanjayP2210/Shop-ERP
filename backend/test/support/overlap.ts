import type { TestDatabase } from "./database.ts";

/**
 * Sends requests that change the same business so that they overlap for certain. They are already
 * authorized when they wait for its row, in the given order, and are then let through.
 */
export const overlapping = <T>(db: TestDatabase, tenantId: string, requests: (() => PromiseLike<T>)[]): Promise<T[]> =>
  heldUp(db, ["SELECT 1 FROM businesses WHERE id = $1 FOR UPDATE", [tenantId]], requests);

/**
 * The same with another lock. The first request runs until it needs what `lock` holds. Each following one
 * is sent when those before it wait, so it must need something that they hold.
 */
export async function heldUp<T>(
  db: TestDatabase,
  lock: [sql: string, values?: unknown[]],
  requests: (() => PromiseLike<T>)[],
): Promise<T[]> {
  const blocker = await db.pool.connect();
  const pending: Promise<T>[] = [];
  try {
    await blocker.query("BEGIN");
    await blocker.query(...lock);
    for (const send of requests) {
      // A request of Supertest is sent only when something waits for it.
      pending.push(Promise.resolve(send()));
      await waitForLocks(db, pending.length);
    }
    await blocker.query("COMMIT");
    return await Promise.all(pending);
  } finally {
    // Closing the connection also releases the row if something failed above.
    blocker.release(true);
  }
}

/** Resolves when this many connections of the database wait for a lock. */
export async function waitForLocks(db: TestDatabase, expected: number): Promise<void> {
  for (let tries = 0; tries < 400; tries++) {
    const { rows } = await db.pool.query<{ waiting: number }>(
      `SELECT count(*)::int AS waiting FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (rows[0]!.waiting >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("The requests did not reach the lock");
}
