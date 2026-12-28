import { Injectable, NotFoundException } from "@nestjs/common";
import { requireTenant, requireUser } from "../../common/context/request-context.ts";
import { type TenantClient, TenantDatabase, type TenantScope } from "../../database/tenant-database.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { AccessService, type PermissionCode } from "../access/index.ts";
import { AuditService, changedValues } from "../audit/index.ts";
import type { UpdateBankDetailsDto } from "./dto/bank-details.dto.ts";
import { type QrImageType, qrImageType } from "./qr-image.ts";

const UPDATE: PermissionCode = "business:update";

const DETAILS = {
  accountHolder: true,
  bankName: true,
  branch: true,
  accountNumber: true,
  ifsc: true,
} satisfies Prisma.BusinessBankDetailsSelect;
type Details = Prisma.BusinessBankDetailsGetPayload<{ select: typeof DETAILS }>;

const NONE: Details = { accountHolder: null, bankName: null, branch: null, accountNumber: null, ifsc: null };

export interface BankDetails extends Omit<Details, "accountNumber"> {
  accountNumberLast4: string | null;
  /** Only for users who may change it. Absent for others, not null. */
  accountNumber?: string | null;
  hasQrImage: boolean;
  updatedAt: Date | null;
}

export interface QrImage {
  type: QrImageType;
  /** In Base64. */
  content: string;
}

/** Where customers pay the selected business to: the bank account and the payment QR code for its documents. */
@Injectable()
export class BankDetailsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async get(): Promise<BankDetails> {
    return this.database.run((tx, { tenantId }) => this.view(tx, tenantId));
  }

  async update(requested: UpdateBankDetailsDto): Promise<BankDetails> {
    return this.change(async (tx, scope, id) => {
      const current = await tx.businessBankDetails.findUniqueOrThrow({ where: { id }, select: DETAILS });
      const { before, after } = changedValues<Details>(current, requested);
      if (Object.keys(after).length > 0) {
        await tx.businessBankDetails.update({
          where: { id, tenantId: scope.tenantId },
          data: { ...after, updatedById: scope.userId },
          select: { id: true },
        });
        await this.record(tx, scope.tenantId, "update-bank-details", masked(before), masked(after));
      }
    });
  }

  async qrImage(): Promise<QrImage> {
    return this.database.run(async (tx, { tenantId }) => {
      const row = await tx.businessBankDetails.findUnique({
        where: { tenantId },
        select: { qrImage: true, qrImageType: true },
      });
      if (!row?.qrImage) {
        throw new NotFoundException({ code: "QR_IMAGE_NOT_FOUND", message: "The business has no payment QR code" });
      }
      return { type: row.qrImageType as QrImageType, content: Buffer.from(row.qrImage).toString("base64") };
    });
  }

  /** @param body The bytes of the image. */
  async replaceQrImage(body: unknown): Promise<BankDetails> {
    const type = qrImageType(body);
    return this.saveQrImage({ qrImage: new Uint8Array(body as Buffer), qrImageType: type });
  }

  async removeQrImage(): Promise<BankDetails> {
    return this.saveQrImage({ qrImage: null, qrImageType: null });
  }

  private async saveQrImage(image: {
    qrImage: Uint8Array<ArrayBuffer> | null;
    qrImageType: QrImageType | null;
  }): Promise<BankDetails> {
    return this.change(async (tx, scope, id) => {
      const { qrImageType: before } = await tx.businessBankDetails.findUniqueOrThrow({
        where: { id },
        select: { qrImageType: true },
      });
      if (before === null && image.qrImage === null) return;
      await tx.businessBankDetails.update({
        where: { id, tenantId: scope.tenantId },
        data: { ...image, updatedById: scope.userId },
        select: { id: true },
      });
      // Not the image itself.
      const size = image.qrImage?.length ?? null;
      await this.record(
        tx,
        scope.tenantId,
        image.qrImage ? "update-qr-image" : "remove-qr-image",
        { qrImageType: before },
        { qrImageType: image.qrImageType, qrImageBytes: size },
      );
    });
  }

  /**
   * One change at a time in each business, after its rights were checked once more: whoever changes these details
   * decides where the money of customers goes. The row is created with the first change.
   */
  private async change(
    work: (tx: TenantClient, scope: TenantScope, id: string) => Promise<void>,
  ): Promise<BankDetails> {
    return this.access.changeBusiness(async (tx, tenantId) => {
      await tx.businessBankDetails.createMany({ data: [{ tenantId }], skipDuplicates: true });
      const { id } = await tx.businessBankDetails.findUniqueOrThrow({ where: { tenantId }, select: { id: true } });
      await work(tx, { tenantId, userId: requireUser().id }, id);
      return this.view(tx, tenantId);
    });
  }

  private async view(tx: TenantClient, tenantId: string): Promise<BankDetails> {
    const row = await tx.businessBankDetails.findUnique({
      where: { tenantId },
      select: { ...DETAILS, qrImageType: true, updatedAt: true },
    });
    const {
      accountNumber,
      qrImageType: type,
      updatedAt,
      ...details
    } = row ?? { ...NONE, qrImageType: null, updatedAt: null };
    return {
      ...details,
      accountNumberLast4: accountNumber?.slice(-4) ?? null,
      ...(requireTenant().permissions.has(UPDATE) && { accountNumber }),
      hasQrImage: type !== null,
      updatedAt,
    };
  }

  private async record(
    tx: TenantClient,
    tenantId: string,
    action: string,
    before: Prisma.InputJsonObject,
    after: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.audit.record(tx, {
      action: `business.${action}`,
      entityType: "business",
      entityId: tenantId,
      before,
      after,
    });
  }
}

/** The audit log keeps only the end of an account number (AD-68). */
function masked({ accountNumber, ...values }: Partial<Record<keyof Details, string | null>>): Prisma.InputJsonObject {
  return { ...values, ...(accountNumber !== undefined && { accountNumberLast4: accountNumber?.slice(-4) ?? null }) };
}
