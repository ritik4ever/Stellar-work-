import { beforeEach, describe, expect, it, vi } from "vitest";
import type { xdr } from "@stellar/stellar-sdk";
import {
  enqueueFailedWrite,
  FAILED_WRITE_QUEUE_ERROR_EVENT,
  FailedWriteQueueError,
  loadFailedWriteQueue,
} from "../lib/contract-retry";

const arg = (size: number) =>
  ({ toXDR: () => "A".repeat(size) }) as unknown as xdr.ScVal;
const key = "stellarwork:failed-write-queue";

describe("failed write queue bounds", () => {
  beforeEach(() => localStorage.clear());

  it("keeps only the ten newest writes", () => {
    for (let i = 0; i < 12; i++) enqueueFailedWrite("fixture", "method" + i, [arg(10)], "unavailable");
    const queue = loadFailedWriteQueue();
    expect(queue).toHaveLength(10);
    expect(queue[0].method).toBe("method11");
    expect(queue[9].method).toBe("method2");
  });

  it("evicts oldest writes to stay within the byte budget and preserves the queue on oversize", () => {
    for (let i = 0; i < 4; i++) enqueueFailedWrite("fixture", "method" + i, [arg(27_000)], "unavailable");
    const raw = localStorage.getItem(key)!;
    expect(new TextEncoder().encode(raw).byteLength).toBeLessThanOrEqual(64 * 1024);
    expect(loadFailedWriteQueue().map((v) => v.method)).toEqual(["method3", "method2"]);
    expect(() => enqueueFailedWrite("fixture", "too-large", [arg(65_536)], "unavailable"))
      .toThrow(FailedWriteQueueError);
    expect(localStorage.getItem(key)).toBe(raw);
  });

  it("surfaces localStorage write failures", () => {
    const listener = vi.fn();
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    window.addEventListener(FAILED_WRITE_QUEUE_ERROR_EVENT, listener);
    try {
      expect(() => enqueueFailedWrite("fixture", "method", [arg(10)], "unavailable"))
        .toThrow(FailedWriteQueueError);
      expect(listener).toHaveBeenCalledWith(expect.objectContaining({ detail: { reason: "write" } }));
    } finally {
      spy.mockRestore();
      window.removeEventListener(FAILED_WRITE_QUEUE_ERROR_EVENT, listener);
    }
  });
});
