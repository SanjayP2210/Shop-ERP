import { Module } from "@nestjs/common";
import { AccountingModule } from "../accounting/index.ts";
import { AuditModule } from "../audit/index.ts";
import { CatalogModule } from "../catalog/index.ts";
import { InventoryModule } from "../inventory/index.ts";
import { SettingsModule } from "../settings/index.ts";
import { SuppliersModule } from "../suppliers/index.ts";
import { TenantsModule } from "../tenants/index.ts";
import { PurchaseBillsController } from "./purchase-bills.controller.ts";
import { PurchaseBillsService } from "./purchase-bills.service.ts";
import { PurchaseReturnsController } from "./purchase-returns.controller.ts";
import { PurchaseReturnsService } from "./purchase-returns.service.ts";
import { PurchaseSettlementService } from "./purchase-settlement.service.ts";

@Module({
  imports: [
    AccountingModule,
    AuditModule,
    CatalogModule,
    InventoryModule,
    SettingsModule,
    SuppliersModule,
    TenantsModule,
  ],
  controllers: [PurchaseBillsController, PurchaseReturnsController],
  providers: [PurchaseBillsService, PurchaseReturnsService, PurchaseSettlementService],
  exports: [PurchaseSettlementService],
})
export class PurchasesModule {}
