import { Injectable } from "@nestjs/common";
import { requireTenant } from "../../common/context/request-context.ts";
import { DatabaseService } from "../../database/database.service.ts";
import type { TenantClient } from "../../database/tenant-database.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import { AccessService } from "../access/index.ts";
import { type AuditEntry, AuditService, changedValues } from "../audit/index.ts";
import type { UpdateBusinessDto } from "./dto/update-business.dto.ts";
import type { UpdateSettingsDto } from "./dto/update-settings.dto.ts";

const PROFILE = {
  id: true,
  code: true,
  name: true,
  ownerName: true,
  gstin: true,
  isCompositionTaxpayer: true,
  pan: true,
  drugLicenceNumbers: true,
  stateCode: true,
  email: true,
  phone: true,
  address: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.BusinessSelect;

const SETTINGS = { timezone: true, currency: true, salesPricesIncludeTax: true } satisfies Prisma.BusinessSelect;

export type BusinessProfile = Prisma.BusinessGetPayload<{ select: typeof PROFILE }>;
export type BusinessSettings = Prisma.BusinessGetPayload<{ select: typeof SETTINGS }>;

/** What the documents of the business depend on. */
export interface DocumentSettings {
  /** Decides, with the state of the other party, between CGST with SGST and IGST. */
  stateCode: string | null;
  timezone: string;
  /** The seller, as an invoice names it. */
  name: string;
  gstin: string | null;
  isCompositionTaxpayer: boolean;
  pan: string | null;
  drugLicenceNumbers: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  /** For new sales. Each keeps the value it was created with. */
  salesPricesIncludeTax: boolean;
}

type Changes = Partial<Omit<BusinessProfile, "id" | "createdAt" | "updatedAt"> & BusinessSettings>;

/**
 * The selected business. `businesses` has no Row-Level Security, so every query here takes the ID
 * from the verified request context, and no method accepts one.
 */
@Injectable()
export class TenantsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async getProfile(): Promise<BusinessProfile> {
    return this.database.unscoped.business.findUniqueOrThrow({ where: { id: requireTenant().id }, select: PROFILE });
  }

  async getSettings(): Promise<BusinessSettings> {
    return this.database.unscoped.business.findUniqueOrThrow({ where: { id: requireTenant().id }, select: SETTINGS });
  }

  /**
   * Read in the transaction of another module.
   *
   * @param lock Keeps the business from changing or being deactivated until the transaction ends.
   */
  async documentSettings(tx: TenantClient, { lock }: { lock: boolean }): Promise<DocumentSettings> {
    const [settings] = await tx.$queryRaw<DocumentSettings[]>`
      SELECT state_code AS "stateCode", timezone, name, gstin, pan, phone, email, address,
        drug_licence_numbers AS "drugLicenceNumbers", is_composition_taxpayer AS "isCompositionTaxpayer", sales_prices_include_tax AS "salesPricesIncludeTax"
      FROM businesses
      WHERE id = ${requireTenant().id}::uuid ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}`;
    if (!settings) throw new Error("The selected business does not exist");
    return settings;
  }

  async updateProfile(changes: UpdateBusinessDto): Promise<BusinessProfile> {
    await this.change("business.update", changes);
    return this.getProfile();
  }

  async updateSettings(changes: UpdateSettingsDto): Promise<BusinessSettings> {
    await this.change("business.update-settings", changes);
    return this.getSettings();
  }

  /** Ends all access to the business at once and keeps its data. Undone by `npm run business:reactivate`. */
  async deactivate(): Promise<void> {
    await this.change("business.deactivate", { status: "INACTIVE" });
  }

  /** Saves and audits the values that really differ. */
  private async change(action: AuditEntry["action"], requested: Changes): Promise<void> {
    await this.access.changeBusiness(async (tx, id) => {
      const current = await tx.business.findUniqueOrThrow({ where: { id }, select: { ...PROFILE, ...SETTINGS } });
      const { before, after } = changedValues<Required<Changes>>(current, requested);
      if (Object.keys(after).length === 0) return;

      await tx.business.update({ where: { id }, data: after, select: { id: true } });
      await this.audit.record(tx, { action, entityType: "business", entityId: id, before, after });
    });
  }
}
