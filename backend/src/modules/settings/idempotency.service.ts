import { createHash } from "node:crypto";
import {
  BadRequestException,
  type ExecutionContext,
  Injectable,
  UnprocessableEntityException,
  createParamDecorator,
} from "@nestjs/common";
import type { Request } from "express";
import type { TenantClient, TenantScope } from "../../database/tenant-database.ts";

function keyOf(context: ExecutionContext): string | undefined {
  const key = context.switchToHttp().getRequest<Request>().header("Idempotency-Key");
  if (key === undefined || /^[\x21-\x7e]{1,200}$/.test(key)) return key;
  throw new BadRequestException({
    code: "INVALID_IDEMPOTENCY_KEY",
    message: "The Idempotency-Key header must have 1 to 200 visible ASCII characters",
  });
}

/** The `Idempotency-Key` header, or undefined without one. */
export const IdempotencyKey = createParamDecorator((_: unknown, context: ExecutionContext) => keyOf(context));

/** The same, for a request that would post money twice if it were repeated without one. */
export const RequiredIdempotencyKey = createParamDecorator((_: unknown, context: ExecutionContext): string => {
  const key = keyOf(context);
  if (key !== undefined) return key;
  throw new BadRequestException({
    code: "IDEMPOTENCY_KEY_REQUIRED",
    message: "Send an Idempotency-Key header, so that repeating the request cannot post it twice",
  });
});

/** Lets a client repeat a request, for example after a timeout, without doing the work twice. */
@Injectable()
export class IdempotencyService {
  /**
   * Does `work`, or returns the record that it affected when the same user first sent this request. Call it
   * first in the transaction: a repetition waits here until the original has ended, and a failed one leaves
   * nothing behind.
   *
   * Only the ID is kept. The caller reads the record again, so that the answer never shows more than the
   * user may see now.
   *
   * @param request What makes the request the same: everything it contains.
   */
  async once(
    tx: TenantClient,
    { tenantId, userId }: TenantScope,
    key: string | undefined,
    operation: string,
    request: unknown,
    work: () => Promise<string>,
  ): Promise<string> {
    if (key === undefined) return work();
    const requestHash = createHash("sha256")
      .update(JSON.stringify([userId, request]))
      .digest("hex");
    const { count } = await tx.idempotencyKey.createMany({
      data: [{ tenantId, key, operation, requestHash, createdById: userId }],
      skipDuplicates: true,
    });
    const where = { tenantId_key: { tenantId, key } };
    if (count === 1) {
      const id = await work();
      await tx.idempotencyKey.update({ where, data: { response: { id } }, select: { id: true } });
      return id;
    }
    const first = await tx.idempotencyKey.findUniqueOrThrow({ where });
    if (first.operation !== operation || first.requestHash !== requestHash) {
      throw new UnprocessableEntityException({
        code: "IDEMPOTENCY_KEY_REUSED",
        message: "This Idempotency-Key was used for another request",
      });
    }
    return (first.response as { id: string }).id;
  }
}
