import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { AnyPermission, Permissions } from "../access/index.ts";
import { CreateOpeningBalanceDto, ListOpeningBalancesDto, ReverseDto } from "./dto/opening-balance.dto.ts";
import { type OpeningBalance, OpeningBalancesService } from "./opening-balances.service.ts";

@Controller("opening-balances")
export class OpeningBalancesController {
  constructor(private readonly balances: OpeningBalancesService) {}

  @AnyPermission(["opening-balances:create", "opening-balances:reverse"])
  @Get()
  async list(@Query() query: ListOpeningBalancesDto): Promise<ApiSuccess<OpeningBalance[]>> {
    const { rows, total } = await this.balances.list(query);
    return new ApiSuccess(rows, { meta: { page: query.page, pageSize: query.pageSize, total } });
  }

  @AnyPermission(["opening-balances:create", "opening-balances:reverse"])
  @Get(":id")
  async get(@Param("id", ParseUUIDPipe) id: string): Promise<OpeningBalance> {
    return this.balances.get(id);
  }

  @Permissions(["opening-balances:create"])
  @Post()
  async create(@Body() body: CreateOpeningBalanceDto): Promise<ApiSuccess<OpeningBalance>> {
    return new ApiSuccess(await this.balances.create(body), { message: "Opening balance posted" });
  }

  @Permissions(["opening-balances:reverse"])
  @Post(":id/reverse")
  @HttpCode(200)
  async reverse(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() { reason }: ReverseDto,
  ): Promise<ApiSuccess<OpeningBalance>> {
    return new ApiSuccess(await this.balances.reverse(id, reason), { message: "Opening balance reversed" });
  }
}
