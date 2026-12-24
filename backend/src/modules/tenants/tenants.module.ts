import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.ts";
import { AuditModule } from "../audit/index.ts";
import { BusinessController } from "./business.controller.ts";
import { TenantsService } from "./tenants.service.ts";

@Module({ imports: [AuditModule, DatabaseModule], controllers: [BusinessController], providers: [TenantsService] })
export class TenantsModule {}
