import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { CategoriesService, type Category } from "./categories.service.ts";
import { CreateCategoryDto, UpdateCategoryDto } from "./dto/category.dto.ts";
import { ListMasterDataDto } from "./dto/list-query.dto.ts";

/** Product categories of the selected business. */
@Controller("product-categories")
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Permissions(["categories:view"])
  @Get()
  async list(@Query() query: ListMasterDataDto): Promise<ApiSuccess<Category[]>> {
    const { rows, total } = await this.categories.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["categories:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<Category> {
    return this.categories.get(id);
  }

  @Permissions(["categories:create"])
  @Post()
  async create(@Body() body: CreateCategoryDto): Promise<ApiSuccess<Category>> {
    return new ApiSuccess(await this.categories.create(body), { message: "Category created" });
  }

  @Permissions(["categories:update"])
  @Patch(":id")
  async update(@Param("id", ParseUUIDPipe) id: string, @Body() body: UpdateCategoryDto): Promise<ApiSuccess<Category>> {
    return new ApiSuccess(await this.categories.update(id, body), { message: "Category updated" });
  }

  @Permissions(["categories:update"])
  @Post(":id/activate")
  @HttpCode(200)
  async activate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Category>> {
    return new ApiSuccess(await this.categories.setStatus(id, "ACTIVE"), { message: "Category activated" });
  }

  @Permissions(["categories:deactivate"])
  @Post(":id/deactivate")
  @HttpCode(200)
  async deactivate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Category>> {
    return new ApiSuccess(await this.categories.setStatus(id, "INACTIVE"), { message: "Category deactivated" });
  }
}
