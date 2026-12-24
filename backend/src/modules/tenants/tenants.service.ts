import { Injectable } from "@nestjs/common";
import { requireTenant } from "../../common/context/request-context.ts";
import { DatabaseService } from "../../database/database.service.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { type AuditEntry, AuditService } from "../audit/index.ts";
import type { UpdateBusinessDto } from "./dto/update-business.dto.ts";
import type { UpdateSettingsDto } from "./dto/update-settings.dto.ts";

const PROFILE = {
  id: true,
  code: true,
  name: true,
  gstin: true,
  stateCode: true,
  email: true,
  phone: true,
  address: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.BusinessSelect;

const SETTINGS = { timezone: true, currency: true } satisfies Prisma.BusinessSelect;

export type BusinessProfile = Prisma.BusinessGetPayload<{ select: typeof PROFILE }>;
export type BusinessSettings = Prisma.BusinessGetPayload<{ select: typeof SETTINGS }>;

type Changes = Partial<Omit<BusinessProfile, "id" | "createdAt" | "updatedAt"> & BusinessSettings>;

/**
 * The selected business. `businesses` has no Row-Level Security, so every query here takes the ID
 * from the verified request context, and no method accepts one.
 */
@Injectable()
export class TenantsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async getProfile(): Promise<BusinessProfile> {
    return this.database.unscoped.business.findUniqueOrThrow({ where: { id: requireTenant().id }, select: PROFILE });
  }

  async getSettings(): Promise<BusinessSettings> {
    return this.database.unscoped.business.findUniqueOrThrow({ where: { id: requireTenant().id }, select: SETTINGS });
  }

  async updateProfile(changes: UpdateBusinessDto): Promise<BusinessProfile> {
    await this.change("business.update", changes);
    return this.getProfile();
  }

  async updateSettings(changes: UpdateSettingsDto): Promise<BusinessSettings> {
    await this.change("business.update-settings", changes);
    return this.getSettings();
  }

  /** Ends all access to the business at once and keeps its data. The API cannot undo it. */
  async deactivate(): Promise<void> {
    await this.change("business.deactivate", { status: "INACTIVE" });
  }

  /** Saves and audits the values that really differ. */
  private async change(action: AuditEntry["action"], requested: Changes): Promise<void> {
    const { id } = requireTenant();
    await this.database.withTenant(id, async (tx) => {
      // Simultaneous changes wait here, so that each is audited against the values it replaced.
      await tx.$queryRaw`SELECT 1 FROM businesses WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
      const current = await tx.business.findUniqueOrThrow({ where: { id }, select: { ...PROFILE, ...SETTINGS } });

      const before: Record<string, string | null> = {};
      const after: Record<string, string | null> = {};
      for (const field of Object.keys(requested) as (keyof Changes)[]) {
        const value = requested[field];
        if (value === undefined || value === current[field]) continue;
        before[field] = current[field];
        after[field] = value;
      }
      if (Object.keys(after).length === 0) return;

      await tx.business.update({ where: { id }, data: after, select: { id: true } });
      await this.audit.record(tx, { action, entityType: "business", entityId: id, before, after });
    });
  }
}
