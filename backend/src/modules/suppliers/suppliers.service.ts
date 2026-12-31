import { Injectable, NotFoundException } from "@nestjs/common";
import { type TenantClient, TenantDatabase } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { RecordStatus } from "../../generated/prisma/enums.ts";
import { AuditService, auditValues, changedValues } from "../audit/index.ts";
import {
  type PartyIdentity,
  type Warning,
  duplicateWarnings,
  nextPartyCode,
  partyMatches,
  rejectDuplicates,
  stateOf,
} from "../parties/index.ts";
import { TenantsService } from "../tenants/index.ts";
import type { CreateSupplierDto } from "./dto/create-supplier.dto.ts";
import type { ListSuppliersDto } from "./dto/list-suppliers.dto.ts";
import type { UpdateSupplierDto } from "./dto/update-supplier.dto.ts";

/** What a user can change, for the audit log. */
const VALUES = {
  supplierCode: true,
  supplierType: true,
  name: true,
  contactPerson: true,
  phone: true,
  alternatePhone: true,
  email: true,
  gstin: true,
  pan: true,
  drugLicenceNumbers: true,
  foodLicenceNumber: true,
  tradeType: true,
  stateCode: true,
  billingAddress: true,
  city: true,
  postalCode: true,
  country: true,
  shippingAddress: true,
  notes: true,
  status: true,
} satisfies Prisma.SupplierSelect;

