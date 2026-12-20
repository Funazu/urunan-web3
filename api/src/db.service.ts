import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { Pool } from "pg";

@Injectable()
export class DbService implements OnModuleDestroy {
  readonly pool: Pool;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is required");
    }
    this.pool = new Pool({
      connectionString,
      // Serverless-friendly: keep only a few connections per instance and let
      // the process exit when the request is done.
      max: 3,
      idleTimeoutMillis: 10_000,
      allowExitOnIdle: true,
    });
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
