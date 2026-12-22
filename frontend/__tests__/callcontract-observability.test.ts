import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  simulateTransaction: vi.fn(),
  isSimulationSuccess: vi.fn(),
  isSimulationError: vi.fn(),
  reportContractTx: vi.fn(),
  sendTransaction: vi.fn(),
  signTransaction: vi.fn(),
}));

vi.mock("@stellar/stellar-sdk", async (load) => {
  const actual = await load<typeof import("@stellar/stellar-sdk")>();
  return {
    ...actual,
    rpc: {
      ...actual.rpc,
      Server: class {
        simulateTransaction = mocks.simulateTransaction;
        sendTransaction = mocks.sendTransaction;
      },
      Api: {
        ...actual.rpc.Api,
        isSimulationSuccess: mocks.isSimulationSuccess,
        isSimulationError: mocks.isSimulationError,
      },
    },
  };
});
vi.mock("@stellar/freighter-api", () => ({
  isAllowed: vi.fn().mockResolvedValue({ isAllowed: false }),
  signTransaction: mocks.signTransaction,
  getNetwork: vi.fn().mockResolvedValue({ network: "TESTNET" }),
}));
vi.mock("@/lib/metrics-client", async (load) => ({
  ...await load<typeof import("@/lib/metrics-client")>(),
  reportContractTx: mocks.reportContractTx,
}));
vi.mock("@sentry/nextjs", () => ({
  startSpan: (_options: unknown, run: (span: { setAttributes: () => void; setStatus: () => void }) => unknown) =>
    run({ setAttributes: vi.fn(), setStatus: vi.fn() }),
}));

import { nativeToScVal, StrKey } from "@stellar/stellar-sdk";
import { callContract } from "../lib/stellar";

const contract = StrKey.encodeContract(new Uint8Array(32).fill(7));

describe("contract read observability", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isSimulationError.mockReturnValue(false);
    mocks.isSimulationSuccess.mockReturnValue(true);
  });

  it("reports a successful read with the same bounded dimensions as writes", async () => {
    mocks.simulateTransaction.mockResolvedValue({ result: { retval: nativeToScVal(true) } });
    expect(await callContract(contract, "get_job", [], { readOnly: true })).toEqual({
      status: "SUCCESS",
      data: true,
    });
    expect(mocks.reportContractTx).toHaveBeenCalledWith(
      "get_job", "success", "testnet", expect.any(Number), "read",
    );
    expect(mocks.sendTransaction).not.toHaveBeenCalled();
    expect(mocks.signTransaction).not.toHaveBeenCalled();
  });

  it("reports an unexpected response as an error with safe diagnostics", async () => {
    mocks.isSimulationSuccess.mockReturnValue(false);
    mocks.simulateTransaction.mockResolvedValue({
      latestLedger: 81,
      restorePreamble: { transactionData: "do-not-expose" },
      events: ["private diagnostic"],
    });
    expect(await callContract(contract, "get_job", [], { readOnly: true })).toEqual({
      status: "ERROR",
      errorResult: "Simulation requires restoration of archived contract state (ledger 81).",
    });
    expect(mocks.reportContractTx).toHaveBeenCalledWith(
      "get_job", "error", "testnet", expect.any(Number), "read",
    );
    mocks.simulateTransaction.mockResolvedValue({ latestLedger: 82, result: null, error: "unsafe detail" });
    expect(await callContract(contract, "get_job", [], { readOnly: true })).toEqual({
      status: "ERROR",
      errorResult: "Simulation returned an unexpected response without a result (ledger 82).",
    });
  });

  it("records a thrown RPC error as a failed read", async () => {
    mocks.isSimulationError.mockReturnValue(true);
    mocks.simulateTransaction.mockResolvedValue({ error: "invalid ledger" });
    await expect(callContract(contract, "get_job", [], { readOnly: true })).rejects.toThrow("invalid ledger");
    expect(mocks.reportContractTx).toHaveBeenCalledWith(
      "get_job", "error", "testnet", expect.any(Number), "read",
    );
  });
});
