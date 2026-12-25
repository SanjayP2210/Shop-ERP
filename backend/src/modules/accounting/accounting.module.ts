import { Module } from "@nestjs/common";
import { CustomerLedgerService } from "./customer-ledger.service.ts";
import { SupplierLedgerService } from "./supplier-ledger.service.ts";

/** The only module that writes to the ledgers. So far it only takes entries: it has no endpoints or balances. */
@Module({
  providers: [CustomerLedgerService, SupplierLedgerService],
  exports: [CustomerLedgerService, SupplierLedgerService],
})
export class AccountingModule {}