const SUPPLIER = {
  id: true,
  ...VALUES,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.SupplierSelect;

export type Supplier = Prisma.SupplierGetPayload<{ select: typeof SUPPLIER }>;
type Values = Prisma.SupplierGetPayload<{ select: typeof VALUES }>;

/** What a purchase copies from its supplier. */
export type DocumentSupplier = Pick<Supplier, "id" | "name" | "gstin" | "stateCode"> & { address: string | null };

export interface SavedSupplier {
  supplier: Supplier;
  warnings: Warning[];
}

/** Suppliers of the selected business. They are never deleted, only deactivated. */
@Injectable()
export class SuppliersService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListSuppliersDto): Promise<{ suppliers: Supplier[]; total: number }> {
    const { search, status, stateCode, tradeType, supplierType, sortBy, sortOrder, page, pageSize } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const where: Prisma.SupplierWhereInput = {
        tenantId,
        status,
        stateCode,
        tradeType,
        supplierType,
        ...(search && { OR: [{ supplierCode: containsText(search) }, ...partyMatches(search)] }),
      };
      return {
        suppliers: await tx.supplier.findMany({
          where,
          select: SUPPLIER,
          orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        total: await tx.supplier.count({ where }),
      };
    });
  }

  async get(id: string): Promise<Supplier> {
    return this.database.run((tx, { tenantId }) => this.find(tx, tenantId, id));
  }

  async create({ supplierCode, ...values }: CreateSupplierDto): Promise<SavedSupplier> {
    const saving = this.database.run(async (tx, { tenantId, userId }) => {
      const code = supplierCode ?? (await nextPartyCode(tx, tenantId, "supplier"));
      const stateCode = stateOf(values, await this.tenants.documentSettings(tx, { lock: false }));
      const { id, ...created } = await tx.supplier.create({
        data: { ...values, stateCode, supplierCode: code, tenantId, createdById: userId, updatedById: userId },
        select: { id: true, ...VALUES },
      });
      await this.audit.record(tx, {
        action: "supplier.create",
        entityType: "supplier",
        entityId: id,
        after: auditValues(created),
      });
      const supplier = await this.find(tx, tenantId, id);
      return { supplier, warnings: await this.warnings(tx, tenantId, id, created) };
    });
    return rejectDuplicates(saving);
  }

  /** Also changes an inactive supplier. Documents keep the details they were confirmed with. */
  async update(id: string, requested: UpdateSupplierDto): Promise<SavedSupplier> {
    const saving = this.database.run(async (tx, { tenantId, userId }) => {
      const current = await this.lock(tx, tenantId, id);
      const { before, after } = changedValues<Values>(current, requested);
      if (Object.keys(after).length === 0) return { supplier: current, warnings: [] };
      const supplier = await tx.supplier.update({
        where: { id, tenantId },
        data: { ...after, updatedById: userId },
        select: SUPPLIER,
      });
      await this.audit.record(tx, {
        action: "supplier.update",
        entityType: "supplier",
        entityId: id,
        before,
        after,
      });
      return { supplier, warnings: await this.warnings(tx, tenantId, id, after) };
    });
    return rejectDuplicates(saving);
  }

  /** Nothing happens if the supplier already has the status. */
  async setStatus(id: string, status: RecordStatus): Promise<Supplier> {
    return this.database.run(async (tx, { tenantId, userId }) => {
      const current = await this.lock(tx, tenantId, id);
      if (current.status === status) return current;
      const supplier = await tx.supplier.update({
        where: { id, tenantId },
        data: { status, updatedById: userId },
        select: SUPPLIER,
      });
      await this.audit.record(tx, {
        action: status === "ACTIVE" ? "supplier.activate" : "supplier.deactivate",
        entityType: "supplier",
        entityId: id,
        before: { status: current.status },
        after: { status },
      });
      return supplier;
    });
  }

  /**
   * The supplier for a new document, or undefined if the business has no such active one. It is locked, so
   * that it stays active and unchanged until the transaction ends.
   */
  async findActive(tx: TenantClient, tenantId: string, id: string): Promise<DocumentSupplier | undefined> {
    await tx.$queryRaw`SELECT 1 FROM suppliers WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR SHARE`;
    const supplier = await tx.supplier.findFirst({ where: { tenantId, id, status: "ACTIVE" }, select: SUPPLIER });
    if (!supplier) return undefined;
    const { name, gstin, stateCode, billingAddress, city, postalCode } = supplier;
    const place = [city, postalCode].filter(Boolean).join(" ");
    return { id, name, gstin, stateCode, address: [billingAddress, place].filter(Boolean).join("\n") || null };
  }

  /**
   * Whom a payment or ledger is about. Also an inactive one, as old debts are still paid. Undefined for one that is
   * not of the business.
   *
   * @param lock Makes other payments of the same supplier wait until the transaction ends.
   */
  async identify(
    tx: TenantClient,
    tenantId: string,
    id: string,
    { lock }: { lock: boolean },
  ): Promise<PartyIdentity | undefined> {
    if (lock) {
      await tx.$queryRaw`
        SELECT 1 FROM suppliers WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
    }
    const supplier = await tx.supplier.findFirst({
      where: { tenantId, id },
      select: { supplierCode: true, name: true, status: true },
    });
    if (!supplier) return undefined;
    return { id, code: supplier.supplierCode, name: supplier.name, status: supplier.status };
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<Supplier> {
    const supplier = await tx.supplier.findFirst({ where: { tenantId, id }, select: SUPPLIER });
    // The same answer for a supplier of another business.
    if (!supplier) throw new NotFoundException({ code: "SUPPLIER_NOT_FOUND", message: "Creditor not found" });
    return supplier;
  }

  /** Waits for other changes of the supplier, so that the audit trail has the values really replaced. */
  private async lock(tx: TenantClient, tenantId: string, id: string): Promise<Supplier> {
    await tx.$queryRaw`
      SELECT 1 FROM suppliers WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
    return this.find(tx, tenantId, id);
  }

  private async warnings(
    tx: TenantClient,
    tenantId: string,
    id: string,
    saved: { name?: string | null; phone?: string | null },
  ): Promise<Warning[]> {
    return duplicateWarnings("supplier", saved, (filter) =>
      tx.supplier.findFirst({ where: { tenantId, id: { not: id }, ...filter }, select: { id: true } }),
    );
  }
}
