import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsObject,
  IsOptional,
  IsUUID,
  ValidateNested,
} from "class-validator";
import {
  IsBusinessDate,
  IsId,
  IsLine,
  IsOmittable,
  IsPositiveDecimalString,
  IsSearchText,
  IsText,
} from "../../../common/decorators/validation.decorators.ts";
import { PageQueryDto } from "../../../common/dto/page-query.dto.ts";
import { PaymentType, PostingStatus } from "../../../generated/prisma/enums.ts";
import { RECORD_TYPES, SOURCES, TARGETS } from "../allocation.ts";

const PARTY_KINDS = ["customer", "supplier"] as const;

/**
 * One entry of a list of these. The lists ask for objects too, because `ValidateNested` lets a list in the list pass.
 */
abstract class PartDto {
  @IsId()
  id!: string;

  @IsPositiveDecimalString(18, 2)
  amount!: string;
}

/** Part of an invoice, or of what the customer owed before the first one. */
export class CustomerTargetDto extends PartDto {
  @IsIn(TARGETS.customer)
  type!: (typeof TARGETS.customer)[number];
}

export class SupplierTargetDto extends PartDto {
  @IsIn(TARGETS.supplier)
  type!: (typeof TARGETS.supplier)[number];
}

/** Part of an advance or of the credit of a return. */
export class CustomerCreditDto extends PartDto {
  @IsIn(SOURCES.customer)
  type!: (typeof SOURCES.customer)[number];
}

export class SupplierCreditDto extends PartDto {
  @IsIn(SOURCES.supplier)
  type!: (typeof SOURCES.supplier)[number];
}

abstract class MoneyDto {
  @IsBusinessDate()
  paymentDate!: string;

  @IsId()
  paymentMethodId!: string;

  /** Where the money was received or paid. The default account of the method if left out. */
  @IsOmittable()
  @IsId()
  financialAccountId?: string;

  /** Transaction ID of UPI or the bank, or the number of the cheque. */
  @IsOptional()
  @IsLine(100)
  referenceNumber?: string | null;

  /** For a cheque only, and needed there. */
  @IsOptional()
  @IsBusinessDate()
  chequeDate?: string | null;

  @IsOptional()
  @IsText(2000)
  notes?: string | null;

  /** The user has seen that a similar payment exists, and means another one. */
  @IsOmittable()
  @IsBoolean()
  confirmDuplicate?: boolean;
}

/** What is not allocated is an advance. */
export class CreateCustomerReceiptDto extends MoneyDto {
  @IsId()
  customerId!: string;

  @IsPositiveDecimalString(18, 2)
  amount!: string;

  @IsOmittable()
  @IsArray()
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => CustomerTargetDto)
  allocations?: CustomerTargetDto[];
}

export class CreateSupplierPaymentDto extends MoneyDto {
  @IsId()
  supplierId!: string;

  @IsPositiveDecimalString(18, 2)
  amount!: string;

  @IsOmittable()
  @IsArray()
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => SupplierTargetDto)
  allocations?: SupplierTargetDto[];

  /** The user has seen that the cash account would be below zero. */
  @IsOmittable()
  @IsBoolean()
  confirmNegativeBalance?: boolean;
}

/** Pays out credits of the customer. Its amount is their sum. */
export class CreateCustomerRefundDto extends MoneyDto {
  @IsId()
  customerId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => CustomerCreditDto)
  credits!: CustomerCreditDto[];

  /** The user has seen that the cash account would be below zero. */
  @IsOmittable()
  @IsBoolean()
  confirmNegativeBalance?: boolean;
}

/** Money that a supplier pays back. */
export class CreateSupplierRefundDto extends MoneyDto {
  @IsId()
  supplierId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => SupplierCreditDto)
  credits!: SupplierCreditDto[];
}

export class ReversePaymentDto {
  @IsLine(500)
  reason!: string;

  /** For a refund, and needed there: its money came back, or was never paid out. */
  @IsOmittable()
  @IsBoolean()
  confirmMoneyReturned?: boolean;

  /** For a payment from before the opening balance of its account, and needed there: whether money moves now. */
  @IsOmittable()
  @IsBoolean()
  moneyMoved?: boolean;
}

/** The newest come first unless asked otherwise. */
export class ListPaymentsDto extends PageQueryDto {
  /** Finds the number, the reference and the name of the customer or supplier. */
  @IsOptional()
  @IsSearchText()
  search?: string;

  @IsOptional()
  @IsIn(Object.values(PaymentType))
  paymentType?: PaymentType;

  @IsOptional()
  @IsIn(Object.values(PostingStatus))
  status?: PostingStatus;

  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;

  @IsOptional()
  @IsUUID()
  financialAccountId?: string;

  /** Dates of the payment, both included. */
  @IsOptional()
  @IsBusinessDate()
  dateFrom?: string;

  @IsOptional()
  @IsBusinessDate()
  dateTo?: string;

  @IsIn(["asc", "desc"])
  sortOrder: "asc" | "desc" = "desc";
}

class SourceDto {
  @IsIn([...new Set([...SOURCES.customer, ...SOURCES.supplier])])
  type!: (typeof SOURCES)["customer" | "supplier"][number];

  @IsId()
  id!: string;
}

class TargetDto extends PartDto {
  @IsIn([...new Set([...TARGETS.customer, ...TARGETS.supplier])])
  type!: (typeof TARGETS)["customer" | "supplier"][number];
}

/** Uses an advance or the credit of a return for documents of the same customer or supplier. */
export class CreateAllocationsDto {
  @IsIn(PARTY_KINDS)
  partyKind!: (typeof PARTY_KINDS)[number];

  @ValidateNested()
  @Type(() => SourceDto)
  @IsDefined()
  source!: SourceDto;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => TargetDto)
  targets!: TargetDto[];
}

/** What was allocated from or to one record, released allocations included. */
export class ListAllocationsDto extends PageQueryDto {
  @IsIn(RECORD_TYPES)
  recordType!: (typeof RECORD_TYPES)[number];

  @IsUUID()
  recordId!: string;
}

export class ReleaseAllocationDto {
  @IsLine(500)
  reason!: string;
}

export class ListOutstandingDto extends PageQueryDto {
  /** Finds the code and the name. */
  @IsOptional()
  @IsSearchText()
  search?: string;
}
