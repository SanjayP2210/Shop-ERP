import { Injectable, NotFoundException } from "@nestjs/common";
import { requireTenant, requireUser } from "../../common/context/request-context.ts";
import { type TenantClient, TenantDatabase } from "../../database/tenant-database.ts";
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

const VERSION = { ...DETAILS, qrImage: true, qrImageType: true } satisfies Prisma.BusinessBankDetailsSelect;
type Version = Prisma.BusinessBankDetailsGetPayload<{ select: typeof VERSION }>;

const NONE: Version = {
  accountHolder: null,
  bankName: null,
  branch: null,
  accountNumber: null,
  ifsc: null,
  qrImage: null,
  qrImageType: null,
};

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

/** Everything that a document shows. */
export type DocumentBankDetails = Details & { qrImage: QrImage | null };

interface Change {
  action: "update-bank-details" | "update-qr-image" | "remove-qr-image";
  /** What becomes different in the next version. */
  values: Partial<Version>;
  before: Prisma.InputJsonObject;
  after: Prisma.InputJsonObject;
}

/**
 * Where customers pay the selected business to: the bank account and the payment QR code for its documents.
 *
 * A change adds a version and leaves the ones before as they are, because issued invoices refer to them.
 */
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

  async qrImage(): Promise<QrImage> {
    return this.database.run(async (tx, { tenantId }) => {
      const row = await tx.businessBankDetails.findFirst({
        where: { tenantId, replacedAt: null },
        select: { qrImage: true, qrImageType: true },
      });
      const image = row && toImage(row);
      if (!image) {
        throw new NotFoundException({ code: "QR_IMAGE_NOT_FOUND", message: "The business has no payment QR code" });
      }
      return image;
    });
  }

  async update(requested: UpdateBankDetailsDto): Promise<BankDetails> {
    return this.change((current) => {
      const { before, after } = changedValues<Details>(current, requested);
      if (Object.keys(after).length === 0) return undefined;
      return { action: "update-bank-details", values: after, before: masked(before), after: masked(after) };
    });
  }

  /** @param body The bytes of the image. */
  async replaceQrImage(body: unknown): Promise<BankDetails> {
    const type = qrImageType(body);
    const image = new Uint8Array(body as Buffer);
    return this.change((current) => {
      if (current.qrImage && Buffer.from(current.qrImage).equals(image)) return undefined;
      return {
        action: "update-qr-image",
        values: { qrImage: image, qrImageType: type },
        // Not the image itself.
        before: { qrImageType: current.qrImageType },
        after: { qrImageType: type, qrImageBytes: image.length },
      };
    });
  }

  async removeQrImage(): Promise<BankDetails> {
    return this.change((current) => {
      if (!current.qrImage) return undefined;
      return {
        action: "remove-qr-image",
        values: { qrImage: null, qrImageType: null },
        before: { qrImageType: current.qrImageType },
        after: { qrImageType: null },
      };
    });
  }

  /**
   * The version that a document issued in this transaction shows, or null if nothing is entered. The caller has
   * locked the business, for example with `TenantsService.documentSettings`, so that it does not change meanwhile.
   */
  async currentId(tx: TenantClient, tenantId: string): Promise<string | null> {
    const row = await tx.businessBankDetails.findFirst({
      where: {
        tenantId,
        replacedAt: null,
        OR: Object.keys(NONE).map((field) => ({ [field]: { not: null } })),
      },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  /** What a document of the business shows. The caller has checked that the user may see that document. */
  async version(tx: TenantClient, tenantId: string, id: string): Promise<DocumentBankDetails> {
    const row = await tx.businessBankDetails.findFirstOrThrow({ where: { tenantId, id }, select: VERSION });
    const { qrImage, qrImageType, ...details } = row;
    return { ...details, qrImage: toImage({ qrImage, qrImageType }) };
  }

  /**
   * One change at a time in each business, after its rights were checked once more: whoever changes these details
   * decides where the money of customers goes.
   *
   * @param decide What to change, or undefined if everything is as requested already.
   */
  private async change(decide: (current: Version) => Change | undefined): Promise<BankDetails> {
    return this.access.changeBusiness(async (tx, tenantId) => {
      const inUse = { tenantId, replacedAt: null };
      const current = (await tx.businessBankDetails.findFirst({ where: inUse, select: VERSION })) ?? NONE;
      const change = decide(current);
      if (change) {
        await tx.businessBankDetails.updateMany({ where: inUse, data: { replacedAt: new Date() } });
        await tx.businessBankDetails.create({
          data: { ...current, ...change.values, tenantId, createdById: requireUser().id },
          select: { id: true },
        });
        await this.audit.record(tx, {
          action: `business.${change.action}`,
          entityType: "business",
          entityId: tenantId,
          before: change.before,
          after: change.after,
        });
      }
      return this.view(tx, tenantId);
    });
  }

  private async view(tx: TenantClient, tenantId: string): Promise<BankDetails> {
    const row = await tx.businessBankDetails.findFirst({
      where: { tenantId, replacedAt: null },
      select: { ...DETAILS, qrImageType: true, createdAt: true },
    });
    const { accountHolder, bankName, branch, accountNumber, ifsc, qrImageType: type } = row ?? NONE;
    return {
      ...{ accountHolder, bankName, branch, ifsc },
      accountNumberLast4: accountNumber?.slice(-4) ?? null,
      ...(requireTenant().permissions.has(UPDATE) && { accountNumber }),
      hasQrImage: type !== null,
      updatedAt: row?.createdAt ?? null,
    };
  }
}

const toImage = ({ qrImage, qrImageType }: Pick<Version, "qrImage" | "qrImageType">): QrImage | null =>
  qrImage && { type: qrImageType as QrImageType, content: Buffer.from(qrImage).toString("base64") };

/** The audit log keeps only the end of an account number (AD-68). */
function masked({ accountNumber, ...values }: Partial<Record<keyof Details, string | null>>): Prisma.InputJsonObject {
  return { ...values, ...(accountNumber !== undefined && { accountNumberLast4: accountNumber?.slice(-4) ?? null }) };
}
