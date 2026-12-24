/**
 * Body of every successful response. Handlers normally return plain data, which is
 * wrapped automatically. They return an ApiSuccess to set the message or meta.
 */
export class ApiSuccess<T> {
  readonly success = true;
  readonly message: string;
  readonly data: T;
  readonly meta: Record<string, unknown> | null;

  constructor(data: T, options: { message?: string; meta?: Record<string, unknown> } = {}) {
    this.message = options.message ?? "Request completed successfully";
    this.data = data;
    this.meta = options.meta ?? null;
  }
}

export interface FieldError {
  /** Path of the field, for example `lines.0.quantity`. */
  field: string;
  message: string;
}

/** Body of every failed response. */
export interface ApiError {
  success: false;
  statusCode: number;
  /** Stable, machine-readable identifier, for example `VALIDATION_FAILED`. */
  code: string;
  message: string;
  errors: FieldError[];
  requestId: string;
  timestamp: string;
  path: string;
}
