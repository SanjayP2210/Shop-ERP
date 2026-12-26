import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { AnyPermission, Permissions } from "../access/index.ts";
import { ExpenseCategoryDto, ListExpenseCategoriesDto } from "./dto/expense.dto.ts";
import { ExpenseCategoriesService, type ExpenseCategory } from "./expense-categories.service.ts";

@Controller("expense-categories")
export class ExpenseCategoriesController {
  constructor(private readonly categories: ExpenseCategoriesService) {}

  @AnyPermission(["expenses:view", "expenses:create", "expense-categories:manage"])
  @Get()
  async list(@Query() { status }: ListExpenseCategoriesDto): Promise<ExpenseCategory[]> {
    return this.categories.list(status);
  }

  @Permissions(["expense-categories:manage"])
  @Post()
  async create(@Body() { name }: ExpenseCategoryDto): Promise<ApiSuccess<ExpenseCategory>> {
    return new ApiSuccess(await this.categories.create(name), { message: "Expense category created" });
  }

  @Permissions(["expense-categories:manage"])
  @Patch(":id")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() { name }: ExpenseCategoryDto,
  ): Promise<ApiSuccess<ExpenseCategory>> {
    return new ApiSuccess(await this.categories.rename(id, name), { message: "Expense category updated" });
  }

  @Permissions(["expense-categories:manage"])
  @Post(":id/activate")
  @HttpCode(200)
  async activate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<ExpenseCategory>> {
    return new ApiSuccess(await this.categories.setStatus(id, "ACTIVE"), { message: "Expense category activated" });
  }

  @Permissions(["expense-categories:manage"])
  @Post(":id/deactivate")
  @HttpCode(200)
  async deactivate(@Param("id", ParseUUIDPipe) id: string): Promise<ApiSuccess<ExpenseCategory>> {
    return new ApiSuccess(await this.categories.setStatus(id, "INACTIVE"), { message: "Expense category deactivated" });
  }
}
