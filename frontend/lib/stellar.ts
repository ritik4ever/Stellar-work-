"use client";

import {
  Account,
  BASE_FEE,
  Contract,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
  Horizon,
} from "@stellar/stellar-sdk";
import {
  getAddress,
  isAllowed,
  getNetwork as getFreighterNetwork,
  requestAccess,
  signTransaction as freighterSignTransaction,
  WatchWalletChanges,
} from "@stellar/freighter-api";
import {
  type StellarNetwork,
  getPersistedNetwork,
  getExplicitNetwork,
  getNetworkConfig,
} from "@/lib/network-config";
import { recordRecentContractInteraction } from "@/lib/recent-contract-interactions";
import { classifyError, reportContractTx, reportRpcError } from "@/lib/metrics-client";
import * as Sentry from "@sentry/nextjs";
import { contractErrorFor, describeContractError } from "./contract-errors";
import { TransactionVerifier } from "@/lib/transaction-verifier";
import { guardSigningRequest } from "@/lib/signing-origin-validator";
import {
  decodeQueuedArgs,
  DEFAULT_RETRY_CONFIG,
  getRetryConfig,
  loadFailedWriteQueue,
  removeQueuedWrite,
  withContractRetry,
  type RetryConfig,
} from "./contract-retry";

const getActiveNetwork = getPersistedNetwork;

const getRpcUrl = () => getNetworkConfig(getActiveNetwork()).rpcUrl;

export type { StellarNetwork };

const FREIGHTER_NETWORK_BY_NAME: Record<string, StellarNetwork> = {
  TESTNET: "testnet",
  FUTURENET: "futurenet",
  PUBLIC: "mainnet",
  MAINNET: "mainnet",
};

export function normalizeFreighterNetwork(
  network?: string,
  networkPassphrase?: string,
): StellarNetwork | null {
  if (network) {
    const normalized = FREIGHTER_NETWORK_BY_NAME[network.toUpperCase()];
    if (normalized) return normalized;
  }

  if (networkPassphrase) {
    const match = (["testnet", "futurenet", "mainnet"] as const).find(
      (candidate) => getNetworkConfig(candidate).passphrase === networkPassphrase,
    );
    if (match) return match;
  }

  return null;
}

export async function getWalletNetwork(): Promise<StellarNetwork | null> {
  const walletNetwork = await getFreighterNetwork();
  if (walletNetwork.error) {
    return null;
  }
  return normalizeFreighterNetwork(
    walletNetwork.network,
    walletNetwork.networkPassphrase,
  );
}

export function watchWalletNetworkChanges(
  onChange: (snapshot: { address: string; network: StellarNetwork | null }) => void,
): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }

  const watcher = new WatchWalletChanges(3000);
  watcher.watch(({ address, network, networkPassphrase, error }) => {
    if (error) return;
    onChange({
      address,
      network: normalizeFreighterNetwork(network, networkPassphrase),
    });
  });

  return () => watcher.stop();
}

export function getConfiguredNetwork(): StellarNetwork | null {
  return getExplicitNetwork();
}

const getNetworkPassphrase = () => getNetworkConfig(getActiveNetwork()).passphrase;

/** The active network used by RPC, Horizon, passphrase and contract links. */
export const getNetwork = getActiveNetwork;

const DEFAULT_POLL_TIMEOUT = 30000;
const DEFAULT_POLL_INTERVAL = 3000;

// ─── Retry / backoff configuration (Issue #616 / FE-186) ───────────────────
export function getContractRetryConfig(): RetryConfig {
  return getRetryConfig();
}

export const MAX_RETRIES = DEFAULT_RETRY_CONFIG.maxRetries;
export const RETRY_BACKOFF_MS = DEFAULT_RETRY_CONFIG.backoffMs;
// ────────────────────────────────────────────────────────────────────────────

interface TransactionResult {
  status: "SUCCESS" | "ERROR" | "PENDING";
  hash?: string;
  errorResult?: string;
  resultMetaXdr?: string;
  data?: unknown;
}

