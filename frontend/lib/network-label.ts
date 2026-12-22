import { getNetworkConfig, type StellarNetwork } from "./network-config";

export function isKnownStellarNetwork(network: unknown): network is StellarNetwork {
  return network === "mainnet" || network === "testnet" || network === "futurenet";
}

export function formatNetworkLabel(network: unknown): string {
  return isKnownStellarNetwork(network) ? getNetworkConfig(network).label : "Unknown network";
}
