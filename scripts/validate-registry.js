#!/usr/bin/env node

/**
 * Validates the schema and completeness of contract-addresses.json
 */

const fs = require('fs');
const path = require('path');

const { decodeContractId } = require('./lib/strkey');

const REGISTRY_PATH = path.join(__dirname, '..', 'contract-addresses.json');
const VALID_NETWORKS = ['testnet', 'futurenet', 'mainnet'];
const HEX_64_REGEX = /^[a-fA-F0-9]{64}$/;
const STRING_FIELDS = ['contractId', 'wasmHash', 'admin', 'nativeToken', 'rpcUrl', 'passphrase', 'horizonUrl', 'explorerUrl'];

/** Returns a list of validation errors for parsed registry data. */
function validateRegistryData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return ['Registry must be a JSON object keyed by network'];
  }

  const errors = [];
  for (const net of VALID_NETWORKS) {
    const entry = data[net];
    if (!entry) {
      errors.push(`Missing entry for network '${net}'`);
      continue;
    }
    if (typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`[${net}] entry must be an object`);
      continue;
    }

    for (const field of STRING_FIELDS) {
      if (entry[field] !== undefined && typeof entry[field] !== 'string') {
        errors.push(`[${net}] ${field} must be a string`);
      }
    }

    const { contractId, wasmHash, rpcUrl, passphrase, horizonUrl } = entry;
    if (!rpcUrl || !passphrase || !horizonUrl) {
      errors.push(`[${net}] Missing network metadata (rpcUrl/passphrase/horizonUrl)`);
    }

    if (contractId && typeof contractId === 'string') {
      try {
        decodeContractId(contractId);
      } catch (err) {
        errors.push(`[${net}] contractId '${contractId}' is not a valid contract StrKey: ${err.message}`);
      }
    }

    if (wasmHash && !HEX_64_REGEX.test(wasmHash)) {
      errors.push(`[${net}] wasmHash '${wasmHash}' must be 64 hex characters`);
    }
  }
  return errors;
}

function validateRegistry(registryPath = REGISTRY_PATH) {
  if (!fs.existsSync(registryPath)) {
    console.error(`Error: Registry file not found at ${registryPath}`);
    process.exit(1);
  }

  let data;
  try {
    data = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
  } catch (err) {
    console.error(`Error parsing JSON in ${registryPath}: ${err.message}`);
    process.exit(1);
  }

  const errors = validateRegistryData(data);
  if (errors.length > 0) {
    for (const error of errors) console.error(`Validation Error ${error}`);
    console.error(`Registry validation failed!`);
    process.exit(1);
  }

  console.log(`Contract address registry validation PASSED.`);
}

if (require.main === module) {
  validateRegistry(process.argv[2]);
}

module.exports = { validateRegistryData };
