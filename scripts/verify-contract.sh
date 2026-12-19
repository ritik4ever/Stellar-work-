#!/usr/bin/env bash
set -euo pipefail

CONTRACT_ID="${1:-}"
NETWORK="${2:-testnet}"
WASM_FILE="${3:-}"

# Set VERIFY_BEST_EFFORT=1 to exit 0 (with an INCOMPLETE status) when the
# deployed hash cannot be fetched or StellarExpert does not accept the request.
BEST_EFFORT="${VERIFY_BEST_EFFORT:-0}"

if [[ -z "$CONTRACT_ID" ]]; then
  echo "Usage: $0 <contract-id> [network] [wasm-file]"
  echo ""
  echo "Arguments:"
  echo "  contract-id  The deployed contract ID on Stellar"
  echo "  network      Network name: testnet, mainnet (default: testnet)"
  echo "  wasm-file    Path to locally built WASM file (optional, auto-detected)"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
CONTRACT_DIR="$PROJECT_DIR/contracts/escrow"

if [[ -z "$WASM_FILE" ]]; then
  WASM_FILE="$CONTRACT_DIR/target/wasm32-unknown-unknown/release/escrow.wasm"
fi

if [[ ! -f "$WASM_FILE" ]]; then
  echo "Building contract WASM..."
  cd "$CONTRACT_DIR"
  soroban contract build
fi

if [[ ! -f "$WASM_FILE" ]]; then
  echo "Error: WASM file not found at $WASM_FILE"
  exit 1
fi

LOCAL_HASH=$(sha256sum "$WASM_FILE" | cut -d' ' -f1)
echo "Local WASM hash: $LOCAL_HASH"

case "$NETWORK" in
  testnet)
    RPC_URL="https://soroban-testnet.stellar.org"
    NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
    EXPLORER_URL="https://testnet.stellarexpert.io"
    ;;
  mainnet)
    RPC_URL="https://mainnet.sorobanrpc.com"
    NETWORK_PASSPHRASE="Public Global Stellar Network ; September 2015"
    EXPLORER_URL="https://stellarexpert.io"
    ;;
  *)
    echo "Error: Unknown network '$NETWORK'. Use testnet or mainnet."
    exit 1
    ;;
esac

echo "Fetching deployed contract hash from $NETWORK..."
DEPLOYED_WASM="$(mktemp)"
trap 'rm -f "$DEPLOYED_WASM"' EXIT
DEPLOYED_HASH=""
if soroban contract fetch \
  --id "$CONTRACT_ID" \
  --rpc-url "$RPC_URL" \
  --network-passphrase "$NETWORK_PASSPHRASE" \
  --out-file "$DEPLOYED_WASM" 2>/dev/null && [[ -s "$DEPLOYED_WASM" ]]; then
  DEPLOYED_HASH=$(sha256sum "$DEPLOYED_WASM" | cut -d' ' -f1)
fi

HASH_STATUS="not compared"
if [[ -z "$DEPLOYED_HASH" ]]; then
  echo "Warning: Could not fetch the deployed contract. Skipping hash comparison."
else
  echo "Deployed contract hash: $DEPLOYED_HASH"
  if [[ "$LOCAL_HASH" == "$DEPLOYED_HASH" ]]; then
    echo "Hashes match."
    HASH_STATUS="matched"
  else
    echo "Error: Hash mismatch. Local build does not match deployed contract."
    echo "  Local:    $LOCAL_HASH"
    echo "  Deployed: $DEPLOYED_HASH"
    exit 1
  fi
fi

echo ""
echo "Submitting verification to StellarExpert..."
VERIFY_PAYLOAD=$(cat <<EOF
{
  "contract_id": "$CONTRACT_ID",
  "network": "$NETWORK",
  "wasm_hash": "$LOCAL_HASH",
  "source_repository": "https://github.com/0xratnendra/Stellar-work-",
  "build_command": "soroban contract build",
  "rust_toolchain": "stable",
  "soroban_sdk_version": "21.7.7"
}
EOF
)

echo "$VERIFY_PAYLOAD"

VERIFY_ENDPOINT="${EXPLORER_URL}/api/contract/${CONTRACT_ID}/verify"
HTTP_RESPONSE=$(curl -sS --max-time 30 -w "\n%{http_code}" -X POST \
  -H "Content-Type: application/json" \
  -d "$VERIFY_PAYLOAD" \
  "$VERIFY_ENDPOINT" 2>/dev/null || printf '\n000')

HTTP_BODY=$(printf '%s\n' "$HTTP_RESPONSE" | sed '$d')
HTTP_CODE=$(printf '%s\n' "$HTTP_RESPONSE" | tail -n 1)

if [[ "$HTTP_CODE" == "200" || "$HTTP_CODE" == "201" || "$HTTP_CODE" == "202" ]]; then
  SUBMISSION_STATUS="accepted (HTTP $HTTP_CODE)"
  echo "Verification request accepted by StellarExpert."
  echo "View on StellarExpert: ${EXPLORER_URL}/contract/${CONTRACT_ID}"
elif [[ "$HTTP_CODE" == "000" ]]; then
  SUBMISSION_STATUS="failed (unreachable or timed out)"
  echo "Error: Could not reach StellarExpert API."
else
  SUBMISSION_STATUS="failed (HTTP $HTTP_CODE)"
  echo "Error: StellarExpert API returned HTTP $HTTP_CODE."
  echo "Response: $HTTP_BODY"
fi

echo ""
echo "Verification summary:"
echo "  Contract ID:     $CONTRACT_ID"
echo "  Network:         $NETWORK"
echo "  WASM Hash:       $LOCAL_HASH"
echo "  Hash comparison: $HASH_STATUS"
echo "  Submission:      $SUBMISSION_STATUS"

# "accepted" means StellarExpert took the request, not that verification has finished.
if [[ "$HASH_STATUS" == "matched" && "$SUBMISSION_STATUS" == accepted* ]]; then
  echo "Result: SUBMITTED (hash matched, request accepted)"
  exit 0
fi

echo "Manual verification may be required: ${EXPLORER_URL}/contract/${CONTRACT_ID}"
if [[ "$BEST_EFFORT" == "1" ]]; then
  echo "Result: INCOMPLETE (VERIFY_BEST_EFFORT=1, not failing)"
  exit 0
fi
echo "Result: FAILED"
exit 1
