import { Module } from "@nestjs/common";
import { AccountingModule } from "../accounting/index.ts";
import { AuditModule } from "../audit/index.ts";
import { CashBankModule } from "../cash-bank/index.ts";
import { PurchasesModule } from "../purchases/index.ts";
import { SalesModule } from "../sales/index.ts";
import { SettingsModule } from "../settings/index.ts";
import { TenantsModule } from "../tenants/index.ts";
import { AllocationsController } from "./allocations.controller.ts";
import { AllocationsService } from "./allocations.service.ts";
import { OutstandingController } from "./outstanding.controller.ts";
import { OutstandingService } from "./outstanding.service.ts";
import { PaymentsController } from "./payments.controller.ts";
import { PaymentsService } from "./payments.service.ts";

@Module({
  imports: [AccountingModule, AuditModule, CashBankModule, PurchasesModule, SalesModule, SettingsModule, TenantsModule],
  controllers: [PaymentsController, AllocationsController, OutstandingController],
  providers: [PaymentsService, AllocationsService, OutstandingService],
})
export class PaymentsModule {}
