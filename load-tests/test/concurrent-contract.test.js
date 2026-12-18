// Run with: node --test load-tests/test/*.test.js (needs @stellar/stellar-sdk resolvable)
const test = require('node:test');
const assert = require('node:assert/strict');
const { Account, Keypair, Networks, Operation, TransactionBuilder, nativeToScVal } = require('@stellar/stellar-sdk');
const {
  fundAccount,
  submitAndConfirm,
  checkPostingResults,
  checkAcceptResults,
} = require('../concurrent-contract');

const keypair = Keypair.random();
const operation = Operation.bumpSequence({ bumpTo: '1' });

/** Stub RPC server whose preparation changes the transaction body. */
function stubServer({ sendStatus = 'PENDING', statuses = ['SUCCESS'] } = {}) {
  const server = {
    submitted: null,
    getAccount: async (id) => new Account(id, '1'),
    prepareTransaction: async (tx) =>
      TransactionBuilder.cloneFrom(tx, { fee: '20000', networkPassphrase: Networks.TESTNET }).build(),
    sendTransaction: async (tx) => {
      server.submitted = tx;
      return { status: sendStatus, hash: 'abc' };
    },
    getTransaction: async () => {
      const status = statuses.length > 1 ? statuses.shift() : statuses[0];
      return { status, returnValue: nativeToScVal(7, { type: 'u64' }) };
    },
  };
  return server;
}

test('signs the prepared transaction, not the original body', async () => {
  const server = stubServer();
  await submitAndConfirm(server, keypair, operation, { pollMs: 1 });
  const tx = server.submitted;
  assert.equal(tx.fee, '20000');
  assert.equal(tx.signatures.length, 1);
  assert.ok(keypair.verify(tx.hash(), tx.signatures[0].signature()));
});

test('waits for confirmation and returns the result value', async () => {
  const server = stubServer({ statuses: ['NOT_FOUND', 'NOT_FOUND', 'SUCCESS'] });
  const { returnValue } = await submitAndConfirm(server, keypair, operation, { pollMs: 1 });
  assert.equal(returnValue.u64().toString(), '7');
});

test('rejected submissions and failed transactions are not successes', async () => {
  await assert.rejects(
    submitAndConfirm(stubServer({ sendStatus: 'ERROR' }), keypair, operation, { pollMs: 1 }),
    /Submission ERROR/
  );
  await assert.rejects(
    submitAndConfirm(stubServer({ statuses: ['FAILED'] }), keypair, operation, { pollMs: 1 }),
    /failed/
  );
  await assert.rejects(
    submitAndConfirm(stubServer({ statuses: ['NOT_FOUND'] }), keypair, operation, {
      pollMs: 1,
      timeoutMs: 20,
    }),
    /not confirmed/
  );
});

test('funding fails loudly when friendbot or the account lookup fails', async () => {
  const server = stubServer();
  await assert.rejects(
    fundAccount(server, keypair.publicKey(), async () => ({ ok: false, status: 400 })),
    /HTTP 400/
  );
  server.getAccount = async () => {
    throw new Error('Account not found');
  };
  await assert.rejects(fundAccount(server, keypair.publicKey(), async () => ({ ok: true })), /not found/);
});

const ok = (value) => ({ status: 'fulfilled', value });
const fail = { status: 'rejected', reason: new Error('x') };

test('posting invariants: every posting confirmed with a unique job ID', () => {
  assert.deepEqual(checkPostingResults([ok({ jobId: 1n }), ok({ jobId: 2n })], 2), []);
  assert.equal(checkPostingResults([ok({ jobId: 1n }), fail], 2).length, 1);
  assert.match(checkPostingResults([ok({ jobId: 1n }), ok({ jobId: 1n })], 2)[0], /duplicate/);
});

test('accept invariant: exactly one winner', () => {
  assert.deepEqual(checkAcceptResults([ok({}), fail, fail]), []);
  assert.match(checkAcceptResults([fail, fail])[0], /got 0/);
  assert.match(checkAcceptResults([ok({}), ok({})])[0], /got 2/);
});
