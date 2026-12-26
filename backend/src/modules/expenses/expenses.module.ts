import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.ts";
import { CashBankModule } from "../cash-bank/index.ts";
import { SettingsModule } from "../settings/index.ts";
import { TenantsModule } from "../tenants/index.ts";
import { ExpenseCategoriesController } from "./expense-categories.controller.ts";
import { ExpenseCategoriesService } from "./expense-categories.service.ts";
import { ExpensesController } from "./expenses.controller.ts";
import { ExpensesService } from "./expenses.service.ts";

@Module({
  imports: [AuditModule, CashBankModule, SettingsModule, TenantsModule],
  controllers: [ExpenseCategoriesController, ExpensesController],
  providers: [ExpenseCategoriesService, ExpensesService],
})
export class ExpensesModule {}