export async function connectWallet(): Promise<string> {
  const access = await requestAccess();
  if (access.error || !access.address) {
    throw new Error(access.error ?? "Wallet connection was rejected.");
  }
  return access.address;
}

export async function getPublicKey(): Promise<string | null> {
  const allowed = await isAllowed();
  if (!allowed.isAllowed) {
    return null;
  }
  const addr = await getAddress();
  return addr.error ? null : addr.address;
}

export async function getNativeBalance(publicKey: string): Promise<string> {
  try {
    const horizonUrl = getNetworkConfig(getActiveNetwork()).horizonUrl;
    const server = new Horizon.Server(horizonUrl);
    const account = await server.loadAccount(publicKey);
    const nativeBalance = account.balances.find((b) => b.asset_type === "native");
    return nativeBalance ? nativeBalance.balance : "0";
  } catch (e) {
    console.error("Error fetching balance:", e);
    return "0";
  }
}

export async function signTransaction(xdrValue: string): Promise<string> {
  const signed = await freighterSignTransaction(xdrValue, {
    networkPassphrase: getNetworkPassphrase(),
  });
  if ("error" in signed && signed.error) {
    throw new Error(signed.error);
  }
  return "signedTxXdr" in signed ? signed.signedTxXdr : signed;
}

// Public, source-independent escrow reads need no wallet or account lookup.
const PUBLIC_READ_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const PUBLIC_READ_METHODS = new Set([
  "get_completed_jobs_count", "get_desc_payload_max", "get_swap_quote", "get_fees",
  "get_token_active_escrow_count", "get_allowed_tokens", "get_user_profile_summary",
  "is_token_allowed", "get_native_token", "get_job_escrow_balance", "get_job",
  "get_jobs_batch", "get_jobs_by_category", "get_job_count", "get_description_cid",
  "get_milestones", "is_whitelist_mode_enabled", "is_blacklisted", "is_whitelisted",
  "is_trusted_forwarder", "get_job_status_counts", "get_platform_fee",
  "get_job_version", "get_job_views", "get_certificates", "get_certificate_count",
]);
const ADMIN_READ_METHODS = new Set([
  "admin_get_all_jobs", "admin_get_job_count", "admin_get_jobs_by_status",
]);

/** Re-process locally queued failed contract writes (FE-186). */
export async function retryQueuedWrites(): Promise<{ succeeded: number; failed: number }> {
  const queue = loadFailedWriteQueue();
  let succeeded = 0;
  let failed = 0;

  for (const item of queue) {
    if (!item.network || item.network !== getActiveNetwork()) {
      failed += 1;
      continue;
    }
    try {
      const args = decodeQueuedArgs(item.argsXdr);
      const result = await callContract(item.contractId, item.method, args);
      if (result.status === "ERROR") {
        failed += 1;
        continue;
      }
      removeQueuedWrite(item.id);
      succeeded += 1;
    } catch {
      failed += 1;
    }
  }

  return { succeeded, failed };
}

/**
 * Instrumented entry point: records invocation outcome and latency for the
 * Prometheus/Grafana dashboards before handing the result back unchanged.
 *
 * A Sentry span is opened for every call so contract RPC timings appear in
 * Sentry's Performance view. The span carries the contract ID prefix, method,
 * network, and call type (read/write) as attributes — enough to diagnose slow
 * or failing RPC calls without attaching any PII.
 */
