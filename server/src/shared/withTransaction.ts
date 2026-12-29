import type { Pool, PoolClient } from "pg";
import { Logger } from "./logger.js";

/**
 * Runs `work` inside one database transaction: checks a connection out of
 * the pool, sends BEGIN, hands that connection to `work`, then COMMITs, or
 * ROLLBACKs and rethrows when anything fails, and always returns the
 * connection to the pool.
 *
 * Every statement of the transaction must go through the `client` given to
 * `work`. `pool.query` may pick a different connection for each statement,
 * so BEGIN/COMMIT/ROLLBACK sent through the pool guard nothing.
 */
export async function withTransaction<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  // A connection whose ROLLBACK failed is in an unknown state: releasing it
  // with the error makes pg discard it instead of handing it out again
  let discardReason: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      discardReason =
        rollbackError instanceof Error
          ? rollbackError
          : new Error(String(rollbackError));
      Logger.DB.error("ROLLBACK failed; discarding the connection", rollbackError);
    }
    throw error;
  } finally {
    client.release(discardReason);
  }
}
