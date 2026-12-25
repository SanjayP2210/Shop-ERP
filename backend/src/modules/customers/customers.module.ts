import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.ts";
import { CustomersController } from "./customers.controller.ts";
import { CustomersService } from "./customers.service.ts";

@Module({
  imports: [AuditModule],
  controllers: [CustomersController],
  providers: [CustomersService],
  exports: [CustomersService],
})
export class CustomersModule {}
