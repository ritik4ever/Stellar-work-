#!/usr/bin/env node
// Build-time environment variable validation (#645).
//
// Mirrors the required/optional checks in lib/config.ts's validateConfig(),
// but runs as a plain Node script so it can fail the build *before* `next
// build` starts — catching a missing NEXT_PUBLIC_CONTRACT_ID at deploy time
// instead of as a runtime error a user hits in the browser.
//
// Wired as the "prebuild" script in package.json, so `npm run build` runs
// this automatically. Can also be run standalone: `npm run validate-env`.

const errors = [];
const warnings = [];

const networkRaw = process.env.NEXT_PUBLIC_NETWORK ?? "";
const validNetworks = ["mainnet", "testnet", "futurenet"];
const network = validNetworks.includes(networkRaw) ? networkRaw : null;
if (!network) {
  errors.push(
    networkRaw
      ? `NEXT_PUBLIC_NETWORK has unrecognized value "${networkRaw}" (expected "mainnet", "testnet", or "futurenet").`
      : 'NEXT_PUBLIC_NETWORK is required (expected "mainnet", "testnet", or "futurenet").',
  );
}

const networkContractId = network
  ? process.env[`NEXT_PUBLIC_CONTRACT_ID_${network.toUpperCase()}`]
  : "";
const contractId = networkContractId || process.env.NEXT_PUBLIC_CONTRACT_ID || "";

if (network && !contractId) {
  errors.push(
    `NEXT_PUBLIC_CONTRACT_ID_${network.toUpperCase()} or NEXT_PUBLIC_CONTRACT_ID is required. ` +
      "Set it to the deployed escrow contract ID.",
  );
} else if (contractId && !/^C[A-Z2-7]{55}$/.test(contractId)) {
  // Soroban contract IDs are StrKey-encoded: 'C' prefix + 55 base32 chars.
  errors.push(
    `Selected contract ID ("${contractId}") does not look like a valid ` +
      "Soroban contract ID (expected 'C' followed by 55 base32 characters).",
  );
}

const sorobanRpc = process.env.NEXT_PUBLIC_SOROBAN_RPC ?? "";
if (network === "mainnet" && sorobanRpc.includes("testnet")) {
  errors.push(
    "NEXT_PUBLIC_NETWORK is \"mainnet\" but NEXT_PUBLIC_SOROBAN_RPC points " +
      "to a testnet endpoint. Refusing to build a mainnet deployment " +
      "wired to testnet RPC.",
  );
}

if (!process.env.NEXT_PUBLIC_NATIVE_TOKEN) {
  warnings.push(
    "NEXT_PUBLIC_NATIVE_TOKEN is not set. The post-job form will require manual token address entry.",
  );
}
if (!process.env.NEXT_PUBLIC_ADMIN_ADDRESS) {
  warnings.push(
    "NEXT_PUBLIC_ADMIN_ADDRESS is not set. Admin panel will be disabled for safety.",
  );
}

// Sentry DSN is optional (app works without it) but a missing DSN in
// production means errors will only surface through user reports.
// Emit a warning rather than a hard error so staging deployments without
// Sentry configured don't break CI.
if (!process.env.NEXT_PUBLIC_SENTRY_DSN) {
  warnings.push(
    "NEXT_PUBLIC_SENTRY_DSN is not set — Sentry error reporting will be disabled. " +
      "Set it to the DSN from your Sentry project's Client Keys page. " +
      "See frontend/docs/sentry-operations.md for instructions.",
  );
}

// SENTRY_AUTH_TOKEN is only needed at build time for source map uploads.
// Warn in CI so the omission is visible, but don't fail the build — a
// deployment without source maps is still functional.
if (process.env.CI && !process.env.SENTRY_AUTH_TOKEN) {
  warnings.push(
    "SENTRY_AUTH_TOKEN is not set — Sentry source maps will not be uploaded. " +
      "Stack traces in the Sentry dashboard will show minified code. " +
      "Add SENTRY_AUTH_TOKEN to your CI secrets (see frontend/docs/sentry-operations.md).",
  );
}

for (const warning of warnings) {
  console.warn(`::warning title=Env validation::${warning}`);
}

if (errors.length > 0) {
  console.error("\nEnvironment validation failed:\n");
  for (const error of errors) {
    console.error(`  ✗ ${error}`);
  }
  console.error(
    "\nSee frontend/.env.example for the full list of variables, or docs/environments.md.\n",
  );
  process.exit(1);
}

console.log(`Env validation passed (${warnings.length} warning(s)).`);
