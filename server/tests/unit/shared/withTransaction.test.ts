import { describe, expect, it } from "@jest/globals";
import { fakePool } from "../../helpers/fakePool.js";

/*
 * withTransaction: one checked-out connection runs BEGIN, the work and
 * COMMIT, or ROLLBACK when anything fails, and goes back to the pool either
 * way; nothing runs on the pool itself.
 */

const { withTransaction } = await import("../../../src/shared/withTransaction.js");

describe("withTransaction", () => {
  it("runs BEGIN, the work and COMMIT on one connection and returns the work's result", async () => {
    const db = fakePool();

    const result = await withTransaction(db.pool, async (client) => {
      await client.query("UPDATE a SET x = 1");
      await client.query("UPDATE b SET y = 2");
      return "done";
    });

    expect(result).toBe("done");
    expect(db.log).toEqual([
      { on: "client1", sql: "BEGIN" },
      { on: "client1", sql: "UPDATE a SET x = 1" },
      { on: "client1", sql: "UPDATE b SET y = 2" },
      { on: "client1", sql: "COMMIT" },
    ]);
    expect(db.clients[0].release).toHaveBeenCalledTimes(1);
    expect(db.clients[0].release).toHaveBeenCalledWith(undefined);
  });

  it("rolls back on the same connection and rethrows the work's error when a statement fails", async () => {
    const db = fakePool();
    const failure = new Error("insert failed");
    db.failOn("INSERT INTO b", failure);

    await expect(
      withTransaction(db.pool, async (client) => {
        await client.query("INSERT INTO a VALUES (1)");
        await client.query("INSERT INTO b VALUES (2)");
        await client.query("INSERT INTO c VALUES (3)");
      })
    ).rejects.toBe(failure);

    expect(db.log).toEqual([
      { on: "client1", sql: "BEGIN" },
      { on: "client1", sql: "INSERT INTO a VALUES (1)" },
      { on: "client1", sql: "INSERT INTO b VALUES (2)" },
      { on: "client1", sql: "ROLLBACK" },
    ]);
    expect(db.clients[0].release).toHaveBeenCalledTimes(1);
    expect(db.clients[0].release).toHaveBeenCalledWith(undefined);
  });

  it("rolls back when the work throws without a failing statement", async () => {
    const db = fakePool();
    const failure = new Error("not allowed");

    await expect(
      withTransaction(db.pool, async (client) => {
        await client.query("UPDATE a SET x = 1");
        throw failure;
      })
    ).rejects.toBe(failure);

    expect(db.log.map((s) => s.sql)).toEqual(["BEGIN", "UPDATE a SET x = 1", "ROLLBACK"]);
    expect(db.clients[0].release).toHaveBeenCalledTimes(1);
  });

  it("rolls back when COMMIT fails", async () => {
    const db = fakePool();
    const failure = new Error("commit failed");
    db.failOn("COMMIT", failure);

    await expect(
      withTransaction(db.pool, async (client) => {
        await client.query("UPDATE a SET x = 1");
      })
    ).rejects.toBe(failure);

    expect(db.log.map((s) => s.sql)).toEqual(["BEGIN", "UPDATE a SET x = 1", "COMMIT", "ROLLBACK"]);
    expect(db.clients[0].release).toHaveBeenCalledTimes(1);
  });

  it("keeps the work's error and discards the connection when ROLLBACK fails too", async () => {
    const db = fakePool();
    const failure = new Error("update failed");
    const rollbackFailure = new Error("connection lost");
    db.failOn("UPDATE", failure);
    db.failOn("ROLLBACK", rollbackFailure);

    await expect(
      withTransaction(db.pool, async (client) => {
        await client.query("UPDATE a SET x = 1");
      })
    ).rejects.toBe(failure);

    // pg destroys a connection released with an error instead of reusing it
    expect(db.clients[0].release).toHaveBeenCalledTimes(1);
    expect(db.clients[0].release).toHaveBeenCalledWith(rollbackFailure);
  });

  it("rethrows a failed checkout without running anything", async () => {
    const db = fakePool();
    const failure = new Error("pool exhausted");
    (db.pool.connect as unknown as { mockRejectedValueOnce: (e: Error) => void }).mockRejectedValueOnce(failure);

    await expect(withTransaction(db.pool, async () => "never")).rejects.toBe(failure);

    expect(db.log).toEqual([]);
  });

  it("runs nothing on the pool itself", async () => {
    const db = fakePool();

    await withTransaction(db.pool, async (client) => {
      await client.query("UPDATE a SET x = 1");
    });

    expect(db.pool.query).not.toHaveBeenCalled();
  });
});
