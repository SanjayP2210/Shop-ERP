import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { RequiredIdempotencyKey } from "../settings/index.ts";
import { CreateExpenseDto, ListExpensesDto, ReverseExpenseDto } from "./dto/expense.dto.ts";
import { type Expense, ExpensesService } from "./expenses.service.ts";

@Controller("expenses")
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  /** `meta.amount` is the total of the expenses found that are in effect, on all pages. */
  @Permissions(["expenses:view"])
  @Get()
  async list(@Query() query: ListExpensesDto): Promise<ApiSuccess<Expense[]>> {
    const { rows, total, amount } = await this.expenses.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total, amount } });
  }

  @Permissions(["expenses:view"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<Expense> {
    return this.expenses.get(id);
  }

  @Permissions(["expenses:create"])
  @Post()
  async create(@Body() body: CreateExpenseDto, @RequiredIdempotencyKey() key: string): Promise<ApiSuccess<Expense>> {
    return new ApiSuccess(await this.expenses.create(body, key), { message: "Expense recorded" });
  }

  @Permissions(["expenses:reverse"])
  @Post(":id/reverse")
  @HttpCode(200)
  async reverse(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() { reason, moneyMoved }: ReverseExpenseDto,
  ): Promise<ApiSuccess<Expense>> {
    return new ApiSuccess(await this.expenses.reverse(id, reason, moneyMoved), { message: "Expense reversed" });
  }
}
