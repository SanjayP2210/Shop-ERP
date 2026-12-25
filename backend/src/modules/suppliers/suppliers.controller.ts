import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { CreateSupplierDto } from "./dto/create-supplier.dto.ts";
import { ListSuppliersDto } from "./dto/list-suppliers.dto.ts";
import { UpdateSupplierDto } from "./dto/update-supplier.dto.ts";
import { type Supplier, SuppliersService } from "./suppliers.service.ts";

@Controller("suppliers")
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Permissions(["suppliers:view"])
  @Get()
  async list(@Query() query: ListSuppliersDto): Promise<ApiSuccess<Supplier[]>> {
    const { suppliers, total } = await this.suppliers.list(query);
    return new ApiSuccess(suppliers, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["suppliers:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<Supplier> {
    return this.suppliers.get(id);
  }

  @Permissions(["suppliers:create"])
  @Post()
  async create(@Body() body: CreateSupplierDto): Promise<ApiSuccess<Supplier>> {
    const { supplier, warnings } = await this.suppliers.create(body);
    return new ApiSuccess(supplier, { message: "Supplier created", meta: { warnings } });
  }

  @Permissions(["suppliers:update"])
  @Patch(":id")
  async update(@Param("id", ParseUUIDPipe) id: string, @Body() body: UpdateSupplierDto): Promise<ApiSuccess<Supplier>> {
    const { supplier, warnings } = await this.suppliers.update(id, body);
    return new ApiSuccess(supplier, { message: "Supplier updated", meta: { warnings } });
  }

  // Both need the same permission, or whoever may only edit could undo a deactivation.

  @Permissions(["suppliers:deactivate"])
  @Post(":id/activate")
  @HttpCode(200)
  async activate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Supplier>> {
    return new ApiSuccess(await this.suppliers.setStatus(id, "ACTIVE"), { message: "Supplier activated" });
  }

  @Permissions(["suppliers:deactivate"])
  @Post(":id/deactivate")
  @HttpCode(200)
  async deactivate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Supplier>> {
    return new ApiSuccess(await this.suppliers.setStatus(id, "INACTIVE"), { message: "Supplier deactivated" });
  }
}
