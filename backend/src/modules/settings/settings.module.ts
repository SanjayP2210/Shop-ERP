import { Module } from "@nestjs/common";
import { DocumentDatesService } from "./document-dates.service.ts";
import { DocumentNumbersService } from "./document-numbers.service.ts";
import { IdempotencyService } from "./idempotency.service.ts";

const SERVICES = [DocumentDatesService, DocumentNumbersService, IdempotencyService];

/** Financial years, document numbers and repeated requests. Has no endpoints yet. */
@Module({ providers: SERVICES, exports: SERVICES })
export class SettingsModule {}
