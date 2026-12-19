#!/usr/bin/env node

/**
 * Post-Deploy Production Smoke Test Script
 * Performs read-only verification of deployed contracts and network connectivity.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const { verifyDeployedContract } = require('./lib/contract-check');

const network = process.argv[2] || 'testnet';
const registryPath = path.join(__dirname, '..', 'contract-addresses.json');

const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Fetches and parses JSON. Rejects on transport errors, timeouts, non-2xx
 * statuses and bodies that are not valid JSON.
 */
function fetchJson(url, postData = null, { timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const transport = urlObj.protocol === 'http:' ? require('http') : https;
    const options = {
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      method: postData ? 'POST' : 'GET',
      headers: postData
        ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData) }
        : {},
    };

    const req = transport.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`HTTP ${res.statusCode} from ${url}`));
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error(`Invalid JSON from ${url}`));
        }
      });
    });

    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Timed out after ${timeoutMs}ms: ${url}`)));
    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

/** Calls JSON-RPC getHealth and requires a "healthy" result. */
async function checkRpcHealth(rpcUrl, fetchImpl = fetchJson) {
  const response = await fetchImpl(
    rpcUrl,
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getHealth' })
  );
  if (response?.error) {
    throw new Error(`getHealth returned error: ${response.error.message || 'unknown error'}`);
  }
  const status = response?.result?.status;
  if (status !== 'healthy') throw new Error(`RPC reports status '${status ?? 'missing'}'`);
  return response.result;
}

/** Requires a Horizon root document, on the expected network when a passphrase is given. */
async function checkHorizon(horizonUrl, expectedPassphrase, fetchImpl = fetchJson) {
  const root = await fetchImpl(horizonUrl);
  if (!root?.horizon_version || !root?.core_version) {
    throw new Error('response is not a Horizon root document');
  }
  if (expectedPassphrase && root.network_passphrase !== expectedPassphrase) {
    throw new Error(`Horizon serves '${root.network_passphrase}', expected '${expectedPassphrase}'`);
  }
  return root;
}

async function runSmokeTests() {
  console.log(`============================================`);
  console.log(` Starting Post-Deploy Smoke Tests (${network})`);
  console.log(`============================================\n`);

  if (!fs.existsSync(registryPath)) {
    console.error(`❌ FAILED: Registry file contract-addresses.json missing.`);
    process.exit(1);
  }

  const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
  const config = registry[network];

  if (!config) {
    console.error(`❌ FAILED: Network '${network}' not configured in contract-addresses.json`);
    process.exit(1);
  }

  console.log(`[1/4] Verifying Soroban RPC Endpoint (${config.rpcUrl})...`);
  try {
    const health = await checkRpcHealth(config.rpcUrl);
    console.log(`  ✔ Soroban RPC healthy (latest ledger ${health.latestLedger ?? 'unknown'}).`);
  } catch (err) {
    console.error(`  ❌ FAILED RPC health check: ${err.message}`);
    process.exit(1);
  }

  console.log(`\n[2/4] Verifying Contract ID Format (${config.contractId || 'NONE'})...`);
  try {
    const { latestLedger } = await verifyDeployedContract(config);
    console.log(`  ✔ Contract instance found (ledger ${latestLedger}).`);
  } catch (err) {
    console.error(`  ❌ FAILED: ${err.message}`);
    process.exit(1);
  }

  console.log(`\n[3/4] Verifying Horizon API (${config.horizonUrl})...`);
  try {
    const horizonRoot = await checkHorizon(config.horizonUrl, config.passphrase);
    console.log(`  ✔ Horizon API operational (Core Version: ${horizonRoot.core_version}).`);
  } catch (err) {
    console.error(`  ❌ FAILED Horizon check: ${err.message}`);
    process.exit(1);
  }

  console.log(`\n[4/4] Verifying Explorer Endpoint (${config.explorerUrl})...`);
  if (config.explorerUrl && config.explorerUrl.startsWith('https://')) {
    console.log(`  ✔ Explorer URL valid.`);
  } else {
    console.error(`  ❌ FAILED: Invalid explorer URL.`);
    process.exit(1);
  }

  console.log(`\n============================================`);
  console.log(` All Post-Deploy Smoke Tests PASSED (${network})`);
  console.log(`============================================\n`);
}

if (require.main === module) {
  runSmokeTests();
}

module.exports = { fetchJson, checkRpcHealth, checkHorizon };
