export interface AppConfig {
  contractId: string;
  network: "mainnet" | "testnet" | "futurenet";
  sorobanRpc: string;
  nativeToken: string;
  adminAddress: string;
  ipfsGatewayUrl: string;
  web3StorageToken: string;
}

export interface ConfigValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  config: AppConfig;
}

const DEFAULTS = {
  network: "testnet" as const,
  sorobanRpc: "https://soroban-testnet.stellar.org",
  ipfsGatewayUrl: "https://dweb.link/ipfs/",
};

function getConfiguredNetwork(): AppConfig["network"] | null {
  const network = process.env.NEXT_PUBLIC_NETWORK;
  if (network === "mainnet" || network === "testnet" || network === "futurenet") {
    return network;
  }
  return null;
}

function getContractIdForNetwork(network: AppConfig["network"]): string {
  const networkContractId = {
    testnet: process.env.NEXT_PUBLIC_CONTRACT_ID_TESTNET,
    futurenet: process.env.NEXT_PUBLIC_CONTRACT_ID_FUTURENET,
    mainnet: process.env.NEXT_PUBLIC_CONTRACT_ID_MAINNET,
  }[network];
  return networkContractId || process.env.NEXT_PUBLIC_CONTRACT_ID || "";
}

export function validateConfig(): ConfigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const networkRaw = process.env.NEXT_PUBLIC_NETWORK;
  const configuredNetwork = getConfiguredNetwork();
  const network = configuredNetwork ?? DEFAULTS.network;
  if (!configuredNetwork) {
    errors.push(
      networkRaw
        ? `NEXT_PUBLIC_NETWORK has unrecognized value "${networkRaw}". Set it to "testnet", "futurenet", or "mainnet".`
        : 'NEXT_PUBLIC_NETWORK is required. Set it to "testnet", "futurenet", or "mainnet".',
    );
  }

  const contractId = configuredNetwork ? getContractIdForNetwork(configuredNetwork) : "";
  if (!contractId) {
    const networkContractVar = configuredNetwork
      ? `NEXT_PUBLIC_CONTRACT_ID_${configuredNetwork.toUpperCase()}`
      : "NEXT_PUBLIC_CONTRACT_ID for the selected network";
    errors.push(
      `${networkContractVar} or NEXT_PUBLIC_CONTRACT_ID is required. Set it to the deployed escrow contract ID.`,
    );
  }

  const sorobanRpc = process.env.NEXT_PUBLIC_SOROBAN_RPC || DEFAULTS.sorobanRpc;

  const nativeToken = process.env.NEXT_PUBLIC_NATIVE_TOKEN ?? "";
  if (!nativeToken) {
    warnings.push("NEXT_PUBLIC_NATIVE_TOKEN is not set. The post-job form will require manual token address entry.");
  }

  const adminAddress = process.env.NEXT_PUBLIC_ADMIN_ADDRESS ?? "";
  if (!adminAddress) {
    warnings.push("NEXT_PUBLIC_ADMIN_ADDRESS is not set. Admin panel will be disabled for safety.");
  }

  const ipfsGatewayUrl = process.env.NEXT_PUBLIC_IPFS_GATEWAY_URL || DEFAULTS.ipfsGatewayUrl;
  const web3StorageToken = process.env.NEXT_PUBLIC_WEB3_STORAGE_TOKEN ?? "";
  if (!web3StorageToken) {
    warnings.push("NEXT_PUBLIC_WEB3_STORAGE_TOKEN is not set. Job descriptions will use localStorage fallback only.");
  }

  if (network === "mainnet" && sorobanRpc.includes("testnet")) {
    warnings.push("NEXT_PUBLIC_NETWORK is \"mainnet\" but NEXT_PUBLIC_SOROBAN_RPC points to testnet. Verify the RPC endpoint.");
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    config: {
      contractId,
      network,
      sorobanRpc,
      nativeToken,
      adminAddress,
      ipfsGatewayUrl,
      web3StorageToken,
    },
  };
}

export function getConfig(): AppConfig {
  const result = validateConfig();
  if (!result.valid) {
    throw new Error(result.errors.join(" "));
  }
  return result.config;
}

export function requireContractId(): string {
  const network = getConfiguredNetwork();
  if (!network) {
    throw new Error(
      'NEXT_PUBLIC_NETWORK must be set to "testnet", "futurenet", or "mainnet".',
    );
  }

  const contractId = getContractIdForNetwork(network);
  if (!contractId) {
    throw new Error(
      `NEXT_PUBLIC_CONTRACT_ID_${network.toUpperCase()} or NEXT_PUBLIC_CONTRACT_ID is not configured.`,
    );
  }
  return contractId;
}
