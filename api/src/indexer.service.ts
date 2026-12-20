import { Inject, Injectable, Logger } from "@nestjs/common";
import type { PoolClient } from "pg";
import { createPublicClient, decodeEventLog, http } from "viem";
import { sepolia } from "viem/chains";
import { DbService } from "./db.service";
import { URUNAN_ABI } from "./abi";

const BATCH_SIZE = 5000n;
const REORG_REWIND = 10n;
/// Postgres advisory lock id: only one instance indexes at a time.
const SYNC_LOCK_ID = 84201337;

interface CampaignRow {
  id: string;
  creator: string;
  title: string;
  description: string;
  imageUrl: string;
  goal: string;
  deadline: string;
  blockNumber: string;
  blockHash: string;
  txHash: string;
  logIndex: number;
}

interface DonationRow {
  campaignId: string;
  donor: string;
  amount: string;
  note: string;
  blockNumber: string;
  blockHash: string;
  blockTime: Date;
  txHash: string;
  logIndex: number;
}

interface WithdrawalRow {
  campaignId: string;
  caller: string;
  amount: string;
  blockNumber: string;
  txHash: string;
  logIndex: number;
}

interface RefundRow {
  campaignId: string;
  donor: string;
  amount: string;
  blockNumber: string;
  txHash: string;
  logIndex: number;
}

