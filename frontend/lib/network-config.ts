"use client";

export type StellarNetwork = "testnet" | "futurenet" | "mainnet";

export interface NetworkConfig {
  rpcUrl: string;
  passphrase: string;
  horizonUrl: string;
  explorerUrl: string;
  label: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  dotColor: string;
}

const NETWORK_CONFIGS: Record<StellarNetwork, NetworkConfig> = {
  testnet: {
    rpcUrl: process.env.NEXT_PUBLIC_SOROBAN_RPC_TESTNET ?? "https://soroban-testnet.stellar.org",
    passphrase: "Test SDF Network ; September 2015",
    horizonUrl: "https://horizon-testnet.stellar.org",
    explorerUrl: "https://stellar.expert/explorer/testnet/tx",
    label: "Testnet",
    badgeBg: "bg-amber-50 dark:bg-amber-950",
    badgeText: "text-amber-800 dark:text-amber-200",
    badgeBorder: "border-amber-200 dark:border-amber-800",
    dotColor: "bg-amber-500",
  },
  futurenet: {
    rpcUrl: process.env.NEXT_PUBLIC_SOROBAN_RPC_FUTURENET ?? "https://rpc-futurenet.stellar.org",
    passphrase: "Test SDF Future Network ; October 2022",
    horizonUrl: "https://horizon-futurenet.stellar.org",
    explorerUrl: "https://stellar.expert/explorer/futurenet/tx",
    label: "Futurenet",
    badgeBg: "bg-blue-50 dark:bg-blue-950",
    badgeText: "text-blue-800 dark:text-blue-200",
    badgeBorder: "border-blue-200 dark:border-blue-800",
    dotColor: "bg-blue-500",
  },
  mainnet: {
    rpcUrl: process.env.NEXT_PUBLIC_SOROBAN_RPC_MAINNET ?? "https://mainnet.sorobanrpc.com",
    passphrase: "Public Global Stellar Network ; September 2015",
    horizonUrl: "https://horizon.stellar.org",
    explorerUrl: "https://stellar.expert/explorer/public/tx",
    label: "Mainnet",
    badgeBg: "bg-emerald-50 dark:bg-emerald-950",
    badgeText: "text-emerald-800 dark:text-emerald-200",
    badgeBorder: "border-emerald-200 dark:border-emerald-800",
    dotColor: "bg-emerald-500",
  },
};

const STORAGE_KEY = "stellarwork:selected-network";

const FALLBACK_NETWORK: StellarNetwork = "testnet";

function isStellarNetwork(value: string | null | undefined): value is StellarNetwork {
  return value === "testnet" || value === "futurenet" || value === "mainnet";
}

function resolveNetwork(allowBrowserSelection: boolean): StellarNetwork | null {
  if (allowBrowserSelection && typeof window !== "undefined") {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (isStellarNetwork(stored)) return stored;
    } catch {
      // Storage can be disabled. Use the deployment configuration instead.
    }
  }
  const configured = process.env.NEXT_PUBLIC_NETWORK;
  return isStellarNetwork(configured) ? configured : null;
}

/** SSR/hydration default: use deployment config, never browser storage. */
export function getDefaultNetwork(): StellarNetwork {
  return resolveNetwork(false) ?? FALLBACK_NETWORK;
}

/** Active RPC network. Browser selection > deployment config > testnet. */
export function getPersistedNetwork(): StellarNetwork {
  return resolveNetwork(true) ?? FALLBACK_NETWORK;
}

/** No implicit default: null means neither deployment nor browser configured a network. */
export function getExplicitNetwork(): StellarNetwork | null {
  return resolveNetwork(true);
}

export function persistNetwork(network: StellarNetwork): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, network);
  } catch {
    // localStorage unavailable
  }
}

export function getNetworkConfig(network: StellarNetwork): NetworkConfig {
  return NETWORK_CONFIGS[network];
}

export function getContractIdForNetwork(network: StellarNetwork): string {
  switch (network) {
    case "testnet":
      return process.env.NEXT_PUBLIC_CONTRACT_ID_TESTNET ?? process.env.NEXT_PUBLIC_CONTRACT_ID ?? "";
    case "futurenet":
      return process.env.NEXT_PUBLIC_CONTRACT_ID_FUTURENET ?? process.env.NEXT_PUBLIC_CONTRACT_ID ?? "";
    case "mainnet":
      return process.env.NEXT_PUBLIC_CONTRACT_ID_MAINNET ?? process.env.NEXT_PUBLIC_CONTRACT_ID ?? "";
  }
}

export const NETWORK_LIST: StellarNetwork[] = ["testnet", "futurenet", "mainnet"];
