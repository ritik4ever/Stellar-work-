// Run with: node --test load-tests/test/*.test.js (needs @stellar/stellar-sdk resolvable)
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Contract, Keypair, StrKey, scValToNative, xdr } = require('@stellar/stellar-sdk');
const { postJobArgs, acceptJobArgs, postJobCall, acceptJobCall } = require('../lib/escrow-calls');

const client = Keypair.random().publicKey();
const token = StrKey.encodeContract(Buffer.alloc(32, 1));
const contract = new Contract(StrKey.encodeContract(Buffer.alloc(32, 2)));

test('post_job args match the contract ABI types and order', () => {
  const args = postJobArgs({ client, amount: 500n, description: 'Build a site', token, now: 1_000_000 });
  assert.deepEqual(
    args.map((arg) => arg.switch().name),
    ['scvAddress', 'scvI128', 'scvBytes', 'scvU32', 'scvU64', 'scvAddress']
  );
  assert.equal(scValToNative(args[0]), client);
  assert.equal(scValToNative(args[1]), 500n);
  assert.deepEqual(args[2].bytes(), crypto.createHash('sha256').update('Build a site').digest());
  assert.equal(scValToNative(args[3]), 12);
  assert.equal(scValToNative(args[4]), 1_000n + 7n * 24n * 3600n);
  assert.equal(scValToNative(args[5]), token);
});

test('post_job uses an explicit deadline when given', () => {
  const args = postJobArgs({ client, amount: 1, description: 'x', token, deadline: 99 });
  assert.equal(scValToNative(args[4]), 99n);
});

test('post_job rejects values the contract would reject', () => {
  assert.throws(() => postJobArgs({ client, amount: 0, description: 'x', token }), /positive/);
  assert.throws(() => postJobArgs({ client, amount: 1, description: '', token }), /empty/);
});

test('accept_job passes the freelancer address and u64 job id', () => {
  const args = acceptJobArgs(client, 5n);
  assert.deepEqual(args.map((arg) => arg.switch().name), ['scvAddress', 'scvU64']);
  assert.equal(scValToNative(args[0]), client);
  assert.equal(scValToNative(args[1]), 5n);
});

test('builds invokeContract operations for the right functions', () => {
  const functionName = (op) =>
    xdr.Operation.fromXDR(op.toXDR()).body().invokeHostFunctionOp().hostFunction().invokeContract()
      .functionName().toString();
  assert.equal(functionName(postJobCall(contract, { client, amount: 1, description: 'x', token })), 'post_job');
  assert.equal(functionName(acceptJobCall(contract, client, 1)), 'accept_job');
});
