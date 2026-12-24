import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module.ts";
import { AccessService } from "./access.service.ts";

@Module({ imports: [DatabaseModule], providers: [AccessService], exports: [AccessService] })
export class AccessModule {}
