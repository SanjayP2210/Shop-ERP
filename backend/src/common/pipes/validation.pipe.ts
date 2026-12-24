import { BadRequestException, ValidationPipe } from "@nestjs/common";
import type { ValidationError } from "class-validator";
import type { FieldError } from "../types/api-response.ts";

function flatten(errors: ValidationError[], parent = ""): FieldError[] {
  return errors.flatMap(({ property, constraints, children }) => {
    const field = `${parent}${property}`;
    return [
      ...Object.values(constraints ?? {}).map((message) => ({ field, message })),
      ...flatten(children ?? [], `${field}.`),
    ];
  });
}

/**
 * Validates input against its DTO and rejects unknown properties. Types are not
 * converted implicitly, because that would turn decimal strings into numbers.
 */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) =>
      new BadRequestException({ code: "VALIDATION_FAILED", message: "Validation failed", errors: flatten(errors) }),
  });
}
