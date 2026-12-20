import { Module } from "@nestjs/common";
import { CampaignsController } from "./campaigns.controller";
import { DbService } from "./db.service";
import { IndexerService } from "./indexer.service";

@Module({
  controllers: [CampaignsController],
  providers: [DbService, IndexerService],
})
export class AppModule {}