export async function callContract(
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  options?: { readOnly?: boolean; pollTimeout?: number },
): Promise<TransactionResult> {
  const network = getActiveNetwork();
  const startedAt = Date.now();
  const callType = options?.readOnly ? "read" : "write";

  return Sentry.startSpan(
    {
      // op follows OpenTelemetry semantic conventions for RPC calls.
      op: "rpc.soroban",
      name: `${options?.readOnly ? "simulate" : "invoke"} ${method}`,
      attributes: {
        // Truncated contract ID (first 8 chars + ellipsis) — enough to
        // identify the contract without exposing the full key.
        "stellar.contract_id": contractId.slice(0, 8) + "…",
        "stellar.method": method,
        "stellar.network": network,
        "stellar.call_type": callType,
      },
    },
    async (span) => {
      try {
        const result = await invokeContract(contractId, method, args, options);
        const outcome = result.status === "ERROR" ? "error" : "success";

        // Record the outcome on the span so Sentry's Performance view can
        // filter/aggregate by success vs error without needing a separate alert.
        span.setAttributes({
          "stellar.outcome": outcome,
          "stellar.duration_ms": Date.now() - startedAt,
        });

        reportContractTx(method, outcome, network, Date.now() - startedAt, callType);
        return result;
      } catch (error) {
        const kind = classifyError(error);
        span.setAttributes({
          "stellar.outcome": "error",
          "stellar.error_kind": kind,
          "stellar.duration_ms": Date.now() - startedAt,
        });
        // Mark the span as failed so it surfaces in Sentry's error rate charts.
        span.setStatus({ code: 2 /* ERROR */ });

        reportRpcError(kind, network);
        reportContractTx(method, "error", network, Date.now() - startedAt, callType);
        throw error;
      }
    },
  );
}

/**
 * Public queries use a fixed unsigned source on the selected app network.
 * Admin and unknown methods require wallet context on that network. Simulation
 * never signs or submits and does not replace the contract's own authorization.
 */
async function resolveReadSource(
  method: string,
  args: xdr.ScVal[],
  appNetwork: StellarNetwork,
): Promise<string | null> {
  if (PUBLIC_READ_METHODS.has(method)) return null;

  if (typeof window === "undefined") {
    throw new Error("Wallet-context reads require a browser.");
  }
  const source = await getPublicKey();
  if (!source) throw new Error("Connect Freighter before calling contract.");
  const walletNetwork = await getWalletNetwork();
  if (walletNetwork !== appNetwork) {
    throw new Error("Switch your wallet to the selected network to simulate this read.");
  }
  if (ADMIN_READ_METHODS.has(method) && (!args[0] || scValToNative(args[0]) !== source)) {
    throw new Error("Use the connected account as the administrator for this read.");
  }
  return source;
}

async function simulateReadContract(
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  network: StellarNetwork,
  source: string | null,
): Promise<TransactionResult> {
  const { rpcUrl, passphrase: networkPassphrase } = getNetworkConfig(network);
  const server = new rpc.Server(rpcUrl);
  const contract = new Contract(contractId);
  const account = source
    ? await server.getAccount(source)
    : new Account(PUBLIC_READ_SOURCE, "0");

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();

  const simulation = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(simulation.error);
  }

  if (!rpc.Api.isSimulationSuccess(simulation)) {
    const metadata = simulation && typeof simulation === "object"
      ? simulation as unknown as Record<string, unknown>
      : {};
    const restoreRequired = metadata.restorePreamble != null;
    const latestLedger = metadata.latestLedger;
    const ledger = typeof latestLedger === "number" && Number.isSafeInteger(latestLedger) && latestLedger > 0
      ? ` (ledger ${latestLedger})`
      : "";
    // Do not expose raw SDK results, authorization XDR, inputs, or diagnostic events.
    return {
      status: "ERROR",
      errorResult: restoreRequired
        ? `Simulation requires restoration of archived contract state${ledger}.`
        : `Simulation returned an unexpected response without a result${ledger}.`,
    };
  }
  const retval = simulation.result?.retval;
  if (!retval) {
    return { status: "ERROR", errorResult: "No return value from simulation" };
  }
  return { status: "SUCCESS", data: scValToNative(retval) };
}

