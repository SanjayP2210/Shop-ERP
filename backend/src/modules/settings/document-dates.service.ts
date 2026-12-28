import { BadRequestException, ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import { type BusinessDate, addDays, fromDate, toDate, today } from "../../common/business-date.ts";
import { requireTenant } from "../../common/context/request-context.ts";
import type { TenantClient } from "../../database/tenant-database.ts";
import type { PermissionCode } from "../access/index.ts";
import { type FinancialYear, financialYearOf } from "./financial-year.ts";

/** How far back anyone who may confirm a document can date it (OQ-09). */
const BACKDATING_DAYS = 7;
const BACKDATE: PermissionCode = "ownership:backdate";

/** The dates of a request by the field that holds them. */
export type DocumentDates = Record<string, BusinessDate>;

/** Which dates a document may have (OQ-09). */
@Injectable()
export class DocumentDatesService {
  assertNotInFuture(timezone: string, dates: DocumentDates): void {
    const now = today(timezone);
    const errors = Object.entries(dates)
      .filter(([, date]) => date > now)
      .map(([field]) => ({ field, message: `${field} must not be in the future` }));
    if (errors.length > 0) {
      throw new BadRequestException({ code: "DATE_IN_FUTURE", message: "A date is in the future", errors });
    }
  }

  /** Whether a date is so far back that only the owner may confirm a document with it. */
  isBackdated(timezone: string, date: BusinessDate): boolean {
    return date < addDays(today(timezone), -BACKDATING_DAYS);
  }

  /**
   * The open financial year in which a document is confirmed. It is locked, so that it cannot be closed
   * before the transaction ends. The current year, April to March, is created with its first document.
   *
   * @param isAccepted The date is that of a confirmed document which this one corrects. It is not backdated again.
   */
  async yearForPosting(
    tx: TenantClient,
    tenantId: string,
    timezone: string,
    field: string,
    date: BusinessDate,
    { isAccepted = false }: { isAccepted?: boolean } = {},
  ): Promise<FinancialYear> {
    this.assertNotInFuture(timezone, { [field]: date });
    if (!isAccepted && this.isBackdated(timezone, date) && !requireTenant().permissions.has(BACKDATE)) {
      const message = `Only the owner can confirm a document dated more than ${BACKDATING_DAYS} days ago`;
      throw new ForbiddenException({ code: "BACKDATING_NOT_ALLOWED", message, errors: [{ field, message }] });
    }
    let year = await this.lockYear(tx, tenantId, date);
    if (!year) {
      await this.createYear(tx, tenantId, today(timezone));
      year = await this.lockYear(tx, tenantId, date);
    }
    if (year?.status !== "OPEN") {
      const message = year ? "The financial year of this date is closed" : "There is no financial year for this date";
      const code = year ? "FINANCIAL_YEAR_CLOSED" : "FINANCIAL_YEAR_NOT_FOUND";
      throw new ConflictException({ code, message, errors: [{ field, message }] });
    }
    return { id: year.id, startDate: fromDate(year.start_date), endDate: fromDate(year.end_date) };
  }

  /** Refuses to change what a closed financial year holds. The year is locked until the transaction ends. */
  async assertYearOpen(tx: TenantClient, tenantId: string, financialYearId: string): Promise<void> {
    const [year] = await tx.$queryRaw<{ status: string }[]>`
      SELECT status::text FROM financial_years
      WHERE tenant_id = ${tenantId}::uuid AND id = ${financialYearId}::uuid FOR SHARE`;
    if (year?.status !== "OPEN") {
      throw new ConflictException({ code: "FINANCIAL_YEAR_CLOSED", message: "The financial year is closed" });
    }
  }

  private async lockYear(tx: TenantClient, tenantId: string, date: BusinessDate) {
    const [year] = await tx.$queryRaw<{ id: string; status: string; start_date: Date; end_date: Date }[]>`
      SELECT id, status::text, start_date, end_date FROM financial_years
      WHERE tenant_id = ${tenantId}::uuid AND ${date}::date BETWEEN start_date AND end_date
      ORDER BY start_date LIMIT 1 FOR SHARE`;
    return year;
  }

  /** Only ever the current year: an old date is more often a typing error than a year without records. */
  private async createYear(tx: TenantClient, tenantId: string, now: BusinessDate): Promise<void> {
    const { name, startDate, endDate } = financialYearOf(now);
    const dates = { startDate: toDate(startDate), endDate: toDate(endDate) };
    const overlapping = await tx.financialYear.findFirst({
      where: { tenantId, startDate: { lte: dates.endDate }, endDate: { gte: dates.startDate } },
      select: { id: true },
    });
    if (overlapping) return;
    // Another document may create it at the same moment.
    await tx.financialYear.createMany({ data: [{ tenantId, name, ...dates }], skipDuplicates: true });
  }
}
