import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { requireTenant, requireUser } from "../../common/context/request-context.ts";
import { userByIdentifier } from "../../common/identifier.ts";
import { DatabaseService } from "../../database/database.service.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { RecordStatus } from "../../generated/prisma/enums.ts";
import { AuditService } from "../audit/index.ts";
import type { AddMemberDto } from "./dto/add-member.dto.ts";
import type { ListMembersDto } from "./dto/list-members.dto.ts";
import type { PermissionCode, RoleCode } from "./permission-catalogue.ts";

const MEMBER = {
  id: true,
  status: true,
  role: { select: { code: true, name: true } },
  user: { select: { id: true, name: true, email: true, phone: true, status: true } },
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.BusinessMembershipSelect;

export type Member = Prisma.BusinessMembershipGetPayload<{ select: typeof MEMBER }>;

const OWNER: RoleCode = "BUSINESS_OWNER";
const MANAGE_OWNERS: PermissionCode = "ownership:manage-owners";

/**
 * Members of the selected business. `business_memberships` has no Row-Level Security, so every
 * query filters by the tenant of the verified request context.
 */
@Injectable()
export class MembersService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async list({ page, pageSize }: ListMembersDto): Promise<{ members: Member[]; total: number }> {
    const tenantId = requireTenant().id;
    return this.database.withTenant(tenantId, async (tx) => ({
      members: await tx.businessMembership.findMany({
        where: { tenantId },
        select: MEMBER,
        orderBy: [{ user: { name: "asc" } }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      total: await tx.businessMembership.count({ where: { tenantId } }),
    }));
  }

  async get(id: string): Promise<Member> {
    const tenantId = requireTenant().id;
    return this.database.withTenant(tenantId, (tx) => this.find(tx, tenantId, id));
  }

  /** Gives an existing user access. Creating users needs a way to deliver their first password. */
  async add({ emailOrPhone, role: code }: AddMemberDto): Promise<Member> {
    return this.change(async (tx, tenantId) => {
      this.assertMayManage(code);
      const role = await this.findRole(tx, tenantId, code);
      const user = await tx.user.findFirst({
        where: { ...userByIdentifier(emailOrPhone), status: "ACTIVE" },
        select: { id: true },
      });
      if (!user) {
        throw new NotFoundException({ code: "USER_NOT_FOUND", message: "No active user has this email or number" });
      }
      const existing = await tx.businessMembership.findFirst({
        where: { tenantId, userId: user.id },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException({
          code: "MEMBER_EXISTS",
          message: "This user is already a member of the business, possibly a deactivated one",
        });
      }
      const member = await tx.businessMembership.create({
        data: { tenantId, userId: user.id, roleId: role.id },
        select: MEMBER,
      });
      await this.audit.record(tx, {
        action: "member.add",
        entityType: "business_membership",
        entityId: member.id,
        after: { userId: user.id, role: code, status: member.status },
      });
      return member;
    });
  }

  async changeRole(id: string, code: string): Promise<Member> {
    return this.change(async (tx, tenantId) => {
      const member = await this.findChangeable(tx, tenantId, id);
      this.assertMayManage(code);
      if (member.role.code === code) return member;
      const role = await this.findRole(tx, tenantId, code);
      await this.assertOwnerRemains(tx, tenantId, member);
      return this.save(tx, tenantId, member, {
        action: "member.change-role",
        data: { roleId: role.id },
        before: { role: member.role.code },
        after: { role: code },
      });
    });
  }

  /** Takes effect with the member's next request. Their account and other businesses are not affected. */
  async setStatus(id: string, status: RecordStatus): Promise<Member> {
    return this.change(async (tx, tenantId) => {
      const member = await this.findChangeable(tx, tenantId, id);
      if (member.status === status) return member;
      if (status === "INACTIVE") await this.assertOwnerRemains(tx, tenantId, member);
      return this.save(tx, tenantId, member, {
        action: status === "ACTIVE" ? "member.activate" : "member.deactivate",
        data: { status },
        before: { status: member.status },
        after: { status },
      });
    });
  }

  /** One change of members at a time in each business, so that the checks still hold when it is saved. */
  private async change<T>(work: (tx: Prisma.TransactionClient, tenantId: string) => Promise<T>): Promise<T> {
    const tenantId = requireTenant().id;
    return this.database.withTenant(tenantId, async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM businesses WHERE id = ${tenantId}::uuid FOR NO KEY UPDATE`;
      return work(tx, tenantId);
    });
  }

  private async find(tx: Prisma.TransactionClient, tenantId: string, id: string): Promise<Member> {
    const member = await tx.businessMembership.findFirst({ where: { tenantId, id }, select: MEMBER });
    // The same answer for a member of another business.
    if (!member) throw new NotFoundException({ code: "MEMBER_NOT_FOUND", message: "Member not found" });
    return member;
  }

  private async findChangeable(tx: Prisma.TransactionClient, tenantId: string, id: string): Promise<Member> {
    const member = await this.find(tx, tenantId, id);
    this.assertMayManage(member.role.code);
    if (member.user.id === requireUser().id) {
      throw new ForbiddenException({
        code: "OWN_MEMBERSHIP",
        message: "You cannot change your own membership. Ask another owner or admin",
      });
    }
    return member;
  }

  private async findRole(tx: Prisma.TransactionClient, tenantId: string, code: string): Promise<{ id: string }> {
    const role = await tx.role.findFirst({ where: { tenantId, code, status: "ACTIVE" }, select: { id: true } });
    if (!role) {
      throw new BadRequestException({
        code: "ROLE_NOT_AVAILABLE",
        message: "The business has no such active role",
        errors: [{ field: "role", message: "role must be the code of an active role of the business" }],
      });
    }
    return role;
  }

  /** The permissions of the route cover every role except owner, whether it is given or taken. */
  private assertMayManage(role: string): void {
    if (role === OWNER && !requireTenant().permissions.has(MANAGE_OWNERS)) {
      throw new ForbiddenException("You do not have permission to do this");
    }
  }

  /** Needed although nobody changes their own membership: two owners may remove each other. */
  private async assertOwnerRemains(tx: Prisma.TransactionClient, tenantId: string, leaving: Member): Promise<void> {
    if (leaving.role.code !== OWNER) return;
    const others = await tx.businessMembership.count({
      where: {
        tenantId,
        id: { not: leaving.id },
        status: "ACTIVE",
        role: { code: OWNER, status: "ACTIVE" },
        user: { status: "ACTIVE" },
      },
    });
    if (others === 0) {
      throw new ConflictException({ code: "LAST_OWNER", message: "The business must keep at least one active owner" });
    }
  }

  private async save(
    tx: Prisma.TransactionClient,
    tenantId: string,
    member: Member,
    change: {
      action: `member.${string}`;
      data: { roleId: string } | { status: RecordStatus };
      before: Prisma.InputJsonObject;
      after: Prisma.InputJsonObject;
    },
  ): Promise<Member> {
    const { action, data, before, after } = change;
    const saved = await tx.businessMembership.update({ where: { id: member.id, tenantId }, data, select: MEMBER });
    await this.audit.record(tx, {
      action,
      entityType: "business_membership",
      entityId: member.id,
      before: { userId: member.user.id, ...before },
      after: { userId: member.user.id, ...after },
    });
    return saved;
  }
}
