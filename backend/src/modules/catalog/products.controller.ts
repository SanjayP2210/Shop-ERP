import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { AnyPermission, Permissions } from "../access/index.ts";
import { ListProductsDto } from "./dto/list-query.dto.ts";
import { CreateProductDto, UpdateProductDto } from "./dto/product.dto.ts";
import { type Product, ProductsService } from "./products.service.ts";

/** Products of the selected business. The service leaves out the purchase price for users who may not see costs. */
@Controller("products")
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Permissions(["products:view"])
  @Get()
  async list(@Query() query: ListProductsDto): Promise<ApiSuccess<Product[]>> {
    const { rows, total } = await this.products.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["products:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<Product> {
    return this.products.get(id);
  }

  @Permissions(["products:create"])
  @Post()
  async create(@Body() body: CreateProductDto): Promise<ApiSuccess<Product>> {
    return new ApiSuccess(await this.products.create(body), { message: "Product created" });
  }

  /** Prices and the tax rate need `products:update-prices`, all other fields `products:update`. The service checks that. */
  @AnyPermission(["products:update", "products:update-prices"])
  @Patch(":id")
  async update(@Param("id", ParseUUIDPipe) id: string, @Body() body: UpdateProductDto): Promise<ApiSuccess<Product>> {
    return new ApiSuccess(await this.products.update(id, body), { message: "Product updated" });
  }

  @Permissions(["products:update"])
  @Post(":id/activate")
  @HttpCode(200)
  async activate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Product>> {
    return new ApiSuccess(await this.products.setStatus(id, "ACTIVE"), { message: "Product activated" });
  }

  @Permissions(["products:deactivate"])
  @Post(":id/deactivate")
  @HttpCode(200)
  async deactivate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Product>> {
    return new ApiSuccess(await this.products.setStatus(id, "INACTIVE"), { message: "Product deactivated" });
  }
}
