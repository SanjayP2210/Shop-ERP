import { Module } from "@nestjs/common";
import { AccountingModule } from "../accounting/index.ts";
import { AuditModule } from "../audit/index.ts";
import { CatalogModule } from "../catalog/index.ts";
import { CustomersModule } from "../customers/index.ts";
import { InventoryModule } from "../inventory/index.ts";
import { SettingsModule } from "../settings/index.ts";
import { TenantsModule } from "../tenants/index.ts";
import { DispatchesController } from "./dispatches.controller.ts";
import { DispatchesService } from "./dispatches.service.ts";
import { SalesReturnsController } from "./sales-returns.controller.ts";
import { SalesReturnsService } from "./sales-returns.service.ts";
import { SaleSettlementService } from "./sale-settlement.service.ts";
import { SalesController } from "./sales.controller.ts";
import { SalesService } from "./sales.service.ts";

@Module({
  imports: [
    AccountingModule,
    AuditModule,
    CatalogModule,
    CustomersModule,
    InventoryModule,
    SettingsModule,
    TenantsModule,
  ],
  controllers: [SalesController, DispatchesController, SalesReturnsController],
  providers: [SalesService, DispatchesService, SalesReturnsService, SaleSettlementService],
  exports: [SaleSettlementService],
})
export class SalesModule {}
