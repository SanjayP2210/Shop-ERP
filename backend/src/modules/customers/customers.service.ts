import { Injectable, NotFoundException } from "@nestjs/common";
import { conflict } from "../../common/errors.ts";
import { type TenantClient, TenantDatabase, type TenantScope } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { RecordStatus } from "../../generated/prisma/enums.ts";
import { AuditService, auditValues, changedValues } from "../audit/index.ts";
import {
  type PartyIdentity,
  type Warning,
  duplicateWarnings,
  lockNewParties,
  nextPartyCode,
  partyMatches,
  rejectDuplicates,
  samePhones,
  stateOf,
} from "../parties/index.ts";
import { TenantsService } from "../tenants/index.ts";
import type { CreateCustomerDto } from "./dto/create-customer.dto.ts";
import type { ListCustomersDto } from "./dto/list-customers.dto.ts";
import type { ShippingAddressDto } from "./dto/shipping-address.dto.ts";
import type { UpdateCustomerDto } from "./dto/update-customer.dto.ts";
import { SHIPPING_ADDRESS, replaceShippingAddresses } from "./shipping-addresses.ts";

/** What a user can change, for the audit log. */
const VALUES = {
  customerCode: true,
  customerType: true,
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
  notes: true,
  status: true,
} satisfies Prisma.CustomerSelect;

/** A row of the list. */
const SUMMARY = {
  id: true,
  ...VALUES,
  createdAt: true,
  createdById: true,
  updatedAt: true,
  updatedById: true,
} satisfies Prisma.CustomerSelect;

const CUSTOMER = {
  ...SUMMARY,
  shippingAddresses: {
    where: { status: "ACTIVE" },
    select: SHIPPING_ADDRESS,
    orderBy: [{ isDefault: "desc" }, { label: "asc" }, { id: "asc" }],
  },
} satisfies Prisma.CustomerSelect;

export type CustomerSummary = Prisma.CustomerGetPayload<{ select: typeof SUMMARY }>;
export type Customer = Prisma.CustomerGetPayload<{ select: typeof CUSTOMER }>;
type Values = Prisma.CustomerGetPayload<{ select: typeof VALUES }>;

export interface SavedCustomer {
  customer: Customer;
  warnings: Warning[];
}

const isSameName = (one: string, other: string) => one.trim().toLowerCase() === other.trim().toLowerCase();

/** What a customer at the counter tells. */
export interface CounterCustomer {
  name: string;
  phone: string;
  billingAddress: string;
}

/** A customer as a sales document names them. */
export interface DocumentCustomer {
  id: string;
  name: string;
  phone: string | null;
  gstin: string | null;
  stateCode: string;
  billingAddress: string | null;
  /** The billing address as recorded, without city and PIN code. */
  streetAddress: string | null;
  /** The default delivery address, if there is one. */
  shippingAddress: string | null;
}

