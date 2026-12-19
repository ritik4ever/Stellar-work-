// Run with: node --test scripts/test/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { encodeContractId } = require('../lib/strkey');
const { contractInstanceKey, verifyDeployedContract } = require('../lib/contract-check');

const CONTRACT_ID = encodeContractId(Buffer.alloc(32, 9));
const PASSPHRASE = 'Test SDF Network ; September 2015';
const config = (overrides = {}) => ({
  contractId: CONTRACT_ID,
  rpcUrl: 'https://rpc.example',
  passphrase: PASSPHRASE,
  ...overrides,
});

/** Fake fetch answering JSON-RPC methods from a map. */
function rpc(results, { status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    return { ok: status === 200, status, json: async () => results[method] };
  };
  return { fetchImpl, calls };
}

const deployed = {
  getNetwork: { result: { passphrase: PASSPHRASE } },
  getLedgerEntries: { result: { entries: [{ xdr: 'AAAA' }], latestLedger: 42 } },
};

test('builds the contract instance ledger key', () => {
  const key = Buffer.from(contractInstanceKey(CONTRACT_ID), 'base64');
  assert.equal(key.length, 48);
  assert.equal(key.readInt32BE(0), 6);
  assert.deepEqual(key.subarray(8, 40), Buffer.alloc(32, 9));
  assert.equal(key.readInt32BE(40), 20);
});

test('passes for an initialized contract on the expected network', async () => {
  const { fetchImpl, calls } = rpc(deployed);
  assert.deepEqual(await verifyDeployedContract(config(), { fetchImpl }), { latestLedger: 42 });
  assert.deepEqual(calls[1].params, { keys: [contractInstanceKey(CONTRACT_ID)] });
});

test('fails when no contract ID is configured', async () => {
  await assert.rejects(verifyDeployedContract(config({ contractId: '' })), /no contract ID/);
});

test('fails for a syntactically invalid ID without calling RPC', async () => {
  const { fetchImpl, calls } = rpc(deployed);
  await assert.rejects(
    verifyDeployedContract(config({ contractId: `C${'1'.repeat(55)}` }), { fetchImpl }),
    /invalid contract ID/
  );
  assert.equal(calls.length, 0);
});

test('fails for a valid ID that is not deployed', async () => {
  const { fetchImpl } = rpc({ ...deployed, getLedgerEntries: { result: { entries: [] } } });
  await assert.rejects(verifyDeployedContract(config(), { fetchImpl }), /not deployed/);
});

test('fails on the wrong network', async () => {
  const { fetchImpl } = rpc({ ...deployed, getNetwork: { result: { passphrase: 'Other' } } });
  await assert.rejects(verifyDeployedContract(config(), { fetchImpl }), /wrong network/);
});

test('fails on RPC errors', async () => {
  const { fetchImpl } = rpc({ getNetwork: { error: { message: 'boom' } } });
  await assert.rejects(verifyDeployedContract(config(), { fetchImpl }), /getNetwork failed: boom/);
  const http = rpc(deployed, { status: 503 });
  await assert.rejects(verifyDeployedContract(config(), { fetchImpl: http.fetchImpl }), /HTTP 503/);
});
