import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { runInRequestContext } from "../context/request-context.ts";

export const REQUEST_ID_HEADER = "X-Request-Id";

/** Gives each request an ID, returned to the client and written to the logs, and opens its context. */
export function requestId(_request: Request, response: Response, next: NextFunction): void {
  const id = randomUUID();
  response.setHeader(REQUEST_ID_HEADER, id);
  runInRequestContext({ requestId: id }, next);
}
