/**
 * Typed escrow contract calls for the Node load tests, matching the current
 * contract ABI:
 *   post_job(client: Address, amount: i128, desc_hash: BytesN<32>,
 *            description_payload_len: u32, deadline: u64, token: Address) -> u64
 *   accept_job(freelancer: Address, job_id: u64)
 */

const crypto = require("crypto");
const { Address, nativeToScVal, xdr } = require("@stellar/stellar-sdk");

const DEFAULT_DEADLINE_SECONDS = 7 * 24 * 60 * 60;

/** SHA-256 commitment and byte length of a job description. */
function descriptionCommitment(description) {
  const payload = Buffer.from(description, "utf8");
  if (payload.length === 0) throw new Error("description must not be empty");
  return { hash: crypto.createHash("sha256").update(payload).digest(), length: payload.length };
}

function postJobArgs({ client, amount, description, token, deadline, now = Date.now() }) {
  const value = BigInt(amount);
  if (value <= 0n) throw new Error("amount must be positive");
  const { hash, length } = descriptionCommitment(description);
  const due = deadline ?? Math.floor(now / 1000) + DEFAULT_DEADLINE_SECONDS;
  return [
    new Address(client).toScVal(),
    nativeToScVal(value, { type: "i128" }),
    xdr.ScVal.scvBytes(hash),
    nativeToScVal(length, { type: "u32" }),
    nativeToScVal(BigInt(due), { type: "u64" }),
    new Address(token).toScVal(),
  ];
}

function acceptJobArgs(freelancer, jobId) {
  return [new Address(freelancer).toScVal(), nativeToScVal(BigInt(jobId), { type: "u64" })];
}

const postJobCall = (contract, params) => contract.call("post_job", ...postJobArgs(params));
const acceptJobCall = (contract, freelancer, jobId) =>
  contract.call("accept_job", ...acceptJobArgs(freelancer, jobId));

module.exports = { descriptionCommitment, postJobArgs, acceptJobArgs, postJobCall, acceptJobCall };