async function submitWriteContract(
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  options?: { pollTimeout?: number },
): Promise<TransactionResult> {
  // ── Origin and network validation (wallet signing origin issue) ─────────
  // Run before any RPC or wallet interaction so a bad state is caught early
  // and surfaces a clear message rather than a cryptic Freighter or RPC error.
  //
  // • Network mismatch  → always throws (REJECT): the signed transaction would
  //   target the wrong ledger and be invalid.
  // • Unknown origin    → logs a console warning but does NOT throw (WARN):
  //   the app is a browser SPA, so an unrecognised preview/staging URL should
  //   not hard-block legitimate use. The SigningOriginWarning component in the
  //   UI surfaces this state to the user before they confirm.
  // • SSR / "unknown"   → always throws (REJECT): signing must happen in a
  //   browser context only.
  const appNetwork = getActiveNetwork();
  const walletNetwork = await getWalletNetwork();
  const guard = guardSigningRequest(appNetwork, walletNetwork);

  if (!guard.allowed) {
    throw new Error(guard.blockReason);
  }

  if (guard.originResult.decision === "WARN") {
    // Non-blocking, but explicitly logged so security audits can trace it.
    console.warn(
      "[SigningOriginValidator] Signing request from unrecognised origin:",
      {
        origin: guard.originResult.origin,
        method,
        contractId: contractId.slice(0, 8) + "…",
      },
    );
  }
  // ────────────────────────────────────────────────────────────────────────

  const server = new rpc.Server(getRpcUrl());
  const networkPassphrase = getNetworkPassphrase();
  const contract = new Contract(contractId);

  const source = await getPublicKey();
  if (!source) {
    throw new Error("Connect Freighter before calling contract.");
  }
  const account = await server.getAccount(source);

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();

  const simulation = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(simulation.error);
  }

    const assembled = rpc.assembleTransaction(tx, simulation).build();
    const prepared = await server.prepareTransaction(assembled);

    // ── Transaction signature verification (Issue #855) ────────────────
    // Capture the pre-sign state, then verify the wallet-signed XDR matches
    // before allowing it to reach the network. Blocking mismatches throw here;
    // the caller's existing error handling surfaces them to the user.
    // Field access is defensive: a prepared Transaction always carries these,
    // but we treat any missing field as "unknown" (skip) rather than crash.
    const preparedOps = prepared.operations ?? [];
    const intent = {
      sourceAccount: prepared.source ?? "",
      fee: prepared.fee ?? "0",
      operationCount: preparedOps.length,
      operationTypes: preparedOps.map((op) => op.type),
      timebounds: prepared.timeBounds
        ? {
            minTime: String(prepared.timeBounds.minTime),
            maxTime: String(prepared.timeBounds.maxTime),
          }
        : null,
    };

    const signedXdr = await signTransaction(prepared.toXDR());
    const signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);

    const verifier = new TransactionVerifier(networkPassphrase);
    const verification = verifier.verify(signedXdr, intent);

    if (verification.errors.length > 0) {
      throw new Error(
        `Transaction verification failed: ${verification.errors.join("; ")}. ` +
          "The signed transaction does not match what the app requested. " +
          "If this is unexpected, you may be using a compromised wallet.",
      );
    }

    const sent = await server.sendTransaction(signedTx);

  if (sent?.status !== "ERROR" && (typeof sent?.hash !== "string" || !sent.hash.trim())) {
    // The RPC may have accepted the write. Don't throw a retryable exception,
    // poll without a hash, or record an interaction that can't be verified.
    return { status: "ERROR", errorResult: "Invalid submit response: missing transaction hash. Check transaction history before retrying." };
  }

  if (sent.hash) {
    recordRecentContractInteraction({
      hash: sent.hash,
      status: "PENDING",
      timestamp: Date.now(),
      method,
    });
  }

  if (sent.status === "ERROR") {
    if (sent.hash) {
      recordRecentContractInteraction({
        hash: sent.hash,
        status: "ERROR",
        timestamp: Date.now(),
        method,
      });
    }
    throw new Error(sent.errorResult?.toXDR().toString() ?? "Contract invocation failed.");
  }

  if (sent.status === "PENDING") {
    const pollTimeout = options?.pollTimeout ?? DEFAULT_POLL_TIMEOUT;
    const pollInterval = DEFAULT_POLL_INTERVAL;
    const startTime = Date.now();

    while (Date.now() - startTime < pollTimeout) {
      await new Promise((resolve) => setTimeout(resolve, pollInterval));
      const txStatus = await server.getTransaction(sent.hash);

      if (txStatus.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        recordRecentContractInteraction({
          hash: sent.hash,
          status: "SUCCESS",
          timestamp: Date.now(),
          method,
        });
        return {
          status: "SUCCESS",
          hash: sent.hash,
          data: txStatus.returnValue ? scValToNative(txStatus.returnValue) : undefined,
        };
      }

      if (txStatus.status === rpc.Api.GetTransactionStatus.FAILED) {
        recordRecentContractInteraction({
          hash: sent.hash,
          status: "ERROR",
          timestamp: Date.now(),
          method,
        });

        let errorResult = "Transaction failed.";
        if (txStatus.errorResultXdr) {
          try {
            const resultXdr = xdr.TransactionResult.fromXDR(txStatus.errorResultXdr, "base64");
            const code = resultXdr.result().switch().name;
            if (code === "txTooLate") {
              errorResult = "timeout";
            } else {
              errorResult = `Transaction failed: ${code}`;
            }
          } catch {
            // ignore
          }
        }

        return {
          status: "ERROR",
          hash: sent.hash,
          errorResult,
        };
      }
    }

    throw new Error(
      `Transaction timed out after ${pollTimeout}ms. Hash: ${sent.hash}`,
    );
  }

  return { status: "SUCCESS", hash: sent.hash };
}

