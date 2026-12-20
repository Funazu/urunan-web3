import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
} from "@nestjs/common";
import { DbService } from "./db.service";
import { IndexerService } from "./indexer.service";

interface CampaignRow {
  id: string;
  creator: string;
  title: string;
  description: string;
  image_url: string;
  goal: string;
  deadline: string;
  raised: string;
  donor_count: number;
  withdrawn: boolean;
  refunded_total: string;
  tx_hash: string;
  block_number: string;
  total?: number;
}

function clampInt(raw: string | undefined, def: number, min: number, max: number) {
  const n = Number(raw ?? def);
  if (!Number.isFinite(n)) return def;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

function idOrThrow(id: string) {
  if (!/^\d+$/.test(id) || id.length > 18) {
    throw new BadRequestException("invalid campaign id");
  }
  return id;
}

function statusOf(deadlineSeconds: number, raised: bigint, goal: bigint, nowMs: number) {
  if (nowMs / 1000 < deadlineSeconds) return "active";
  return raised >= goal ? "success" : "failed";
}

@Controller()
export class CampaignsController {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(IndexerService) private readonly indexer: IndexerService
  ) {}

  private shape(r: CampaignRow) {
    const deadline = Number(r.deadline);
    return {
      id: r.id,
      creator: r.creator,
      title: r.title,
      description: r.description,
      imageUrl: r.image_url,
      goal: r.goal,
      deadline,
      raised: r.raised,
      donorCount: r.donor_count,
      withdrawn: r.withdrawn,
      refundedTotal: r.refunded_total,
      status: statusOf(deadline, BigInt(r.raised), BigInt(r.goal), Date.now()),
      txHash: r.tx_hash,
      blockNumber: r.block_number,
    };
  }

  @Get("campaigns")
  async list(
    @Query("status") statusRaw?: string,
    @Query("sort") sortRaw?: string,
    @Query("limit") limitRaw?: string,
    @Query("offset") offsetRaw?: string
  ) {
    await this.indexer.syncOnRequest();
    const status = ["active", "success", "failed"].includes(statusRaw ?? "")
      ? statusRaw
      : undefined;
    const sort = ["newest", "ending", "most-funded"].includes(sortRaw ?? "")
      ? sortRaw
      : "newest";
    const limit = clampInt(limitRaw, 24, 1, 100);
    const offset = clampInt(offsetRaw, 0, 0, 1_000_000);

    const now = "extract(epoch from now())::bigint";
    const baseAgg = `
      WITH agg AS (
        SELECT campaign_id,
               COALESCE(SUM(amount), 0) AS raised,
               COUNT(DISTINCT donor)::int AS donor_count
        FROM donations
        GROUP BY campaign_id
      ),
      ref AS (
        SELECT campaign_id, COALESCE(SUM(amount), 0) AS refunded_total
        FROM refunds
        GROUP BY campaign_id
      )`;

    const statusCond =
      status === "active"
        ? `${now} < c.deadline`
        : status === "success"
          ? `${now} >= c.deadline AND COALESCE(agg.raised, 0) >= c.goal`
          : status === "failed"
            ? `${now} >= c.deadline AND COALESCE(agg.raised, 0) < c.goal`
            : "TRUE";

    const order =
      sort === "ending"
        ? "c.deadline ASC, c.id DESC"
        : sort === "most-funded"
          ? "COALESCE(agg.raised, 0) DESC, c.id DESC"
          : "c.id DESC";

    const select = `
      SELECT c.id::text AS id, c.creator, c.title, c.description, c.image_url,
             c.goal::text AS goal, c.deadline::text AS deadline,
             COALESCE(agg.raised, 0)::text AS raised,
             COALESCE(agg.donor_count, 0) AS donor_count,
             (w.campaign_id IS NOT NULL) AS withdrawn,
             COALESCE(ref.refunded_total, 0)::text AS refunded_total,
             c.tx_hash, c.block_number::text AS block_number,
             COUNT(*) OVER()::int AS total
      FROM campaigns c
      LEFT JOIN agg ON agg.campaign_id = c.id
      LEFT JOIN ref ON ref.campaign_id = c.id
      LEFT JOIN withdrawals w ON w.campaign_id = c.id`;

    const itemsRes = await this.db.pool.query<CampaignRow>(
      `${baseAgg} ${select}
       WHERE ${statusCond}
       ORDER BY ${order}
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    const total = itemsRes.rows.length > 0 ? Number(itemsRes.rows[0].total ?? 0) : 0;
    return { items: itemsRes.rows.map((r) => this.shape(r)), total };
  }

  @Get("campaigns/:id")
  async detail(@Param("id") idRaw: string) {
    await this.indexer.syncOnRequest();
    const id = idOrThrow(idRaw);
    const res = await this.db.pool.query<CampaignRow>(
      `WITH agg AS (
         SELECT campaign_id,
                COALESCE(SUM(amount), 0) AS raised,
                COUNT(DISTINCT donor)::int AS donor_count
         FROM donations
         GROUP BY campaign_id
       ),
       ref AS (
         SELECT campaign_id, COALESCE(SUM(amount), 0) AS refunded_total
         FROM refunds
         GROUP BY campaign_id
       )
       SELECT c.id::text AS id, c.creator, c.title, c.description, c.image_url,
              c.goal::text AS goal, c.deadline::text AS deadline,
              COALESCE(agg.raised, 0)::text AS raised,
              COALESCE(agg.donor_count, 0) AS donor_count,
              (w.campaign_id IS NOT NULL) AS withdrawn,
              COALESCE(ref.refunded_total, 0)::text AS refunded_total,
              c.tx_hash, c.block_number::text AS block_number
       FROM campaigns c
       LEFT JOIN agg ON agg.campaign_id = c.id
       LEFT JOIN ref ON ref.campaign_id = c.id
       LEFT JOIN withdrawals w ON w.campaign_id = c.id
       WHERE c.id = $1`,
      [id]
    );
    if (res.rows.length === 0) throw new NotFoundException("campaign not found");
    return this.shape(res.rows[0]);
  }

  @Get("campaigns/:id/donations")
  async donations(@Param("id") idRaw: string, @Query("limit") limitRaw?: string) {
    await this.indexer.syncOnRequest();
    const id = idOrThrow(idRaw);
    const limit = clampInt(limitRaw, 30, 1, 100);

    const exists = await this.db.pool.query("SELECT 1 FROM campaigns WHERE id = $1", [id]);
    if (exists.rows.length === 0) throw new NotFoundException("campaign not found");

    const res = await this.db.pool.query<{
      donor: string;
      amount: string;
      note: string;
      block_time: Date;
      block_number: string;
      tx_hash: string;
    }>(
      `SELECT donor, amount::text AS amount, note, block_time,
              block_number::text AS block_number, tx_hash
       FROM donations
       WHERE campaign_id = $1
       ORDER BY id DESC
       LIMIT $2`,
      [id, limit]
    );

    return {
      items: res.rows.map((r) => ({
        donor: r.donor,
        amount: r.amount,
        note: r.note,
        blockTime: r.block_time.toISOString(),
        blockNumber: r.block_number,
        txHash: r.tx_hash,
      })),
    };
  }

  @Get("health")
  async health() {
    await this.indexer.syncOnRequest();
    const res = await this.db.pool.query<{ last_block: string }>(
      "SELECT last_block FROM indexer_state WHERE id = 1"
    );
    const lastBlock = res.rows.length > 0 ? Number(res.rows[0].last_block) : null;
    const latestBlock =
      this.indexer.latestChainBlock !== null ? Number(this.indexer.latestChainBlock) : null;
    const lag =
      lastBlock !== null && latestBlock !== null
        ? Math.max(latestBlock - lastBlock, 0)
        : null;

    return {
      ok: this.indexer.lastError === null && lag !== null,
      rpc: this.indexer.lastError === null ? "ok" : "error",
      lastIndexedBlock: lastBlock,
      chainHead: latestBlock,
      lag,
      lastError: this.indexer.lastError,
    };
  }
}
