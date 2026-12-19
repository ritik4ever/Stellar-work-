// Run with: node --test scripts/test/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { decodeContractId, encodeContractId, isValidContractId } = require('../lib/strkey');
const { validateRegistryData } = require('../validate-registry');

const hash = Buffer.alloc(32, 7);
const VALID = encodeContractId(hash);

const network = (contractId) => ({
  contractId,
  rpcUrl: 'https://rpc.example',
  passphrase: 'Test SDF Network ; September 2015',
  horizonUrl: 'https://horizon.example',
});
const registry = (testnetId) => ({
  testnet: network(testnetId),
  futurenet: network(''),
  mainnet: network(''),
});

test('round-trips a contract ID', () => {
  assert.match(VALID, /^C[A-Z2-7]{55}$/);
  assert.deepEqual(decodeContractId(VALID), hash);
});

test('rejects digits outside the base32 alphabet', () => {
  assert.equal(isValidContractId(`C${'1'.repeat(55)}`), false);
  assert.equal(isValidContractId(VALID.slice(0, 55) + '8'), false);
});

test('rejects a bad checksum', () => {
  const last = VALID.at(-2) === 'A' ? 'B' : 'A';
  assert.throws(() => decodeContractId(VALID.slice(0, 54) + last + VALID.at(-1)), /checksum/);
});

test('rejects an account ID (wrong version byte)', () => {
  const account = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
  assert.throws(() => decodeContractId(account), /version byte/);
});

test('rejects the wrong length', () => {
  assert.throws(() => decodeContractId(VALID.slice(1)), /56 characters/);
});

test('registry accepts valid and empty contract IDs', () => {
  assert.deepEqual(validateRegistryData(registry(VALID)), []);
  assert.deepEqual(validateRegistryData(registry('')), []);
});

test('registry reports invalid IDs with network context', () => {
  const errors = validateRegistryData(registry(`C${'0'.repeat(55)}`));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^\[testnet\] contractId .* not a valid contract StrKey/);
});

test('registry rejects malformed shapes', () => {
  assert.deepEqual(validateRegistryData([]), ['Registry must be a JSON object keyed by network']);
  const data = registry(VALID);
  data.mainnet = 'oops';
  data.futurenet.rpcUrl = 42;
  const errors = validateRegistryData(data);
  assert.ok(errors.includes('[mainnet] entry must be an object'));
  assert.ok(errors.includes('[futurenet] rpcUrl must be a string'));
});
