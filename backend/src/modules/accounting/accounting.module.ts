import { Module } from "@nestjs/common";
import { SupplierLedgerService } from "./supplier-ledger.service.ts";

/** The only module that writes to the ledgers. So far it only takes entries: it has no endpoints or balances. */
@Module({ providers: [SupplierLedgerService], exports: [SupplierLedgerService] })
export class AccountingModule {}
