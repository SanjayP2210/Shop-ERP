import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { PageQueryDto } from "../../common/dto/page-query.dto.ts";
import { RateLimitGuard } from "../../common/guards/rate-limit.guard.ts";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "./access.decorators.ts";
import { AddMemberDto } from "./dto/add-member.dto.ts";
import { ChangeRoleDto } from "./dto/change-role.dto.ts";
import { type Member, MembersService } from "./members.service.ts";

/** Members of the selected business. Changes that involve an owner need more; the service checks that. */
@Controller("business/members")
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Permissions(["users:view"])
  @Get()
  async list(@Query() query: PageQueryDto): Promise<ApiSuccess<Member[]>> {
    const { members, total } = await this.members.list(query);
    return new ApiSuccess(members, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["users:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<Member> {
    return this.members.get(id);
  }

  /** Limited, because the answer reveals whether an account exists. */
  @Permissions(["users:create"])
  @UseGuards(RateLimitGuard)
  @Post()
  async addMember(@Body() body: AddMemberDto): Promise<ApiSuccess<Member>> {
    return new ApiSuccess(await this.members.add(body), { message: "Member added" });
  }

  @Permissions(["users:update"])
  @Patch(":id")
  async changeRole(@Param("id", ParseUUIDPipe) id: string, @Body() body: ChangeRoleDto): Promise<ApiSuccess<Member>> {
    return new ApiSuccess(await this.members.changeRole(id, body.role), { message: "Role changed" });
  }

  @Permissions(["users:update"])
  @Post(":id/activate")
  @HttpCode(200)
  async activate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Member>> {
    return new ApiSuccess(await this.members.setStatus(id, "ACTIVE"), { message: "Member activated" });
  }

  @Permissions(["users:deactivate"])
  @Post(":id/deactivate")
  @HttpCode(200)
  async deactivate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Member>> {
    return new ApiSuccess(await this.members.setStatus(id, "INACTIVE"), { message: "Member deactivated" });
  }
}
