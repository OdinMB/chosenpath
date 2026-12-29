import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fakePool, type FakePool } from "../../helpers/fakePool.js";

/*
 * Reordering the carousel is all or nothing: every template's new position is
 * written on one checked-out connection inside BEGIN/COMMIT, rolled back there
 * when one write fails, and the connection goes back to the pool either way.
 */

let db: FakePool;
jest.unstable_mockModule("../../../src/shared/db.js", () => ({
  getDb: () => db.pool,
}));

const { templateDbService } = await import("../../../src/templates/TemplateDbService.js");

const UPDATES = [
  { id: "template-a", carouselOrder: 1 },
  { id: "template-b", carouselOrder: null },
];

beforeEach(() => {
  db = fakePool();
});

describe("TemplateDbService.updateCarouselOrders", () => {
  it("writes every position inside one transaction on one connection", async () => {
    await templateDbService.updateCarouselOrders(UPDATES);

    expect(db.log.map(({ on, sql }) => [on, sql.split(" ")[0]])).toEqual([
      ["client1", "BEGIN"],
      ["client1", "UPDATE"],
      ["client1", "UPDATE"],
      ["client1", "COMMIT"],
    ]);
    expect(db.log[1].params?.[0]).toBe(1);
    expect(db.log[1].params?.[2]).toBe("template-a");
    expect(db.log[2].params?.[0]).toBeNull();
    expect(db.log[2].params?.[2]).toBe("template-b");
    expect(db.pool.query).not.toHaveBeenCalled();
    expect(db.clients[0].release).toHaveBeenCalledTimes(1);
  });

  it("rolls back on the same connection and rethrows when a write fails", async () => {
    const failure = new Error("update failed");
    db.failOn("UPDATE templates", failure);

    await expect(templateDbService.updateCarouselOrders(UPDATES)).rejects.toBe(failure);

    expect(db.log.map(({ on, sql }) => [on, sql.split(" ")[0]])).toEqual([
      ["client1", "BEGIN"],
      ["client1", "UPDATE"],
      ["client1", "ROLLBACK"],
    ]);
    expect(db.clients[0].release).toHaveBeenCalledTimes(1);
  });
});