/** Customers of the selected business. They are never deleted, only deactivated. */
@Injectable()
export class CustomersService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly tenants: TenantsService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListCustomersDto): Promise<{ customers: CustomerSummary[]; total: number }> {
    const { search, status, stateCode, tradeType, customerType, sortBy, sortOrder, page, pageSize } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const where: Prisma.CustomerWhereInput = {
        tenantId,
        status,
        stateCode,
        tradeType,
        customerType,
        ...(search && { OR: [{ customerCode: containsText(search) }, ...partyMatches(search)] }),
      };
      return {
        customers: await tx.customer.findMany({
          where,
          select: SUMMARY,
          orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        total: await tx.customer.count({ where }),
      };
    });
  }

  async get(id: string): Promise<Customer> {
    return this.database.run((tx, { tenantId }) => this.find(tx, tenantId, id));
  }

  async create({ customerCode, shippingAddresses = [], ...values }: CreateCustomerDto): Promise<SavedCustomer> {
    const saving = this.database.run(async (tx, scope) => {
      const { tenantId } = scope;
      const code = customerCode ?? (await nextPartyCode(tx, tenantId, "customer"));
      const stateCode = stateOf(values, await this.tenants.documentSettings(tx, { lock: false }));
      const customer = await this.insert(tx, scope, { ...values, stateCode, customerCode: code }, shippingAddresses);
      return { customer, warnings: await this.warnings(tx, tenantId, customer.id, customer) };
    });
    return rejectDuplicates(saving);
  }

  private async insert(
    tx: TenantClient,
    scope: TenantScope,
    values: Omit<CreateCustomerDto, "customerCode" | "stateCode" | "shippingAddresses"> & {
      customerCode: string;
      stateCode: string;
    },
    shippingAddresses: ShippingAddressDto[] = [],
  ): Promise<Customer> {
    const { tenantId, userId } = scope;
    const { id, ...created } = await tx.customer.create({
      data: { ...values, tenantId, createdById: userId, updatedById: userId },
      select: { id: true, ...VALUES },
    });
    await replaceShippingAddresses(tx, scope, id, [], shippingAddresses);
    const customer = await this.find(tx, tenantId, id);
    await this.audit.record(tx, {
      action: "customer.create",
      entityType: "customer",
      entityId: id,
      after: { ...auditValues(created), shippingAddresses: customer.shippingAddresses },
    });
    return customer;
  }

  /**
   * The customer of a counter sale: somebody who is known already, or a new customer with these details.
   *
   * @param stateCode Where the goods are handed over, which is the shop.
   */
  async forCounterSale(
    tx: TenantClient,
    scope: TenantScope,
    { name, phone, billingAddress }: CounterCustomer,
    stateCode: string,
  ): Promise<{ id: string; warnings: Warning[] }> {
    const { tenantId } = scope;
    await lockNewParties(tx, tenantId, "customer");
    const known = await this.findSame(tx, tenantId, { name, phone });
    if (!known) {
      const customerCode = await nextPartyCode(tx, tenantId, "customer");
      const customer = await this.insert(tx, scope, { name, phone, billingAddress, stateCode, customerCode });
      return { id: customer.id, warnings: await this.warnings(tx, tenantId, customer.id, { name, phone }) };
    }
    if (known.status !== "ACTIVE") {
      const message = `This mobile number belongs to ${known.name}, who is inactive. Activate that debtor first`;
      throw conflict("CUSTOMER_INACTIVE", "customer.phone", message);
    }
    const message = isSameName(known.name, name)
      ? "This debtor exists already, and the bill was entered for it"
      : `This mobile number belongs to ${known.name}, and the bill was entered for that debtor. ` +
        "Check the name before you confirm it";
    const warnings = [{ field: "customer.name", message }];
    if (known.billingAddress === null) {
      await this.addAddress(tx, scope, known.id, billingAddress);
    } else if (known.billingAddress !== billingAddress) {
      warnings.push({ field: "customer.billingAddress", message: "The address of the debtor was not changed" });
    }
    return { id: known.id, warnings };
  }

  /** The debtor had none, and the invoice needs it. */
  private async addAddress(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    id: string,
    billingAddress: string,
  ): Promise<void> {
    await tx.customer.update({
      where: { id, tenantId },
      data: { billingAddress, updatedById: userId },
      select: { id: true },
    });
    await this.audit.record(tx, {
      action: "customer.update",
      entityType: "customer",
      entityId: id,
      before: { billingAddress: null },
      after: { billingAddress },
    });
  }

  /**
   * The customer of the business who has this mobile number, however it was written. If several share it, the one with
   * this name, or else the first one. An inactive one is found only if no active one has the number.
   */
  private async findSame(tx: TenantClient, tenantId: string, { name, phone }: { name: string; phone: string }) {
    const matches = await tx.customer.findMany({
      where: { tenantId, phone: { in: samePhones(phone) } },
      select: { id: true, name: true, status: true, billingAddress: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const active = matches.filter(({ status }) => status === "ACTIVE");
    const candidates = active.length > 0 ? active : matches;
    return candidates.find((match) => isSameName(match.name, name)) ?? candidates[0];
  }

  /** Also changes an inactive customer. Documents keep the details they were confirmed with. */
  async update(id: string, { shippingAddresses, ...requested }: UpdateCustomerDto): Promise<SavedCustomer> {
    const saving = this.database.run(async (tx, scope) => {
      const { tenantId, userId } = scope;
      const current = await this.lock(tx, tenantId, id);
      const { before, after } = changedValues<Values>(current, requested);
      const moved =
        shippingAddresses !== undefined &&
        (await replaceShippingAddresses(tx, scope, id, current.shippingAddresses, shippingAddresses));
      if (Object.keys(after).length === 0 && !moved) return { customer: current, warnings: [] };
      const customer = await tx.customer.update({
        where: { id, tenantId },
        data: { ...after, updatedById: userId },
        select: CUSTOMER,
      });
      await this.audit.record(tx, {
        action: "customer.update",
        entityType: "customer",
        entityId: id,
        before: { ...before, ...(moved && { shippingAddresses: current.shippingAddresses }) },
        after: { ...after, ...(moved && { shippingAddresses: customer.shippingAddresses }) },
      });
      return { customer, warnings: await this.warnings(tx, tenantId, id, after) };
    });
    return rejectDuplicates(saving);
  }

  /** Nothing happens if the customer already has the status. */
  async setStatus(id: string, status: RecordStatus): Promise<Customer> {
    return this.database.run(async (tx, { tenantId, userId }) => {
      const current = await this.lock(tx, tenantId, id);
      if (current.status === status) return current;
      const customer = await tx.customer.update({
        where: { id, tenantId },
        data: { status, updatedById: userId },
        select: CUSTOMER,
      });
      await this.audit.record(tx, {
        action: status === "ACTIVE" ? "customer.activate" : "customer.deactivate",
        entityType: "customer",
        entityId: id,
        before: { status: current.status },
        after: { status },
      });
      return customer;
    });
  }

  /**
   * An active customer as a document names them, locked until the transaction ends. Undefined for one that
   * is inactive or not of the business.
   */
  async findActive(tx: TenantClient, tenantId: string, id: string): Promise<DocumentCustomer | undefined> {
    await tx.$queryRaw`SELECT 1 FROM customers WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR SHARE`;
    return this.findForDocument(tx, tenantId, id, "ACTIVE");
  }

  /** The same without a lock, for information only. Of any status if none is given. */
  async findForDocument(
    tx: TenantClient,
    tenantId: string,
    id: string,
    status?: RecordStatus,
  ): Promise<DocumentCustomer | undefined> {
    const customer = await tx.customer.findFirst({
      where: { tenantId, id, status },
      select: {
        name: true,
        phone: true,
        gstin: true,
        stateCode: true,
        billingAddress: true,
        city: true,
        postalCode: true,
        shippingAddresses: { where: { isDefault: true, status: "ACTIVE" }, select: { address: true } },
      },
    });
    if (!customer) return undefined;
    const { billingAddress, city, postalCode, shippingAddresses, ...rest } = customer;
    const place = [city, postalCode].filter(Boolean).join(" ");
    return {
      id,
      ...rest,
      billingAddress: [billingAddress, place].filter(Boolean).join("\n") || null,
      streetAddress: billingAddress || null,
      shippingAddress: shippingAddresses[0]?.address ?? null,
    };
  }

  /**
   * Whom a payment or ledger is about. Also an inactive one, as old debts are still paid. Undefined for one that is
   * not of the business.
   *
   * @param lock Makes other payments of the same customer wait until the transaction ends.
   */
  async identify(
    tx: TenantClient,
    tenantId: string,
    id: string,
    { lock }: { lock: boolean },
  ): Promise<PartyIdentity | undefined> {
    if (lock) {
      await tx.$queryRaw`
        SELECT 1 FROM customers WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
    }
    const customer = await tx.customer.findFirst({
      where: { tenantId, id },
      select: { customerCode: true, name: true, status: true },
    });
    if (!customer) return undefined;
    return { id, code: customer.customerCode, name: customer.name, status: customer.status };
  }

  private async find(tx: TenantClient, tenantId: string, id: string): Promise<Customer> {
    const customer = await tx.customer.findFirst({ where: { tenantId, id }, select: CUSTOMER });
    // The same answer for a customer of another business.
    if (!customer) throw new NotFoundException({ code: "CUSTOMER_NOT_FOUND", message: "Debtor not found" });
    return customer;
  }

  /** Waits for other changes of the customer, so that the audit trail has the values really replaced. */
  private async lock(tx: TenantClient, tenantId: string, id: string): Promise<Customer> {
    await tx.$queryRaw`
      SELECT 1 FROM customers WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
    return this.find(tx, tenantId, id);
  }

  private async warnings(
    tx: TenantClient,
    tenantId: string,
    id: string,
    saved: { name?: string | null; phone?: string | null },
  ): Promise<Warning[]> {
    return duplicateWarnings("customer", saved, (filter) =>
      tx.customer.findFirst({ where: { tenantId, id: { not: id }, ...filter }, select: { id: true } }),
    );
  }
}
