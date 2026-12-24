import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import type { Request, Response } from "express";
import { REQUEST_ID_HEADER } from "../middleware/request-id.middleware.ts";
import type { ApiError, FieldError } from "../types/api-response.ts";

type ErrorDetails = Pick<ApiError, "statusCode" | "code" | "message" | "errors">;

const INTERNAL_ERROR: ErrorDetails = {
  statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
  code: "INTERNAL_SERVER_ERROR",
  message: "Internal server error",
  errors: [],
};

const defaultCode = (statusCode: number): string => HttpStatus[statusCode] ?? "HTTP_ERROR";

/** Client errors raised by Express middleware, such as an oversized body. */
function isClientHttpError(error: unknown): error is Error & { statusCode: number } {
  if (!(error instanceof Error) || !("statusCode" in error)) return false;
  const { statusCode } = error;
  return typeof statusCode === "number" && statusCode >= 400 && statusCode < 500;
}

function describe(exception: unknown): ErrorDetails {
  if (exception instanceof HttpException) {
    const statusCode = exception.getStatus();
    // A plain 500 is unexpected by definition, so its message is not meant for clients.
    if (statusCode === 500) return INTERNAL_ERROR;
    const response = exception.getResponse();
    const { code, errors } = (typeof response === "object" ? response : {}) as {
      code?: string;
      errors?: FieldError[];
    };
    return { statusCode, code: code ?? defaultCode(statusCode), message: exception.message, errors: errors ?? [] };
  }
  if (isClientHttpError(exception)) {
    const { statusCode, message } = exception;
    return { statusCode, code: defaultCode(statusCode), message, errors: [] };
  }
  return INTERNAL_ERROR;
}

/**
 * Turns every exception into an {@link ApiError}. Only the message of a deliberate
 * HTTP exception reaches the client; anything else is logged and reported as a 500.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const details = describe(exception);
    const requestId = String(response.getHeader(REQUEST_ID_HEADER));
    // Without the query string, which may contain personal data.
    const path = request.originalUrl.split("?", 1)[0] ?? "";

    // The body, headers and query are deliberately not logged.
    const summary = `${request.method} ${path} ${details.statusCode} ${details.code} [${requestId}]`;
    if (details.statusCode >= 500) {
      this.logger.error(summary, exception instanceof Error ? exception.stack : String(exception));
    } else {
      this.logger.warn(summary);
    }

    if (response.headersSent) {
      // Too late for an error body: abort, so that the client does not take a partial response as complete.
      response.destroy();
      return;
    }
    const body: ApiError = { success: false, ...details, requestId, timestamp: new Date().toISOString(), path };
    response.status(details.statusCode).json(body);
  }
}
