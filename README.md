# Urunan — On-chain crowdfunding with built-in refunds

Urunan is a crowdfunding dApp on Ethereum Sepolia. A creator sets a funding goal
and a deadline in one transaction. Donations sit in the smart contract — not in
the creator's wallet. If the goal is met by the deadline, the creator withdraws.
If it falls short, every donor claims their own refund.

Live site: https://urunan-web3.vercel.app  
API: https://urunan-web3-be.vercel.app/health  
Contract (Sepolia): [`0x1045d550fdF7d4DdD7198aAea7c110e9919eA26A`](https://sepolia.etherscan.io/address/0x1045d550fdF7d4DdD7198aAea7c110e9919eA26A)

## Why it's interesting

Most donation platforms ask you to trust the operator with the money. Urunan
moves two promises into code that anyone can verify:

1. The creator cannot touch donations before the goal is met.
2. If the goal is not met, each donor can pull their own ETH back.

There is no admin, no owner, no upgrade function, and no sweep function.

## Rules enforced by the contract

| Rule | Value |
|---|---|
| Create | `createCampaign(title, description, imageUrl, goal, durationSeconds)` |
| Duration | 60 seconds – 30 days |
| Field limits | title 100 / description 500 / image URL 300 chars |
| Donate | `donate(id, note)` before deadline, `msg.value > 0`, note ≤ 200 chars |
| Creator donation | rejected (`creator cannot donate`) |
| Goal met, after deadline | `withdraw(id)` — callable by **anyone**, payout always goes to the creator, once |
| Payout fails (creator is a contract that rejects ETH) | amount parked in `pendingProceeds`, creator pulls via `claimProceeds(id)` |
| Goal missed, after deadline | each donor calls `claimRefund(id)` — pull pattern, refunds all their donations to that campaign |
| Withdraw when goal missed | rejected (`goal not reached`) |
| Refund when goal met | rejected (`goal reached`) |
| Reentrancy | `nonReentrant` + checks-effects-interactions on every ETH out |

## Architecture

```
create / donate / withdraw / claimRefund   →   Urunan.sol (Sepolia)
                                                   │ events
                                                   ▼
                                    NestJS indexer → Postgres
                                                   │
                                                   ▼
   /            ← API: list, filters, sorting, donor wall, counts
   /c/[id]      ← money state (raised, refundable, pendingProceeds) read directly from the contract
   /create      ← one transaction, then redirect to the new campaign
```

**Rule: listings and aggregations come from the indexer; money decisions come
from the chain.** The Donate / Withdraw / Claim buttons read `getCampaign`,
`refundable` and `pendingProceeds` straight from the contract over RPC, so a
stale cache can never enable a transaction that would revert.

### Events

| Event | Payload |
|---|---|
| `CampaignCreated(indexed id, indexed creator, title, goal, deadline)` | `description` and `imageUrl` are read from storage via `eth_call` when indexing |
| `Donated(indexed id, indexed donor, amount, raised, note)` | `note` lives in the log, not in contract storage |
| `Withdrawn(indexed id, indexed creator, amount)` | finalization of a successful campaign |
| `ProceedsClaimed(indexed id, amount)` | fallback payout pull |
| `Refunded(indexed id, indexed donor, amount)` | refund |

### API (NestJS + Postgres)

| Route | What it returns |
|---|---|
| `GET /campaigns?status=active\|success\|failed&sort=newest\|ending\|most-funded&limit&offset` | paginated list with raised amount, donor count, withdrawn flag, status |
| `GET /campaigns/:id` | single campaign with aggregates |
| `GET /campaigns/:id/donations?limit=` | newest donations (donor wall) |
| `GET /health` | `{ ok, rpc, lastIndexedBlock, chainHead, lag, lastError }` |

The indexer batches `getLogs` in 5,000-block chunks, retries when the public RPC
head lags behind `eth_blockNumber`, inserts idempotently (`ON CONFLICT DO
NOTHING` on `(tx_hash, log_index)`), and rewinds 10 blocks if the stored block
hash no longer matches the chain. Wei amounts are stored as `numeric(78,0)`.

**Sync on demand.** Every API request runs an incremental sync before querying
Postgres, so there is no background worker or cron. Concurrent requests on one
instance share the in-flight sync; across serverless instances a Postgres
advisory lock (`pg_try_advisory_lock`) lets only one index at a time and makes
the others wait briefly, so responses never go out behind chain head. That is
what lets the API run as a Vercel serverless function.

## Repo layout

```
src/Urunan.sol          single contract, no factory, no admin
test/Urunan.t.sol       22 Foundry tests, no forge-std dependency
deploy.sh               forge create + writes deployments/sepolia.json and env files
api/                    NestJS indexer + REST API (port 3101)
web/                    Next.js 16 + wagmi + viem frontend (port 3100)
SPEC.md                 design notes (Indonesian)
```

## Run locally

Prerequisites: Foundry (`forge`, `anvil`, `cast`), Node 22, Docker
(Postgres 17), a browser wallet with Sepolia ETH.

### 1. Contract tests

```bash
forge test
```

### 2. Local chain + deploy + indexer

```bash
# Postgres
docker run -d --name pgsql -e POSTGRES_USER=admin -e POSTGRES_PASSWORD=admin123 \
  -e POSTGRES_DB=urunan -p 5432:5432 postgres:17-alpine
docker exec -i pgsql psql -U admin -d urunan < api/schema.sql

# Local chain
anvil --port 8546 &

# Deploy (anvil account #0)
forge create src/Urunan.sol:Urunan \
  --rpc-url http://127.0.0.1:8546 \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \
  --broadcast
```

Then set `api/.env` (copy `api/.env.example`): `RPC_URL=http://127.0.0.1:8546`,
`URUNAN_ADDRESS=<deployed>`, `START_BLOCK=<deploy block>`.

```bash
cd api && npm install && npm run dev      # http://localhost:3101

cd web && npm install
cat > .env.local <<EOF
NEXT_PUBLIC_URUNAN_ADDRESS=<deployed>
NEXT_PUBLIC_API_URL=http://localhost:3101
NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8546
EOF
npm run dev -- -p 3100                    # http://localhost:3100
```

### 3. Sepolia deploy

```bash
./deploy.sh    # uses forge keystore account "julio", prompts for its password
```

It writes `deployments/sepolia.json`, updates `api/.env` (address, start block,
Sepolia RPC) and `web/.env.local`.

## Deploy (Sepolia + Neon + Vercel)

Two Vercel projects point at the same GitHub repo, plus a free Neon Postgres.
No credit card needed on any of them.

### 1. Contract

```bash
./deploy.sh   # writes deployments/sepolia.json, api/.env, web/.env.local
```

### 2. Database (Neon)

Create a project at neon.tech, copy the connection string (with
`?sslmode=require`), then apply the schema once:

```bash
export DATABASE_URL="postgresql://...neon.tech/neondb?sslmode=require"
docker run --rm -i postgres:17-alpine psql "$DATABASE_URL" -f - < api/schema.sql
```

### 3. API (Vercel project #1)

Import the repo, set **Root Directory** to `api`, and add environment variables:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon connection string (pooled endpoint is fine) |
| `RPC_URL` | `https://ethereum-sepolia-rpc.publicnode.com` |
| `URUNAN_ADDRESS` | `address` from `deployments/sepolia.json` |
| `START_BLOCK` | `block` from `deployments/sepolia.json` |

`api/vercel.json` rewrites every path to the NestJS handler in
`api/api/index.ts`, which restores the original path from the `__path` query
param and reuses one warm Nest application per function instance. Check
`https://<api-project>.vercel.app/health`.

### 4. Web (Vercel project #2)

Import the same repo, set **Root Directory** to `web`, and add:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_URUNAN_ADDRESS` | `address` from `deployments/sepolia.json` |
| `NEXT_PUBLIC_API_URL` | `https://<api-project>.vercel.app` |
| `NEXT_PUBLIC_RPC_URL` | optional; defaults to the public Sepolia RPC |

The frontend reads wallet state after hydration and disables multicall
batching, so it works on any Sepolia RPC.

## Known limitations

- Unclaimed refunds stay in the contract forever; with no admin, nobody can
  sweep them. That is the direct cost of having no one who can take the money.
- Reaching the goal does not guarantee the funds are spent as promised. The
  contract guarantees the goal and deadline, not the use of funds. Milestone
  escrow would be the product fix.
- A creator can still self-fund from another wallet to push a campaign over the
  goal (Sybil self-funding). The contract only blocks the creator's own address
  from donating.
- A payout to a creator contract that always rejects ETH is parked in
  `pendingProceeds` until that contract can receive it.
- Native ETH only. A mainnet version would need ERC-20 stablecoins and a fiat
  on-ramp.
- Not audited. No moderation: anyone can create a campaign.

## Tests

`forge test` runs 22 tests covering creation validation, donations, deadline
rules, withdraw by a third party, payout-failure fallback with
`pendingProceeds`/`claimProceeds`, pull refunds, reentrancy attempts, and
rejecting-creator contracts.
