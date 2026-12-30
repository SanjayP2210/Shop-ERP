import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.ts";
import { TenantsModule } from "../tenants/index.ts";
import { CustomersController } from "./customers.controller.ts";
import { CustomersService } from "./customers.service.ts";

@Module({
  imports: [AuditModule, TenantsModule],
  controllers: [CustomersController],
  providers: [CustomersService],
  exports: [CustomersService],
})
export class CustomersModule {}
