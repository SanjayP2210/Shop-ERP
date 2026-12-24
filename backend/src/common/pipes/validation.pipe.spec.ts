import { describe, expect, it } from "@jest/globals";
import { BadRequestException } from "@nestjs/common";
import { Type } from "class-transformer";
import { IsNumberString, IsString, ValidateNested } from "class-validator";
import { createValidationPipe } from "./validation.pipe.ts";

class Line {
  @IsNumberString()
  amount!: string;
}

class Payload {
  @IsString()
  name!: string;

  @ValidateNested({ each: true })
  @Type(() => Line)
  lines!: Line[];
}

const validate = (value: unknown): Promise<unknown> =>
  createValidationPipe().transform(value, { type: "body", metatype: Payload });

async function rejection(value: unknown): Promise<unknown> {
  const error = await validate(value).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(BadRequestException);
  return (error as BadRequestException).getResponse();
}

describe("validation pipe", () => {
  it("returns a DTO instance and keeps decimal strings as strings", async () => {
    const result = await validate({ name: "a", lines: [{ amount: "10.50" }] });
    expect(result).toBeInstanceOf(Payload);
    expect(result).toEqual({ name: "a", lines: [{ amount: "10.50" }] });
  });

  it("reports unexpected properties", async () => {
    expect(await rejection({ name: "a", lines: [], tenantId: "x" })).toEqual({
      code: "VALIDATION_FAILED",
      message: "Validation failed",
      errors: [{ field: "tenantId", message: "property tenantId should not exist" }],
    });
  });

  it("reports nested fields by path", async () => {
    expect(await rejection({ name: "a", lines: [{ amount: "1" }, { amount: "ten" }] })).toMatchObject({
      errors: [{ field: "lines.1.amount", message: "amount must be a number string" }],
    });
  });
});
