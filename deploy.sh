#!/usr/bin/env bash
# Deploy Urunan lalu tulis deployments/sepolia.json + env untuk api & web.
# Butuh password keystore Foundry (diminta interaktif oleh forge).
set -euo pipefail

cd "$(dirname "$0")"

FORGE=${FORGE:-/opt/homebrew/bin/forge}
RPC=${RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}
ACCOUNT=${ACCOUNT:-julio}

echo "== compile"
$FORGE build >/dev/null

echo "== deploy Urunan (account: $ACCOUNT)"
OUT=$($FORGE create src/Urunan.sol:Urunan \
  --rpc-url "$RPC" \
  --account "$ACCOUNT" \
  --broadcast \
  --json)

ADDR=$(printf '%s' "$OUT" | python3 -c 'import sys,json;print(json.load(sys.stdin)["deployedTo"])')
TX=$(printf '%s' "$OUT" | python3 -c 'import sys,json;print(json.load(sys.stdin)["transactionHash"])')

echo "== tunggu receipt"
BLOCK=$(python3 - "$RPC" "$TX" <<'PY'
import json, sys, time, urllib.request
rpc, tx = sys.argv[1], sys.argv[2]
def call(method, params):
    req = urllib.request.Request(
        rpc,
        json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
        {"content-type": "application/json"},
    )
    return json.load(urllib.request.urlopen(req))
for _ in range(60):
    r = call("eth_getTransactionReceipt", [tx]).get("result")
    if r:
        print(int(r["blockNumber"], 16))
        raise SystemExit(0)
    time.sleep(1)
raise SystemExit("receipt tidak muncul")
PY
)

mkdir -p deployments
cat > deployments/sepolia.json <<EOF
{
  "network": "sepolia",
  "chainId": 11155111,
  "contract": "Urunan",
  "address": "$ADDR",
  "tx": "$TX",
  "block": $BLOCK
}
EOF

if [ -d api ]; then
  if [ -f api/.env ]; then
    python3 - "$ADDR" "$BLOCK" "$RPC" <<'PY'
import sys
addr, block, rpc = sys.argv[1:4]
path = "api/.env"
env = {}
order = ["DATABASE_URL", "RPC_URL", "URUNAN_ADDRESS", "START_BLOCK", "PORT"]
for line in open(path):
    line = line.strip()
    if line and "=" in line and not line.startswith("#"):
        k, v = line.split("=", 1)
        env[k] = v
env["RPC_URL"] = rpc
env["URUNAN_ADDRESS"] = addr
env["START_BLOCK"] = block
env.setdefault("DATABASE_URL", "postgres://admin:admin123@localhost:5432/urunan")
env.setdefault("PORT", "3101")
with open(path, "w") as f:
    for k in order + [k for k in env if k not in order]:
        if k in env:
            f.write(f"{k}={env[k]}\n")
PY
  else
    cat > api/.env <<EOF
DATABASE_URL=postgres://admin:admin123@localhost:5432/urunan
RPC_URL=$RPC
URUNAN_ADDRESS=$ADDR
START_BLOCK=$BLOCK
PORT=3101
EOF
  fi
fi

if [ -d web ]; then
  cat > web/.env.local <<EOF
NEXT_PUBLIC_URUNAN_ADDRESS=$ADDR
NEXT_PUBLIC_API_URL=http://localhost:3101
EOF
fi

echo
echo "urunan  : $ADDR"
echo "tx      : $TX"
echo "block   : $BLOCK"
echo "sepolia : https://sepolia.etherscan.io/address/$ADDR"
