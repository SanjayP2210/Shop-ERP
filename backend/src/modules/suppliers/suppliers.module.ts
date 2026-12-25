import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.ts";
import { SuppliersController } from "./suppliers.controller.ts";
import { SuppliersService } from "./suppliers.service.ts";

@Module({
  imports: [AuditModule],
  controllers: [SuppliersController],
  providers: [SuppliersService],
  exports: [SuppliersService],
})
export class SuppliersModule {}
