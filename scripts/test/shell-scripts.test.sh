#!/usr/bin/env bash
# Tests verify-contract.sh and setup-devnet.sh against stubbed soroban, curl and
# docker commands. Run with: bash scripts/test/shell-scripts.test.sh
set -uo pipefail

SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SANDBOX="$(mktemp -d)"
trap 'rm -rf "$SANDBOX"' EXIT
FAILURES=0

ID_A="C$(printf 'A%.0s' {1..55})"
ID_B="C$(printf 'B%.0s' {1..55})"
ADMIN="GADMIN"

mkdir -p "$SANDBOX/bin"
cat > "$SANDBOX/bin/soroban" <<'STUB'
#!/usr/bin/env bash
args=" $* "
fn=""
seen=0
for a in "$@"; do
  if [[ $seen == 1 ]]; then fn=$a; break; fi
  [[ $a == "--" ]] && seen=1
done
case "$args" in
  *" contract build "*) exit 0 ;;
  *" contract fetch "*)
    [[ ${STUB_FETCH:-ok} == ok ]] || exit 1
    out=""; prev=""
    for a in "$@"; do [[ $prev == "--out-file" ]] && out=$a; prev=$a; done
    cp "$STUB_DEPLOYED_WASM" "$out" ;;
  *" contract deploy "*) echo "$STUB_CONTRACT_ID" ;;
  *" lab token wrap "*)
    case ${STUB_WRAP:-ok} in
      ok) echo "$STUB_TOKEN_ID" ;;
      exists) echo "error: contract already exists" >&2; exit 1 ;;
      *) echo "error: insufficient balance" >&2; exit 1 ;;
    esac ;;
  *" lab token id "*) echo "$STUB_TOKEN_ID" ;;
  *" contract invoke "*)
    case $fn in
      initialize) [[ ${STUB_INIT:-ok} == ok ]] || { echo "Error(Contract, #1)" >&2; exit 1; } ;;
      get_admin) echo "\"$STUB_ADMIN\"" ;;
      get_native_token) echo "\"$STUB_STORED_TOKEN\"" ;;
    esac ;;
  *) echo "unexpected soroban call: $*" >&2; exit 2 ;;
esac
STUB
cat > "$SANDBOX/bin/curl" <<'STUB'
#!/usr/bin/env bash
[[ "$*" == *friendbot* ]] && exit 0
[[ ${STUB_HTTP_CODE:-202} == unreachable ]] && exit 7
printf '{"status":"x"}\n%s' "${STUB_HTTP_CODE:-202}"
STUB
cat > "$SANDBOX/bin/docker" <<'STUB'
#!/usr/bin/env bash
echo stellar-devnet
STUB
chmod +x "$SANDBOX/bin/"*
export PATH="$SANDBOX/bin:$PATH"

check() {
  local name=$1 expected_status=$2 expected_text=$3 status=$4 output=$5
  if [[ $status -ne $expected_status ]] || [[ $output != *"$expected_text"* ]]; then
    echo "FAIL: $name (exit $status, expected $expected_status and '$expected_text')"
    echo "$output" | tail -5 | sed 's/^/    /'
    FAILURES=$((FAILURES + 1))
  else
    echo "ok: $name"
  fi
}

# ── verify-contract.sh ────────────────────────────────────────────────────────
WASM="$SANDBOX/escrow.wasm"
printf 'wasm' > "$WASM"
export STUB_DEPLOYED_WASM="$WASM"

verify() {
  local out
  out=$(env "$@" bash "$SCRIPTS/verify-contract.sh" "$ID_A" testnet "$WASM" 2>&1)
  echo "$?:$out"
}
run_verify() { local r; r=$(verify "${@:4}"); check "$1" "$2" "$3" "${r%%:*}" "${r#*:}"; }

run_verify "verify: matched hash and accepted request" 0 "Result: SUBMITTED" STUB_HTTP_CODE=202
run_verify "verify: HTTP 500 fails" 1 "Submission:      failed (HTTP 500)" STUB_HTTP_CODE=500
run_verify "verify: unreachable endpoint fails" 1 "failed (unreachable or timed out)" STUB_HTTP_CODE=unreachable
run_verify "verify: best effort reports incomplete" 0 "Result: INCOMPLETE" STUB_HTTP_CODE=500 VERIFY_BEST_EFFORT=1
run_verify "verify: unfetchable deployed wasm is not a success" 1 "Hash comparison: not compared" STUB_FETCH=fail STUB_HTTP_CODE=202
printf 'other' > "$SANDBOX/deployed.wasm"
run_verify "verify: hash mismatch fails" 1 "Hash mismatch" STUB_DEPLOYED_WASM="$SANDBOX/deployed.wasm"

# ── setup-devnet.sh ───────────────────────────────────────────────────────────
PROJECT="$SANDBOX/project"
mkdir -p "$PROJECT/scripts" "$PROJECT/contracts/escrow/target/wasm32-unknown-unknown/release"
cp "$SCRIPTS/setup-devnet.sh" "$PROJECT/scripts/"
printf 'wasm' > "$PROJECT/contracts/escrow/target/wasm32-unknown-unknown/release/escrow.wasm"

setup() {
  printf 'OLD_ENV=1\n' > "$PROJECT/.env.dev"
  printf '{"old":true}\n' > "$PROJECT/contract-addresses.json"
  local out
  out=$(env STUB_CONTRACT_ID="$ID_A" STUB_TOKEN_ID="$ID_B" STUB_ADMIN="$ADMIN" STUB_STORED_TOKEN="$ID_B" \
    ADMIN_ADDRESS="$ADMIN" "$@" bash "$PROJECT/scripts/setup-devnet.sh" 2>&1)
  echo "$?:$out"
}
untouched() { [[ "$(cat "$PROJECT/.env.dev")" == "OLD_ENV=1" && "$(cat "$PROJECT/contract-addresses.json")" == '{"old":true}' ]]; }
run_setup() {
  local name=$1 status=$2 text=$3 keep=$4 r
  r=$(setup "${@:5}")
  check "$name" "$status" "$text" "${r%%:*}" "${r#*:}"
  if [[ $keep == keep ]] && ! untouched; then echo "FAIL: $name overwrote config"; FAILURES=$((FAILURES + 1)); fi
}

run_setup "setup: success writes config" 0 "DevNet setup complete" write
grep -q "NEXT_PUBLIC_CONTRACT_ID=$ID_A" "$PROJECT/.env.dev" || { echo "FAIL: env not written"; FAILURES=$((FAILURES + 1)); }
run_setup "setup: existing native wrap is reused" 0 "Native asset contract already exists" write STUB_WRAP=exists
run_setup "setup: wrap failure aborts" 1 "native token wrap failed" keep STUB_WRAP=fail
run_setup "setup: invalid deploy output aborts" 1 "not a valid contract ID" keep STUB_CONTRACT_ID=oops
run_setup "setup: initialize failure aborts" 1 "initialize failed" keep STUB_INIT=fail STUB_ADMIN=GOTHER
run_setup "setup: already initialized with our config continues" 0 "Already initialized" write STUB_INIT=fail
run_setup "setup: initialized with another token aborts" 1 "initialize failed" keep STUB_INIT=fail STUB_STORED_TOKEN="$ID_A"

echo
if [[ $FAILURES -gt 0 ]]; then echo "$FAILURES failure(s)"; exit 1; fi
echo "all passed"
