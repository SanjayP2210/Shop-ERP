import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.ts";
import { CustomersModule } from "../customers/index.ts";
import { SettingsModule } from "../settings/index.ts";
import { SuppliersModule } from "../suppliers/index.ts";
import { TenantsModule } from "../tenants/index.ts";
import { CustomerLedgerService } from "./customer-ledger.service.ts";
import { LedgersController } from "./ledgers.controller.ts";
import { OpeningBalancesController } from "./opening-balances.controller.ts";
import { OpeningBalancesService } from "./opening-balances.service.ts";
import { PartyLedgerService } from "./party-ledger.service.ts";
import { SupplierLedgerService } from "./supplier-ledger.service.ts";

/** The only module that writes to the ledgers, and the owner of opening balances. */
@Module({
  imports: [AuditModule, CustomersModule, SettingsModule, SuppliersModule, TenantsModule],
  controllers: [LedgersController, OpeningBalancesController],
  providers: [CustomerLedgerService, SupplierLedgerService, PartyLedgerService, OpeningBalancesService],
  exports: [CustomerLedgerService, SupplierLedgerService, PartyLedgerService, OpeningBalancesService],
})
export class AccountingModule {}
