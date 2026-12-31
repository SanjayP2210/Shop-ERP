import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.ts";
import { TenantsModule } from "../tenants/index.ts";
import { SuppliersController } from "./suppliers.controller.ts";
import { SuppliersService } from "./suppliers.service.ts";

@Module({
  imports: [AuditModule, TenantsModule],
  controllers: [SuppliersController],
  providers: [SuppliersService],
  exports: [SuppliersService],
})
export class SuppliersModule {}
