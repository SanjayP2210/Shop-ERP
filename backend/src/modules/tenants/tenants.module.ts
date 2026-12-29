import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.ts";
import { AccessModule } from "../access/index.ts";
import { AuditModule } from "../audit/index.ts";
import { BankDetailsService } from "./bank-details.service.ts";
import { BusinessController } from "./business.controller.ts";
import { TenantsService } from "./tenants.service.ts";

@Module({
  imports: [AccessModule, AuditModule, DatabaseModule],
  controllers: [BusinessController],
  providers: [BankDetailsService, TenantsService],
  exports: [BankDetailsService, TenantsService],
})
export class TenantsModule {}
