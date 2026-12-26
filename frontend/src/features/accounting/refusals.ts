import { ApiError } from "@/lib/api-client";

/**
 * The API has looked at the request and refused it, so nothing of it is recorded. Not so for CONCURRENT_CHANGE, which
 * a repeat gets while the first request is still running and may yet be saved.
 */
export const isRefused = (error: unknown) =>
  error instanceof ApiError && [400, 409, 422].includes(error.status) && error.code !== "CONCURRENT_CHANGE";
