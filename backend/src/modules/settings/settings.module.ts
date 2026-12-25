import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.ts";
import { DocumentDatesService } from "./document-dates.service.ts";
import { DocumentNumbersService } from "./document-numbers.service.ts";
import { IdempotencyService } from "./idempotency.service.ts";
import { PaymentMethodsController } from "./payment-methods.controller.ts";
import { PaymentMethodsService } from "./payment-methods.service.ts";

const SERVICES = [DocumentDatesService, DocumentNumbersService, IdempotencyService, PaymentMethodsService];

/** Financial years, document numbers and repeated requests, without endpoints yet, and payment methods. */
@Module({
  imports: [AuditModule],
  controllers: [PaymentMethodsController],
  providers: SERVICES,
  exports: SERVICES,
})
export class SettingsModule {}
