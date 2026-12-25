import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { UnitsService, type Unit } from "./units.service.ts";
import { CreateUnitDto, UpdateUnitDto } from "./dto/unit.dto.ts";
import { ListMasterDataDto } from "./dto/list-query.dto.ts";

/** Units of measurement of the selected business. They use the permissions of categories. */
@Controller("units")
export class UnitsController {
  constructor(private readonly units: UnitsService) {}

  @Permissions(["categories:view"])
  @Get()
  async list(@Query() query: ListMasterDataDto): Promise<ApiSuccess<Unit[]>> {
    const { rows, total } = await this.units.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["categories:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<Unit> {
    return this.units.get(id);
  }

  @Permissions(["categories:create"])
  @Post()
  async create(@Body() body: CreateUnitDto): Promise<ApiSuccess<Unit>> {
    return new ApiSuccess(await this.units.create(body), { message: "Unit created" });
  }

  @Permissions(["categories:update"])
  @Patch(":id")
  async update(@Param("id", ParseUUIDPipe) id: string, @Body() body: UpdateUnitDto): Promise<ApiSuccess<Unit>> {
    return new ApiSuccess(await this.units.update(id, body), { message: "Unit updated" });
  }

  @Permissions(["categories:update"])
  @Post(":id/activate")
  @HttpCode(200)
  async activate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Unit>> {
    return new ApiSuccess(await this.units.setStatus(id, "ACTIVE"), { message: "Unit activated" });
  }

  @Permissions(["categories:deactivate"])
  @Post(":id/deactivate")
  @HttpCode(200)
  async deactivate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Unit>> {
    return new ApiSuccess(await this.units.setStatus(id, "INACTIVE"), { message: "Unit deactivated" });
  }
}
