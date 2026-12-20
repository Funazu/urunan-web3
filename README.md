# Urunan — On-chain crowdfunding with built-in refunds

Urunan is a crowdfunding dApp on Ethereum Sepolia. A creator sets a funding goal
and a deadline in one transaction. Donations sit in the smart contract — not in
the creator's wallet. If the goal is met by the deadline, the creator withdraws.
If it falls short, every donor claims their own refund.

Public site: _filled in after deploy — `https://...vercel.app`_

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

## Production notes

- Run the API as a long-lived Node process (`cd api && npm install && npm run start`)
  against a hosted Postgres. Set `DATABASE_URL`, `RPC_URL`, `URUNAN_ADDRESS`,
  `START_BLOCK`. The schema in `api/schema.sql` is idempotent.
- Deploy `web` to Vercel with `NEXT_PUBLIC_URUNAN_ADDRESS` and
  `NEXT_PUBLIC_API_URL` pointing at the public API URL. `NEXT_PUBLIC_RPC_URL`
  is optional; the default is the public Sepolia RPC.
- The frontend reads wallet state after hydration and disables multicall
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