async function invokeContract(
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  options?: { readOnly?: boolean; pollTimeout?: number },
): Promise<TransactionResult> {
  const operationLabel = `${options?.readOnly ? "read" : "write"}:${method}`;

  if (options?.readOnly) {
    const network = getActiveNetwork();
    const source = await resolveReadSource(method, args, network);
    return withContractRetry(
      () => simulateReadContract(contractId, method, args, network, source),
      operationLabel,
      { readOnly: true },
    );
  }

  return withContractRetry(
    () => submitWriteContract(contractId, method, args, options),
    operationLabel,
    { readOnly: false, contractId, method, args, network: getActiveNetwork() },
  );
}

export function decodeScVal<T = unknown>(value: xdr.ScVal): T {
  return scValToNative(value) as T;
}

export { nativeToScVal, xdr };
export {
  guardSigningRequest,
  validateSigningOrigin,
  checkNetworkMismatch,
  getCurrentOriginResult,
  type OriginValidationResult,
  type NetworkMismatchResult,
  type SigningGuardResult,
  type OriginDecision,
} from "@/lib/signing-origin-validator";

export function getExplorerTxUrl(txHash: string): string {
  const base = getNetworkConfig(getActiveNetwork()).explorerUrl;
  return `${base}/${txHash}`;
}

export function getExplorerAccountUrl(address: string): string {
  const base = getNetworkConfig(getActiveNetwork()).explorerUrl.replace('/tx', '/contract');
  return `${base}/${address}`;
}

export function truncateAddress(address: string, chars = 4): string {
  if (!address || address.length <= chars * 2 + 3) return address;
  return `${address.slice(0, chars + 2)}...${address.slice(-chars)}`;
}

/** Stellar account (G…) or contract (C…) StrKey — 56 chars, base32 alphabet. */
const STELLAR_ADDRESS_RE = /^[GC][A-Z2-7]{55}$/;

/**
 * Validates a Stellar address string (account or contract).
 * Matches the format used across profile/messages routes.
 */
export function isValidStellarAddress(address: string): boolean {
  return STELLAR_ADDRESS_RE.test(address.trim());
}

