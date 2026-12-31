import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type TenantClient, TenantDatabase } from "../../database/tenant-database.ts";
import { containsText } from "../../database/text-filter.ts";
import { violatedIndex } from "../../database/unique-violation.ts";
import type { RecordStatus } from "../../generated/prisma/enums.ts";
import { AuditService, type AuditValues, type ChangedValues, auditValues, changedValues } from "../audit/index.ts";
import type { CatalogQueryDto, SortOrder } from "./dto/list-query.dto.ts";

export interface Key {
  tenantId: string;
  id: string;
}

export interface Filter {
  tenantId: string;
  status?: RecordStatus;
  OR?: Record<string, ReturnType<typeof containsText>>[];
}

interface ListArguments {
  where: Filter;
  orderBy: Record<string, SortOrder>[];
  skip: number;
  take: number;
}

interface NewRecord {
  tenantId: string;
  createdById: string;
  updatedById: string;
}

/**
 * The database calls for one table. Each service writes them out, because the types of Prisma cannot
 * be shared between models.
 *
 * `Row` is what a user may see. `Values` are the values that can change, for comparison and the audit log.
 */
export interface Table<Row, Values, New> {
  findMany(tx: TenantClient, list: ListArguments): Promise<Row[]>;
  count(tx: TenantClient, where: Filter): Promise<number>;
  find(tx: TenantClient, where: Key): Promise<Row | null>;
  /** Makes other changes of this record wait until the transaction ends. */
  lock(tx: TenantClient, key: Key): Promise<unknown>;
  read(tx: TenantClient, where: Key): Promise<Values | null>;
  create(tx: TenantClient, data: New & NewRecord): Promise<{ id: string } & Values>;
  update(tx: TenantClient, where: Key, data: AuditValues<Values> & { updatedById: string }): Promise<unknown>;
}

/** Tells the user which value another record of the business already has. */
export interface Duplicate {
  code: string;
  field: string;
  message: string;
}

/**
 * What categories, brands, units and products have in common. Records are never deleted, only
 * deactivated. Every change is saved together with its audit record, or not at all.
 *
 * Records leave only through `list` and `find`, so that these alone decide what a user may see.
 */
@Injectable()
export abstract class MasterDataService<Row, Values extends { status: RecordStatus }, New extends object> {
  protected abstract readonly table: Table<Row, Values, New>;
  /** Starts the audit actions, for example "category" in "category.create". */
  protected abstract readonly auditName: string;
  protected abstract readonly entityType: string;
  protected abstract readonly notFound: { code: string; message: string };
  /** By the name of the unique index. */
  protected abstract readonly duplicates: Readonly<Record<string, Duplicate>>;
  protected abstract readonly searchIn: readonly (keyof Values & string)[];

  constructor(
    private readonly database: TenantDatabase,
    private readonly audit: AuditService,
  ) {}

  async list(query: CatalogQueryDto): Promise<{ rows: Row[]; total: number }> {
    const { page, pageSize, sortBy, sortOrder } = query;
    return this.database.run(async (tx, { tenantId }) => {
      const where = { ...this.filter(query), tenantId };
      const rows = await this.table.findMany(tx, {
        where,
        // The ID decides between equal values. Without it, a record could be on two pages or on none.
        orderBy: [{ [sortBy]: sortOrder }, { id: sortOrder }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      });
      return { rows, total: await this.table.count(tx, where) };
    });
  }

  async get(id: string): Promise<Row> {
    return this.database.run((tx, { tenantId }) => this.find(tx, { tenantId, id }));
  }

  /** Records that refer to this one keep it. It can no longer be chosen while it is inactive. */
  async setStatus(id: string, status: RecordStatus): Promise<Row> {
    return this.change(id, status === "ACTIVE" ? "activate" : "deactivate", { status } as Partial<Values>);
  }

  protected filter({ status, search }: CatalogQueryDto): Omit<Filter, "tenantId"> {
    return { status, ...(search && { OR: this.searchIn.map((field) => ({ [field]: containsText(search) })) }) };
  }

  protected async insert(values: New): Promise<Row> {
    return this.database.run(async (tx, { tenantId, userId }) => {
      await this.beforeCreate?.(tx, tenantId, values);
      const data = { ...values, tenantId, createdById: userId, updatedById: userId };
      const { id, ...created } = await this.saved(this.table.create(tx, data));
      await this.record(tx, id, "create", { after: auditValues(created) });
      return this.find(tx, { tenantId, id });
    });
  }

  /** Saves and audits the values that really differ. */
  protected async change(id: string, action: string, requested: Partial<Values>): Promise<Row> {
    return this.database.run(async (tx, { tenantId, userId }) => {
      const key = { tenantId, id };
      await this.table.lock(tx, key);
      const current = await this.table.read(tx, key);
      if (!current) throw new NotFoundException(this.notFound);
      const changes = changedValues(current, this.complete?.(current, requested) ?? requested);
      if (Object.keys(changes.after).length > 0) {
        if (action === "update") await this.beforeUpdate?.(tx, key, current, changes.after);
        await this.saved(this.table.update(tx, key, { ...changes.after, updatedById: userId }));
        await this.recordChange(tx, id, action, changes);
      }
      return this.find(tx, key);
    });
  }

  /** Adds values that follow from the requested ones. Throws if they do not fit together. */
  protected complete?(current: Values, requested: Partial<Values>): Partial<Values>;

  /** Rules that need the database. They run in the transaction of the change and throw to refuse it. */
  protected beforeCreate?(tx: TenantClient, tenantId: string, values: New): Promise<void>;

  /** @param after Only the values that differ from `current`. */
  protected beforeUpdate?(tx: TenantClient, key: Key, current: Values, after: AuditValues<Values>): Promise<void>;

  protected async recordChange(
    tx: TenantClient,
    id: string,
    action: string,
    changes: ChangedValues<Values>,
  ): Promise<void> {
    await this.record(tx, id, action, changes);
  }

  protected async record(
    tx: TenantClient,
    entityId: string,
    action: string,
    { before, after }: { before?: object; after: object },
  ): Promise<void> {
    await this.audit.record(tx, {
      action: `${this.auditName}.${action}`,
      entityType: this.entityType,
      entityId,
      before,
      after,
    });
  }

  /** The same answer for a record that does not exist and for one of another business. */
  private async find(tx: TenantClient, key: Key): Promise<Row> {
    const row = await this.table.find(tx, key);
    if (!row) throw new NotFoundException(this.notFound);
    return row;
  }

  /** The unique indexes decide, because two requests can use the same value at once. */
  private async saved<T>(write: Promise<T>): Promise<T> {
    try {
      return await write;
    } catch (error) {
      const duplicate = this.duplicates[violatedIndex(error) ?? ""];
      if (!duplicate) throw error;
      const { code, field, message } = duplicate;
      throw new ConflictException({ code, message, errors: [{ field, message }] });
    }
  }
}
