import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  StreamableFile,
} from "@nestjs/common";
import { type Observable, map } from "rxjs";
import { ApiSuccess } from "../types/api-response.ts";

/** Wraps handler results in {@link ApiSuccess}, once. File downloads are left alone. */
@Injectable()
export class SuccessResponseInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler<unknown>): Observable<unknown> {
    return next
      .handle()
      .pipe(
        map((body) =>
          body instanceof ApiSuccess || body instanceof StreamableFile ? body : new ApiSuccess(body ?? null),
        ),
      );
  }
}
