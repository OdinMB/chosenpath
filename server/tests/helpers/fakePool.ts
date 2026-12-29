import { jest } from "@jest/globals";
import type { Pool } from "pg";

/*
 * A stand-in for a pg Pool that keeps apart what runs on the pool itself
 * (each statement may land on a different connection, so BEGIN there guards
 * nothing) and what runs on a connection checked out with connect(). Every
 * statement is logged with the connection it ran on: "pool", or "client1",
 * "client2", ... in checkout order.
 */

export type RanOn = "pool" | `client${number}`;

export interface LoggedStatement {
  on: RanOn;
  sql: string;
  params?: unknown[];
}

export interface FakeClient {
  name: RanOn;
  query: jest.Mock<(sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>>;
  release: jest.Mock<(err?: Error | boolean) => void>;
}

export interface FakePool {
  pool: Pool;
  log: LoggedStatement[];
  clients: FakeClient[];
  /** Statements containing this text reject with the given error, on any connection. */
  failOn(sqlFragment: string, error: Error): void;
}

export function fakePool(): FakePool {
  const log: LoggedStatement[] = [];
  const clients: FakeClient[] = [];
  const failures: Array<{ fragment: string; error: Error }> = [];

  const run = (on: RanOn) => async (sql: string, params?: unknown[]) => {
    log.push(params === undefined ? { on, sql } : { on, sql, params });
    const failure = failures.find((f) => sql.includes(f.fragment));
    if (failure) throw failure.error;
    return { rows: [], rowCount: 1 };
  };

  const pool = {
    query: jest.fn(run("pool")),
    connect: jest.fn(async () => {
      const name: RanOn = `client${clients.length + 1}`;
      const client: FakeClient = {
        name,
        query: jest.fn(run(name)),
        release: jest.fn(),
      };
      clients.push(client);
      return client;
    }),
  } as unknown as Pool;

  return {
    pool,
    log,
    clients,
    failOn(fragment, error) {
      failures.push({ fragment, error });
    },
  };
}
