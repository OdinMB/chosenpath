import { describe, expect, it } from "@jest/globals";
import { beforeDeadline, DeadlineExceededError } from "../../../src/shared/deadline.js";

/*
 * A step bounded by an absolute deadline: the crash alert's recording and push
 * decision, which must not hold up the publish. The deadline stops the
 * waiting, not the work.
 */

const settlesAfter = <T>(ms: number, value: T): Promise<T> =>
  new Promise((resolve) => setTimeout(() => resolve(value), ms));

describe("beforeDeadline", () => {
  it("passes the work's result on when it settles in time", async () => {
    await expect(beforeDeadline(settlesAfter(5, "done"), Date.now() + 200)).resolves.toBe("done");
  });

  it("passes the work's own error on when it fails in time", async () => {
    await expect(beforeDeadline(Promise.reject(new Error("refused")), Date.now() + 200)).rejects.toThrow("refused");
  });

  it("rejects with DeadlineExceededError once the deadline passes, and the work goes on", async () => {
    let finished = false;
    const work = settlesAfter(60, "late").then((value) => {
      finished = true;
      return value;
    });

    await expect(beforeDeadline(work, Date.now() + 10)).rejects.toBeInstanceOf(DeadlineExceededError);
    expect(finished).toBe(false);
    await expect(work).resolves.toBe("late");
    expect(finished).toBe(true);
  });

  it("rejects at once for a deadline already past", async () => {
    await expect(beforeDeadline(settlesAfter(50, "late"), Date.now() - 1)).rejects.toBeInstanceOf(DeadlineExceededError);
  });

  it("waits as long as the work takes without a deadline", async () => {
    await expect(beforeDeadline(settlesAfter(20, "slow"), null)).resolves.toBe("slow");
  });
});
