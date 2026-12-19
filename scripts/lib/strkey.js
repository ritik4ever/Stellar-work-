/**
 * Minimal Stellar StrKey helpers for contract IDs ("C..."), so the scripts can
 * validate IDs without installing the Stellar SDK. A contract StrKey is base32
 * of: version byte (2 << 3), 32-byte contract hash, CRC16-XModem (little-endian).
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const CONTRACT_VERSION_BYTE = 2 << 3;

function crc16xmodem(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function base32Encode(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(text) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of text) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) throw new Error(`invalid base32 character '${char}'`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Returns the 32-byte contract hash, or throws with the reason the ID is invalid. */
function decodeContractId(contractId) {
  if (typeof contractId !== 'string') throw new Error('contract ID must be a string');
  if (contractId.length !== 56) throw new Error('contract ID must be 56 characters');
  const raw = base32Decode(contractId);
  if (raw[0] !== CONTRACT_VERSION_BYTE) throw new Error('not a contract StrKey (wrong version byte)');
  const payload = raw.subarray(0, 33);
  const checksum = raw.readUInt16LE(33);
  if (crc16xmodem(payload) !== checksum) throw new Error('checksum mismatch');
  return Buffer.from(raw.subarray(1, 33));
}

function encodeContractId(hash) {
  if (hash.length !== 32) throw new Error('contract hash must be 32 bytes');
  const payload = Buffer.concat([Buffer.from([CONTRACT_VERSION_BYTE]), hash]);
  const checksum = Buffer.alloc(2);
  checksum.writeUInt16LE(crc16xmodem(payload));
  return base32Encode(Buffer.concat([payload, checksum]));
}

function isValidContractId(contractId) {
  try {
    decodeContractId(contractId);
    return true;
  } catch {
    return false;
  }
}

module.exports = { decodeContractId, encodeContractId, isValidContractId };
