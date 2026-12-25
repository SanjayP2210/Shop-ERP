import { Type } from "class-transformer";
import { IsInt, Max, Min } from "class-validator";

/** The page of a list that a request asks for. */
export class PageQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 50;
}
