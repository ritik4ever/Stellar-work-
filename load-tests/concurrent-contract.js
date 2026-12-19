/**
 * load-tests/concurrent-contract.js
 *
 * Simulates concurrent user load against the Soroban contract.
 * Focuses on two scenarios:
 * 1. Concurrent job postings (100+ simulated users posting jobs simultaneously).
 * 2. Concurrent accept_job for the same job (multiple freelancers attempting to accept at the exact same ledger).
 *
 * Every transaction is prepared, then signed, then submitted, and only counts
 * as a success once it is confirmed on-chain. The process exits non-zero when a
 * scenario invariant fails.
 *
 * Usage:
 *   node load-tests/concurrent-contract.js
 */

const { Keypair, TransactionBuilder, Networks, Contract, xdr, rpc, scValToNative } = require("@stellar/stellar-sdk");

// Configuration
const RPC_URL = process.env.RPC_URL || "https://soroban-testnet.stellar.org";
const NETWORK_PASSPHRASE = process.env.NETWORK_PASSPHRASE || Networks.TESTNET;
const FRIENDBOT_URL = process.env.FRIENDBOT_URL || "https://friendbot.stellar.org";
const CONTRACT_ID = process.env.CONTRACT_ID;
const NUM_POSTINGS = 100;
const NUM_FREELANCERS = 10; // For concurrent accept test
const FUNDING_BATCH_SIZE = 10;
const CONFIRM_TIMEOUT_MS = 60_000;
const CONFIRM_POLL_MS = 1_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Funds an account through friendbot and confirms it now exists. */
async function fundAccount(server, publicKey, fetchImpl = fetch) {
  const res = await fetchImpl(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    throw new Error(`Friendbot returned HTTP ${res.status} for ${publicKey}`);
  }
  await server.getAccount(publicKey);
}

/** Funds all accounts in batches; any failure aborts before measurement. */
async function fundAccounts(server, keypairs, fetchImpl = fetch) {
  for (let i = 0; i < keypairs.length; i += FUNDING_BATCH_SIZE) {
    const batch = keypairs.slice(i, i + FUNDING_BATCH_SIZE);
    await Promise.all(batch.map((kp) => fundAccount(server, kp.publicKey(), fetchImpl)));
  }
}

/**
 * Builds, prepares, signs and submits one operation, then polls until the
 * transaction is final. Preparation can change the fee and Soroban data, so the
 * signature must be made over the prepared transaction.
 */
async function submitAndConfirm(server, keypair, operation, { timeoutMs = CONFIRM_TIMEOUT_MS, pollMs = CONFIRM_POLL_MS } = {}) {
  const account = await server.getAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, { fee: "10000", networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(operation)
    .setTimeout(30)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(keypair);

  const sent = await server.sendTransaction(prepared);
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
    throw new Error(`Submission ${sent.status} for ${sent.hash}`);
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await server.getTransaction(sent.hash);
    if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return { hash: sent.hash, returnValue: result.returnValue };
    }
    if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction ${sent.hash} failed`);
    }
    await sleep(pollMs);
  }
  throw new Error(`Transaction ${sent.hash} not confirmed within ${timeoutMs}ms`);
}

/** Returns the invariant violations for the posting scenario. */
function checkPostingResults(results, expected) {
  const confirmed = results.filter((r) => r.status === "fulfilled").map((r) => r.value.jobId);
  const problems = [];
  if (confirmed.length !== expected) {
    problems.push(`expected ${expected} confirmed postings, got ${confirmed.length}`);
  }
  if (new Set(confirmed.map(String)).size !== confirmed.length) {
    problems.push("duplicate job IDs were returned");
  }
  return problems;
}

/** Returns the invariant violations for the contested accept scenario. */
function checkAcceptResults(results) {
  const winners = results.filter((r) => r.status === "fulfilled").length;
  return winners === 1 ? [] : [`expected exactly 1 confirmed accept, got ${winners}`];
}

async function simulateConcurrentPostings(server, contract, clients) {
  console.log(`Simulating ${NUM_POSTINGS} concurrent job postings...`);

  const results = await Promise.allSettled(
    clients.map(async (client, i) => {
      const { returnValue } = await submitAndConfirm(
        server,
        client,
        contract.call(
          "post_job",
          xdr.ScVal.scvString(`Concurrent Job ${i}`),
          xdr.ScVal.scvString("Description hash"),
          xdr.ScVal.scvString("0") // No deadline
        )
      );
      return { jobId: scValToNative(returnValue) };
    })
  );

  const failures = results.filter((r) => r.status === "rejected");
  console.log(`Results for ${NUM_POSTINGS} concurrent postings:`);
  console.log(`Confirmed: ${results.length - failures.length}`);
  console.log(`Failed: ${failures.length}`);
  failures.slice(0, 5).forEach((f) => console.log(`  - ${f.reason.message}`));
  return checkPostingResults(results, NUM_POSTINGS);
}

async function simulateConcurrentAccepts(server, contract, client, freelancers) {
  console.log(`\nSimulating ${NUM_FREELANCERS} concurrent job accepts for the same job...`);

  // 1. Post a single job and read its ID from the confirmed result.
  const posted = await submitAndConfirm(
    server,
    client,
    contract.call("post_job", xdr.ScVal.scvString("Contested Job"), xdr.ScVal.scvString("Hash"), xdr.ScVal.scvString("0"))
  );
  const jobId = BigInt(scValToNative(posted.returnValue));
  console.log(`Posted contested job ${jobId} (Tx: ${posted.hash})`);

  // 2. All freelancers try to accept it at the same time
  const results = await Promise.allSettled(
    freelancers.map((freelancer) =>
      submitAndConfirm(
        server,
        freelancer,
        contract.call("accept_job", xdr.ScVal.scvU64(new xdr.Uint64(jobId)))
      )
    )
  );

  const winners = results.filter((r) => r.status === "fulfilled").length;
  console.log(`Results for ${NUM_FREELANCERS} concurrent accepts:`);
  console.log(`Confirmed accepts: ${winners} (Expected: 1)`);
  console.log(`Rejected or failed: ${NUM_FREELANCERS - winners} (Expected: ${NUM_FREELANCERS - 1})`);
  return checkAcceptResults(results);
}

async function run() {
  if (!CONTRACT_ID) {
    throw new Error("Please set CONTRACT_ID environment variable.");
  }

  const server = new rpc.Server(RPC_URL, { allowHttp: RPC_URL.startsWith("http://") });
  const contract = new Contract(CONTRACT_ID);

  // Generate clients for postings and freelancers for accepts
  const clients = Array.from({ length: NUM_POSTINGS }).map(() => Keypair.random());
  const freelancers = Array.from({ length: NUM_FREELANCERS }).map(() => Keypair.random());

  console.log(`Funding ${clients.length + freelancers.length} accounts via ${FRIENDBOT_URL}...`);
  await fundAccounts(server, [...clients, ...freelancers]);
  console.log("Accounts funded and verified. Starting load test.");

  const problems = [
    ...(await simulateConcurrentPostings(server, contract, clients)),
    ...(await simulateConcurrentAccepts(server, contract, clients[0], freelancers)),
  ];

  if (problems.length > 0) {
    problems.forEach((p) => console.error(`FAILED: ${p}`));
    process.exitCode = 1;
    return;
  }
  console.log("Load tests completed: all invariants held.");
}

if (require.main === module) {
  run().catch((err) => {
    console.error("Load test failed:", err);
    process.exitCode = 1;
  });
}

module.exports = { fundAccount, fundAccounts, submitAndConfirm, checkPostingResults, checkAcceptResults };
