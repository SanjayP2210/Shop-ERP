import * as z from "zod";

/** Always on the origin of the application: the API refuses to sign in from another one. */
const BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) || "/api/v1";

const fieldErrorSchema = z.object({ field: z.string(), message: z.string() });
export type FieldError = z.infer<typeof fieldErrorSchema>;

const errorBodySchema = z.object({
  code: z.string(),
  message: z.string(),
  errors: z.array(fieldErrorSchema).default([]),
  requestId: z.string().optional(),
});

/** Why a request failed. `status` is 0 if no usable answer arrived. */
export class ApiError extends Error {
  readonly status: number;
  /** Stable and machine-readable. Branch on this, not on the message. */
  readonly code: string;
  readonly fieldErrors: FieldError[];
  /** For support: names the request in the log of the server. */
  readonly requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    { fieldErrors = [], requestId }: { fieldErrors?: FieldError[]; requestId?: string } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.requestId = requestId;
  }
}

export type QueryValues = Record<string, string | number | boolean | undefined>;

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  query?: QueryValues;
  /** Sent as JSON, except for a file, which is sent as it is. */
  body?: unknown;
  signal?: AbortSignal;
  /** Names one intended action. Repeating the request with the same key does not repeat the action. */
  idempotencyKey?: string;
}

export interface ApiResult<T, M = unknown> {
  data: T;
  message: string;
  meta: M;
}

function url(path: string, query: QueryValues = {}): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(name, String(value));
  }
  const text = params.toString();
  return `${BASE_URL}${path}${text && `?${text}`}`;
}

async function toError(response: Response): Promise<ApiError> {
  const body = errorBodySchema.safeParse(await response.json().catch(() => undefined));
  // A proxy in front of the API answers without the body of the API.
  if (!body.success) {
    return new ApiError(response.status, "SERVER_UNAVAILABLE", "The server cannot be reached. Try again in a moment.");
  }
  const { code, message, errors, requestId } = body.data;
  const seconds = Number(response.headers.get("Retry-After"));
  const text = response.status === 429 && seconds > 0 ? `${message}. Try again in ${wait(seconds)}.` : message;
  return new ApiError(response.status, code, text, { fieldErrors: errors, requestId });
}

const wait = (seconds: number) => (seconds < 90 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`);

/**
 * One request, without a retry. Checks the answer against `schema`, so that a change of the API is noticed
 * here and not somewhere on a page. Features use {@link api} instead, which signs requests in.
 */
export async function send<T>(
  path: string,
  schema: z.ZodType<T>,
  { method = "GET", query, body, signal, idempotencyKey }: RequestOptions = {},
  accessToken?: string,
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { Accept: "application/json", "X-CSRF-Protection": "1" };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const isFile = body instanceof Blob;
  if (body !== undefined) headers["Content-Type"] = isFile ? body.type : "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  let response: Response;
  try {
    response = await fetch(url(path, query), {
      method,
      headers,
      signal,
      credentials: "same-origin",
      body: body === undefined ? undefined : isFile ? body : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(0, "NETWORK_ERROR", "The server cannot be reached. Check your connection and try again.");
  }
  if (!response.ok) throw await toError(response);

  const envelope = z.object({ message: z.string(), data: schema, meta: z.unknown() });
  const answer: unknown = await response.json().catch(() => undefined);
  // Nobody waits for it any more, for example because the page was left while it arrived.
  signal?.throwIfAborted();
  const parsed = envelope.safeParse(answer);
  if (!parsed.success) {
    console.error(`Unexpected answer from ${method} ${path}`, parsed.error.issues);
    throw new ApiError(0, "UNEXPECTED_RESPONSE", "The server sent an answer that this version does not understand.");
  }
  return parsed.data;
}
