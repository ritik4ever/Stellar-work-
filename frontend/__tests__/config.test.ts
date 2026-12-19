import { afterEach, describe, expect, it, vi } from "vitest";
import { getConfig, requireContractId, validateConfig } from "../lib/config";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("contract configuration", () => {
  it("uses the contract ID for the configured network", () => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
    vi.stubEnv("NEXT_PUBLIC_CONTRACT_ID_TESTNET", "CTESTNET");
    vi.stubEnv("NEXT_PUBLIC_CONTRACT_ID_MAINNET", "CMAINNET");

    expect(validateConfig().config.contractId).toBe("CMAINNET");
    expect(requireContractId()).toBe("CMAINNET");
  });

  it("does not fall back to another network's contract ID", () => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
    vi.stubEnv("NEXT_PUBLIC_CONTRACT_ID", undefined);
    vi.stubEnv("NEXT_PUBLIC_CONTRACT_ID_TESTNET", "CTESTNET");

    const result = validateConfig();
    expect(result.valid).toBe(false);
    expect(result.errors).toContain(
      "NEXT_PUBLIC_CONTRACT_ID_MAINNET or NEXT_PUBLIC_CONTRACT_ID is required. Set it to the deployed escrow contract ID.",
    );
    expect(result.config.contractId).toBe("");
    expect(() => requireContractId()).toThrow("NEXT_PUBLIC_CONTRACT_ID_MAINNET");
  });

  it.each([undefined, "production"])(
    "rejects a missing or invalid network (%s)",
    (network) => {
      vi.stubEnv("NEXT_PUBLIC_NETWORK", network);
      vi.stubEnv("NEXT_PUBLIC_CONTRACT_ID_TESTNET", "CTESTNET");

      const result = validateConfig();
      expect(result.valid).toBe(false);
      expect(result.config.contractId).toBe("");
      expect(() => getConfig()).toThrow("NEXT_PUBLIC_NETWORK");
      expect(() => requireContractId()).toThrow("NEXT_PUBLIC_NETWORK");
    },
  );

  it("uses the generic contract ID only as a fallback for the configured network", () => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "futurenet");
    vi.stubEnv("NEXT_PUBLIC_CONTRACT_ID_FUTURENET", "");
    vi.stubEnv("NEXT_PUBLIC_CONTRACT_ID", "CGENERIC");

    expect(requireContractId()).toBe("CGENERIC");
  });
});
