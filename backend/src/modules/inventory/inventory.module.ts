import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.ts";
import { CatalogModule } from "../catalog/index.ts";
import { SettingsModule } from "../settings/index.ts";
import { TenantsModule } from "../tenants/index.ts";
import { BatchesService } from "./batches.service.ts";
import { InventoryController } from "./inventory.controller.ts";
import { StockAdjustmentsController } from "./stock-adjustments.controller.ts";
import { StockAdjustmentsService } from "./stock-adjustments.service.ts";
import { StockLedgerService } from "./stock-ledger.service.ts";
import { StockService } from "./stock.service.ts";

/** Owns stock movements, balances, batches and adjustments. Other modules change stock only through its exports. */
@Module({
  imports: [AuditModule, CatalogModule, SettingsModule, TenantsModule],
  controllers: [InventoryController, StockAdjustmentsController],
  providers: [StockService, BatchesService, StockLedgerService, StockAdjustmentsService],
  exports: [BatchesService, StockLedgerService],
})
export class InventoryModule {}