// ─── Contract Error Parser (Issue #620) ──────────────────────────────────────

/** Recognize explicit codes before looking at a narrowly matched legacy message. */
export function parseContractError(error: unknown, currentBalance?: string): string {
  const raw = error instanceof Error
    ? error.message
    : error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message
      : String(error ?? "Unknown error");
  const message = raw.trim();
  function field(value: unknown, name: string): unknown {
    return typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
  }

  const cause = field(error, "cause");
  const code = field(error, "code") ?? field(cause, "code");
  const name = field(error, "name");
  const status = field(error, "status") ?? field(field(error, "response"), "status");
  const resultCodes = field(field(field(field(error, "response"), "data"), "extras"), "result_codes");
  const txCode = field(resultCodes, "transaction");
  const opCodes = field(resultCodes, "operations");

  function balanceMessage(): string {
    return currentBalance !== undefined
      ? "Insufficient balance. Your current balance is " + currentBalance + " XLM. Please add funds and try again."
      : "Insufficient balance. Please add funds to your wallet and try again.";
  }

  const feeMessage = "Transaction fee is too low. Please try again — the fee will be adjusted automatically.";
  const timeoutMessage = "The transaction timed out. Please check your network connection and try again.";
  const networkMessage = "Network error. Please check your connection and try again.";

  // Provider/SDK codes win over potentially unrelated prose.
  if (code === 4001 || code === "4001" || code === "ACTION_REJECTED") {
    return "Transaction was cancelled.";
  }
  if (code === "op_underfunded" || (Array.isArray(opCodes) && opCodes.includes("op_underfunded"))) {
    return balanceMessage();
  }
  if (code === "tx_insufficient_fee" || txCode === "tx_insufficient_fee") return feeMessage;
  if (name === "TimeoutError" || code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT" || status === 504) {
    return timeoutMessage;
  }
  if (code === "ECONNREFUSED" || code === "ECONNRESET" || code === "ENOTFOUND") return networkMessage;

  const description = describeContractError(message);
  if (description && contractErrorFor(description.code)) {
    return description.message + " " + description.action;
  }

  if (
    /^(?:(?:token|account) )?insufficient balance[.!]?$/i.test(message) ||
    /^balance is not sufficient[.!]?$/i.test(message) ||
    /^(?:op_underfunded|underfunded)$/i.test(message)
  ) {
    return balanceMessage();
  }
  if (/^(?:tx_insufficient_fee|insufficient fee)[.!]?$/i.test(message)) return feeMessage;
  if (/^(?:user (?:declined|rejected)(?: the request)?|transaction (?:was )?cancelled)[.!]?$/i.test(message)) {
    return "Transaction was cancelled.";
  }
  if (/^(?:please )?connect (?:your )?freighter(?: wallet)?(?: before calling contract| and try again)?[.!]?$/i.test(message)) {
    return "Please connect your Freighter wallet and try again.";
  }
  if (/failed after \d+ attempts(?:[.:]|$)/i.test(message)) {
    return "The network request failed after several retries. Please wait a moment and try again.";
  }
  if (/^(?:contract call )?circuit breaker (?:is )?(?:open|tripped)(?:[.:]|$)/i.test(message)) {
    return "Too many RPC failures — contract calls are paused briefly. Please wait and retry.";
  }
  if (/^(?:(?:the )?(?:transaction|request|rpc call) )?(?:timed out|timeout|gateway timeout)(?:[.:]|$| after\b)/i.test(message)) {
    return timeoutMessage;
  }
  if (/^(?:network error|failed to fetch|fetch failed|load failed|(?:connect )?econnrefused)(?:[.:]|$)/i.test(message)) {
    return networkMessage;
  }

  return message.replace(/[A-Za-z0-9+/]{60,}={0,2}/g, "[data]").slice(0, 200) ||
    "Transaction failed. Please try again.";
}
// ─────────────────────────────────────────────────────────────────────────────
