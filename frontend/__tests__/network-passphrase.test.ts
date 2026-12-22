import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getConfiguredNetwork, getNetwork } from "../lib/stellar";
import { getDefaultNetwork, getExplicitNetwork, getPersistedNetwork, persistNetwork } from "../lib/network-config";

describe("Network passphrase defaults", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", undefined);
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("distinguishes hydration default, explicit browser selection, and server resolution", () => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
    persistNetwork("futurenet");
    expect(getDefaultNetwork()).toBe("mainnet");
    expect(getExplicitNetwork()).toBe("futurenet");
    expect(getPersistedNetwork()).toBe("futurenet");
    expect(getNetwork()).toBe("futurenet");
    vi.stubGlobal("window", undefined);
    try {
      expect(getExplicitNetwork()).toBe("mainnet");
      expect(getNetwork()).toBe("mainnet");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("falls back gracefully when browser storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage disabled");
    });
    expect(getExplicitNetwork()).toBeNull();
    expect(getPersistedNetwork()).toBe("testnet");
  });

  it("defaults getNetwork to testnet when no env is set", () => {
    expect(getNetwork()).toBe("testnet");
  });

  it("defaults getConfiguredNetwork to null when no env is set", () => {
    expect(getConfiguredNetwork()).toBeNull();
  });

  it("returns testnet when NEXT_PUBLIC_NETWORK is testnet", () => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "testnet");
    expect(getConfiguredNetwork()).toBe("testnet");
    expect(getNetwork()).toBe("testnet");
  });

  it("returns mainnet when NEXT_PUBLIC_NETWORK is mainnet", () => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
    expect(getConfiguredNetwork()).toBe("mainnet");
    expect(getNetwork()).toBe("mainnet");
  });

  it("uses testnet passphrase in getNetwork when env override is missing", () => {
    expect(getNetwork()).toBe("testnet");
  });

  it("uses mainnet passphrase when env override is set to mainnet", () => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "mainnet");
    expect(getNetwork()).toBe("mainnet");
  });
});
