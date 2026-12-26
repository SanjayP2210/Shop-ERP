import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.ts";
import { SettingsModule } from "../settings/index.ts";
import { TenantsModule } from "../tenants/index.ts";
import { AccountAdjustmentsController } from "./account-adjustments.controller.ts";
import { AccountAdjustmentsService } from "./account-adjustments.service.ts";
import { AccountPostingsService } from "./account-postings.service.ts";
import { AccountTransfersController } from "./account-transfers.controller.ts";
import { AccountTransfersService } from "./account-transfers.service.ts";
import { FinancialAccountsController } from "./financial-accounts.controller.ts";
import { FinancialAccountsService } from "./financial-accounts.service.ts";

/** Where the money of the business is. The only module that writes account entries. */
@Module({
  imports: [AuditModule, SettingsModule, TenantsModule],
  controllers: [FinancialAccountsController, AccountTransfersController, AccountAdjustmentsController],
  providers: [AccountPostingsService, FinancialAccountsService, AccountTransfersService, AccountAdjustmentsService],
  exports: [AccountPostingsService],
})
export class CashBankModule {}
