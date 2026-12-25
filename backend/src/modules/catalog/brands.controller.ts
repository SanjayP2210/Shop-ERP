import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { BrandsService, type Brand } from "./brands.service.ts";
import { CreateBrandDto, UpdateBrandDto } from "./dto/brand.dto.ts";
import { ListMasterDataDto } from "./dto/list-query.dto.ts";

/** Brands of the selected business. They use the permissions of categories. */
@Controller("brands")
export class BrandsController {
  constructor(private readonly brands: BrandsService) {}

  @Permissions(["categories:view"])
  @Get()
  async list(@Query() query: ListMasterDataDto): Promise<ApiSuccess<Brand[]>> {
    const { rows, total } = await this.brands.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["categories:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<Brand> {
    return this.brands.get(id);
  }

  @Permissions(["categories:create"])
  @Post()
  async create(@Body() body: CreateBrandDto): Promise<ApiSuccess<Brand>> {
    return new ApiSuccess(await this.brands.create(body), { message: "Brand created" });
  }

  @Permissions(["categories:update"])
  @Patch(":id")
  async update(@Param("id", ParseUUIDPipe) id: string, @Body() body: UpdateBrandDto): Promise<ApiSuccess<Brand>> {
    return new ApiSuccess(await this.brands.update(id, body), { message: "Brand updated" });
  }

  @Permissions(["categories:update"])
  @Post(":id/activate")
  @HttpCode(200)
  async activate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Brand>> {
    return new ApiSuccess(await this.brands.setStatus(id, "ACTIVE"), { message: "Brand activated" });
  }

  @Permissions(["categories:deactivate"])
  @Post(":id/deactivate")
  @HttpCode(200)
  async deactivate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Brand>> {
    return new ApiSuccess(await this.brands.setStatus(id, "INACTIVE"), { message: "Brand deactivated" });
  }
}
