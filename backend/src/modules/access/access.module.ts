import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.ts";
import { AuditModule } from "../audit/index.ts";
import { AccessService } from "./access.service.ts";
import { MembersController } from "./members.controller.ts";
import { MembersService } from "./members.service.ts";

@Module({
  imports: [AuditModule, DatabaseModule],
  controllers: [MembersController],
  providers: [AccessService, MembersService],
  exports: [AccessService],
})
export class AccessModule {}
