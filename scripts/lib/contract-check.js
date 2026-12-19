/**
 * Post-deploy contract check: the configured contract ID must be a valid
 * contract StrKey, the RPC must serve the expected network, and the contract
 * instance must exist on-chain.
 */

const { decodeContractId } = require('./strkey');

const RPC_TIMEOUT_MS = 10_000;

/** Base64 XDR LedgerKey for a contract's persistent instance entry. */
function contractInstanceKey(contractId) {
  const hash = decodeContractId(contractId);
  const key = Buffer.alloc(48);
  key.writeInt32BE(6, 0); // LedgerEntryType CONTRACT_DATA
  key.writeInt32BE(1, 4); // ScAddressType CONTRACT
  hash.copy(key, 8);
  key.writeInt32BE(20, 40); // ScValType LEDGER_KEY_CONTRACT_INSTANCE
  key.writeInt32BE(1, 44); // ContractDataDurability PERSISTENT
  return key.toString('base64');
}

async function rpcCall(rpcUrl, method, params, fetchImpl) {
  const res = await fetchImpl(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${method} returned HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`${method} failed: ${body.error.message || 'unknown error'}`);
  return body.result;
}

async function verifyDeployedContract(config, { fetchImpl = fetch } = {}) {
  if (!config.contractId) throw new Error('no contract ID is configured');
  let key;
  try {
    key = contractInstanceKey(config.contractId);
  } catch (err) {
    throw new Error(`invalid contract ID '${config.contractId}': ${err.message}`);
  }

  if (config.passphrase) {
    const network = await rpcCall(config.rpcUrl, 'getNetwork', undefined, fetchImpl);
    if (network?.passphrase !== config.passphrase) {
      throw new Error(
        `RPC serves '${network?.passphrase}', expected '${config.passphrase}' (wrong network)`
      );
    }
  }

  const entries = await rpcCall(config.rpcUrl, 'getLedgerEntries', { keys: [key] }, fetchImpl);
  if (!entries?.entries?.length) {
    throw new Error(`contract ${config.contractId} has no instance on this network (not deployed)`);
  }
  return { latestLedger: entries.latestLedger };
}

module.exports = { contractInstanceKey, verifyDeployedContract };
