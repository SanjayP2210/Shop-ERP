import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { CreateCustomerDto } from "./dto/create-customer.dto.ts";
import { ListCustomersDto } from "./dto/list-customers.dto.ts";
import { UpdateCustomerDto } from "./dto/update-customer.dto.ts";
import { type Customer, type CustomerSummary, CustomersService } from "./customers.service.ts";

@Controller("customers")
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Permissions(["customers:view"])
  @Get()
  async list(@Query() query: ListCustomersDto): Promise<ApiSuccess<CustomerSummary[]>> {
    const { customers, total } = await this.customers.list(query);
    return new ApiSuccess(customers, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @Permissions(["customers:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<Customer> {
    return this.customers.get(id);
  }

  @Permissions(["customers:create"])
  @Post()
  async create(@Body() body: CreateCustomerDto): Promise<ApiSuccess<Customer>> {
    const { customer, warnings } = await this.customers.create(body);
    return new ApiSuccess(customer, { message: "Customer created", meta: { warnings } });
  }

  @Permissions(["customers:update"])
  @Patch(":id")
  async update(@Param("id", ParseUUIDPipe) id: string, @Body() body: UpdateCustomerDto): Promise<ApiSuccess<Customer>> {
    const { customer, warnings } = await this.customers.update(id, body);
    return new ApiSuccess(customer, { message: "Customer updated", meta: { warnings } });
  }

  // Both need the same permission, or whoever may only edit could undo a deactivation.

  @Permissions(["customers:deactivate"])
  @Post(":id/activate")
  @HttpCode(200)
  async activate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Customer>> {
    return new ApiSuccess(await this.customers.setStatus(id, "ACTIVE"), { message: "Customer activated" });
  }

  @Permissions(["customers:deactivate"])
  @Post(":id/deactivate")
  @HttpCode(200)
  async deactivate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<Customer>> {
    return new ApiSuccess(await this.customers.setStatus(id, "INACTIVE"), { message: "Customer deactivated" });
  }
}