@Injectable()
export class IndexerService {
  private readonly logger = new Logger(IndexerService.name);
  private readonly address = process.env.URUNAN_ADDRESS as `0x${string}`;
  private readonly startBlock = BigInt(process.env.START_BLOCK ?? "0");
  private readonly client = createPublicClient({
    chain: sepolia,
    transport: http(process.env.RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com"),
  });

  private inflight: Promise<void> | null = null;
  latestChainBlock: bigint | null = null;
  lastError: string | null = null;

  constructor(@Inject(DbService) private readonly db: DbService) {}

  /// Sync on demand: called at the start of every API request. Serverless
  /// functions have no long-lived process, so there is no background loop —
  /// the response never goes out before the index is caught up to chain head.
  async syncOnRequest() {
    if (!this.address) {
      this.lastError = "URUNAN_ADDRESS belum diisi";
      return;
    }
    // Same instance: concurrent requests share the in-flight sync and wait.
    if (this.inflight) return this.inflight;
    this.inflight = this.lockedSync().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async lockedSync() {
    let lockClient: PoolClient | null = null;
    try {
      lockClient = await this.db.pool.connect();
      // Different instances: wait briefly for the Postgres advisory lock so
      // this request still returns fresh data after the other one finishes.
      let locked = false;
      for (let attempt = 0; attempt < 10; attempt++) {
        const res = await lockClient.query<{ ok: boolean }>(
          "SELECT pg_try_advisory_lock($1) AS ok",
          [SYNC_LOCK_ID]
        );
        if (res.rows[0]?.ok) {
          locked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      if (!locked) return;
      try {
        await this.syncOnce();
        this.lastError = null;
      } finally {
        await lockClient.query("SELECT pg_advisory_unlock($1)", [SYNC_LOCK_ID]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.logger.error(`Sync failed: ${msg}`);
    } finally {
      lockClient?.release();
    }
  }

  private async syncOnce() {
    const latest = await this.client.getBlockNumber();
    this.latestChainBlock = latest;

    const stateRes = await this.db.pool.query<{
      last_block: string;
      last_block_hash: string;
    }>("SELECT last_block, last_block_hash FROM indexer_state WHERE id = 1");

    let lastBlock =
      stateRes.rows.length > 0 ? BigInt(stateRes.rows[0].last_block) : this.startBlock - 1n;
    const lastBlockHash = stateRes.rows.length > 0 ? stateRes.rows[0].last_block_hash : "";

    // Reorg: kalau hash blok terakhir di DB tidak cocok dengan chain, mundur lalu index ulang.
    if (lastBlock >= this.startBlock && lastBlockHash) {
      const chainBlock = await this.client.getBlock({ blockNumber: lastBlock });
      if (chainBlock.hash !== lastBlockHash) {
        const rewindTo =
          lastBlock - REORG_REWIND >= this.startBlock
            ? lastBlock - REORG_REWIND
            : this.startBlock - 1n;
        this.logger.warn(`Reorg terdeteksi di blok ${lastBlock}. Rollback ke ${rewindTo}`);
        const rewindHash =
          rewindTo >= this.startBlock
            ? (await this.client.getBlock({ blockNumber: rewindTo })).hash
            : "";

        const pg = await this.db.pool.connect();
        try {
          await pg.query("BEGIN");
          await pg.query("DELETE FROM donations WHERE block_number > $1", [rewindTo.toString()]);
          await pg.query("DELETE FROM refunds WHERE block_number > $1", [rewindTo.toString()]);
          await pg.query("DELETE FROM withdrawals WHERE block_number > $1", [rewindTo.toString()]);
          await pg.query("DELETE FROM campaigns WHERE block_number > $1", [rewindTo.toString()]);
          await pg.query(
            `UPDATE indexer_state
             SET last_block = $1, last_block_hash = $2, updated_at = now()
             WHERE id = 1`,
            [rewindTo.toString(), rewindHash]
          );
          await pg.query("COMMIT");
        } catch (e) {
          await pg.query("ROLLBACK");
          throw e;
        } finally {
          pg.release();
        }
        lastBlock = rewindTo;
      }
    }

    let from = lastBlock + 1n;
    while (from <= latest) {
      const to = from + BATCH_SIZE - 1n < latest ? from + BATCH_SIZE - 1n : latest;

      // RPC publik di belakang load balancer: node yang menjawab eth_getLogs bisa
      // lebih rendah dari yang menjawab eth_blockNumber. Turunkan batas atas.
      let upper = to;
      let logs;
      while (true) {
        try {
          logs = await this.client.getLogs({
            address: this.address,
            fromBlock: from,
            toBlock: upper,
          });
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!/beyond current head|header not found|unknown block/i.test(msg)) {
            throw err;
          }
          upper -= 1n;
          if (upper < from) {
            this.logger.warn(`Rentang ${from}..${to} belum tersedia di RPC, coba lagi nanti`);
            return;
          }
        }
      }

      const toBlock = await this.client.getBlock({ blockNumber: upper });
      const blockTimes = new Map<string, Date>();

      const campaigns: CampaignRow[] = [];
      const donations: DonationRow[] = [];
      const withdrawals: WithdrawalRow[] = [];
      const refunds: RefundRow[] = [];

      for (const log of logs) {
        if (!log.topics || log.topics.length === 0) continue;
        let ev;
        try {
          ev = decodeEventLog({ abi: URUNAN_ABI, data: log.data, topics: log.topics });
        } catch {
          continue;
        }
        const blockNumber = log.blockNumber ?? upper;
        const blockHash = log.blockHash ?? toBlock.hash;
        const txHash = log.transactionHash;
        const logIndex = log.logIndex ?? 0;

        switch (ev.eventName) {
          case "CampaignCreated": {
            const id = ev.args.id;
            // description & imageUrl tidak ada di event; baca dari storage kontrak.
            const c = (await this.client.readContract({
              address: this.address,
              abi: URUNAN_ABI,
              functionName: "getCampaign",
              args: [id],
            })) as unknown as {
              creator: string;
              title: string;
              description: string;
              imageUrl: string;
              goal: bigint;
              deadline: bigint;
            };
            campaigns.push({
              id: id.toString(),
              creator: c.creator,
              title: c.title,
              description: c.description,
              imageUrl: c.imageUrl,
              goal: c.goal.toString(),
              deadline: c.deadline.toString(),
              blockNumber: blockNumber.toString(),
              blockHash,
              txHash,
              logIndex,
            });
            break;
          }
          case "Donated": {
            const bnKey = blockNumber.toString();
            let blockTime = blockTimes.get(bnKey);
            if (!blockTime) {
              const blk = await this.client.getBlock({ blockNumber });
              blockTime = new Date(Number(blk.timestamp) * 1000);
              blockTimes.set(bnKey, blockTime);
            }
            donations.push({
              campaignId: ev.args.id.toString(),
              donor: ev.args.donor,
              amount: ev.args.amount.toString(),
              note: ev.args.note,
              blockNumber: bnKey,
              blockHash,
              blockTime,
              txHash,
              logIndex,
            });
            break;
          }
          case "Withdrawn": {
            withdrawals.push({
              campaignId: ev.args.id.toString(),
              caller: ev.args.creator,
              amount: ev.args.amount.toString(),
              blockNumber: blockNumber.toString(),
              txHash,
              logIndex,
            });
            break;
          }
          case "Refunded": {
            refunds.push({
              campaignId: ev.args.id.toString(),
              donor: ev.args.donor,
              amount: ev.args.amount.toString(),
              blockNumber: blockNumber.toString(),
              txHash,
              logIndex,
            });
            break;
          }
          // ProceedsClaimed tidak butuh tabel: status "withdrawn" sudah tercatat
          // dari event Withdrawn, dan payout fallback tetap terlihat di chain.
          default:
            break;
        }
      }

      const pg = await this.db.pool.connect();
      try {
        await pg.query("BEGIN");
        for (const c of campaigns) {
          await pg.query(
            `INSERT INTO campaigns
               (id, creator, title, description, image_url, goal, deadline,
                block_number, block_hash, tx_hash, log_index)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
             ON CONFLICT (id) DO NOTHING`,
            [
              c.id,
              c.creator,
              c.title,
              c.description,
              c.imageUrl,
              c.goal,
              c.deadline,
              c.blockNumber,
              c.blockHash,
              c.txHash,
              c.logIndex,
            ]
          );
        }
        for (const d of donations) {
          await pg.query(
            `INSERT INTO donations
               (campaign_id, donor, amount, note, block_number, block_hash, block_time, tx_hash, log_index)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
             ON CONFLICT (tx_hash, log_index) DO NOTHING`,
            [
              d.campaignId,
              d.donor,
              d.amount,
              d.note,
              d.blockNumber,
              d.blockHash,
              d.blockTime,
              d.txHash,
              d.logIndex,
            ]
          );
        }
        for (const w of withdrawals) {
          await pg.query(
            `INSERT INTO withdrawals (campaign_id, caller, amount, block_number, tx_hash, log_index)
             VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (campaign_id) DO NOTHING`,
            [w.campaignId, w.caller, w.amount, w.blockNumber, w.txHash, w.logIndex]
          );
        }
        for (const r of refunds) {
          await pg.query(
            `INSERT INTO refunds (campaign_id, donor, amount, block_number, tx_hash, log_index)
             VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (tx_hash, log_index) DO NOTHING`,
            [r.campaignId, r.donor, r.amount, r.blockNumber, r.txHash, r.logIndex]
          );
        }
        await pg.query(
          `INSERT INTO indexer_state (id, last_block, last_block_hash, updated_at)
           VALUES (1, $1, $2, now())
           ON CONFLICT (id) DO UPDATE
           SET last_block = EXCLUDED.last_block,
               last_block_hash = EXCLUDED.last_block_hash,
               updated_at = now()`,
          [upper.toString(), toBlock.hash]
        );
        await pg.query("COMMIT");
      } catch (e) {
        await pg.query("ROLLBACK");
        throw e;
      } finally {
        pg.release();
      }

      if (logs.length > 0) {
        this.logger.log(
          `Indexed ${logs.length} log (${campaigns.length} campaign, ${donations.length} donation, ${withdrawals.length} withdrawal, ${refunds.length} refund) blok ${from}..${upper}`
        );
      }
      from = upper + 1n;
    }
  }
}
