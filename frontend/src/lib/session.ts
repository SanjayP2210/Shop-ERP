import { useSyncExternalStore } from "react";
import * as z from "zod";
import { ApiError, type ApiResult, type RequestOptions, send } from "./api-client";

const profileSchema = z.object({
  user: z.object({ id: z.string(), name: z.string(), email: z.string().nullable(), phone: z.string().nullable() }),
  memberships: z.array(
    z.object({
      businessId: z.string(),
      businessName: z.string(),
      role: z.object({ code: z.string(), name: z.string() }),
      permissions: z.array(z.string()),
    }),
  ),
  activeBusinessId: z.string().nullable(),
});
const grantSchema = profileSchema.extend({ accessToken: z.string() });

export type Profile = z.infer<typeof profileSchema>;
export type Membership = Profile["memberships"][number];

export type SessionState =
  | { status: "restoring" }
  /** Whether the user is signed in is unknown, because the server did not answer. */
  | { status: "unavailable"; error: ApiError }
  /** `none` if there was no session, `expired` if the server ended it. */
  | { status: "signed-out"; reason: "none" | "expired" | "left" }
  | { status: "signed-in"; profile: Profile };

const REFRESH_ATTEMPTS = 4;
const REFRESH_PAUSE = 400;

/**
 * Who is signed in, and for which business. The access token stays in this module's memory. The refresh
 * token is in a cookie that scripts cannot read.
 */
class Session {
  private state: SessionState = { status: "restoring" };
  private accessToken: string | undefined;
  private refreshing: Promise<void> | undefined;
  private reloading: Promise<void> | undefined;
  private readonly listeners = new Set<() => void>();
  private readonly scopeListeners = new Set<() => void>();

  readonly getState = (): SessionState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Calls back when another user or business becomes active, before anything is rendered for it. */
  onScopeChange(listener: () => void): () => void {
    this.scopeListeners.add(listener);
    return () => this.scopeListeners.delete(listener);
  }

  /** Continues the session after the page was loaded. */
  async restore(): Promise<void> {
    this.set({ status: "restoring" });
    try {
      await this.refresh();
    } catch (error) {
      // A 401 has already signed out.
      if (this.state.status === "restoring") this.set({ status: "unavailable", error: asApiError(error) });
    }
  }

  async signIn(identifier: string, password: string): Promise<void> {
    this.accept(await send("/auth/login", grantSchema, { method: "POST", body: { identifier, password } }));
  }

  /** Fails, and stays signed in, if the server cannot end the session: the cookie would still work. */
  async signOut(): Promise<void> {
    await send("/auth/logout", z.null(), { method: "POST" });
    this.end("left");
  }

  async selectBusiness(businessId: string): Promise<void> {
    this.accept(await this.request("/auth/select-business", grantSchema, { method: "POST", body: { businessId } }));
  }

  /** Sends a request as the signed-in user. Refreshes the access token once if it has expired. */
  async request<T>(path: string, schema: z.ZodType<T>, options: RequestOptions = {}): Promise<ApiResult<T>> {
    const scope = this.scope();
    const token = this.accessToken;
    try {
      return await send(path, schema, options, token);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 403 && ["FORBIDDEN", "BUSINESS_NOT_SELECTED"].includes(error.code)) {
        void this.reloadProfile();
      }
      if (error.status !== 401) throw error;
    }
    // Another request may have refreshed it meanwhile.
    if (this.accessToken === token) await this.refresh();
    if (this.scope() !== scope) {
      throw new ApiError(0, "BUSINESS_CHANGED", "The business was changed in another tab. Nothing was saved.");
    }
    return send(path, schema, options, this.accessToken);
  }

  /** Requests that find the token expired at the same time share one refresh, because each cookie works once. */
  private refresh(): Promise<void> {
    this.refreshing ??= this.exchangeCookie().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  private async exchangeCookie(): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        this.accept(await send("/auth/refresh", grantSchema, { method: "POST" }));
        return;
      } catch (error) {
        const { status, code } = asApiError(error);
        if (status === 401) this.end(this.state.status === "signed-in" ? "expired" : "none");
        // Another tab has just used the cookie. The browser gets the next one in a moment.
        if (code !== "REFRESH_CONFLICT" || attempt === REFRESH_ATTEMPTS) throw error;
        await new Promise((resolve) => setTimeout(resolve, REFRESH_PAUSE));
      }
    }
  }

  /**
   * Loads the permissions and the names of the businesses again. For when the server refused something that the page
   * offered, or when they were changed here.
   */
  reloadProfile(): Promise<void> {
    this.reloading ??= send("/auth/me", profileSchema, {}, this.accessToken)
      .then(({ data }) => {
        if (this.state.status === "signed-in") this.setProfile(data);
      })
      .catch(() => undefined) // Whoever asks for it has already reported what happened.
      .finally(() => {
        this.reloading = undefined;
      });
    return this.reloading;
  }

  private accept({ data: { accessToken, ...profile } }: ApiResult<z.infer<typeof grantSchema>>): void {
    this.accessToken = accessToken;
    this.setProfile(profile);
  }

  private setProfile(profile: Profile): void {
    // The same object while nothing changed, so that refreshing the token renders nothing.
    if (this.state.status === "signed-in" && JSON.stringify(this.state.profile) === JSON.stringify(profile)) return;
    this.set({ status: "signed-in", profile });
  }

  private end(reason: "none" | "expired" | "left"): void {
    this.accessToken = undefined;
    this.set({ status: "signed-out", reason });
  }

  private scope(): string {
    if (this.state.status !== "signed-in") return "";
    const { user, activeBusinessId } = this.state.profile;
    return `${user.id} ${activeBusinessId}`;
  }

  private set(state: SessionState): void {
    const before = this.scope();
    this.state = state;
    if (this.scope() !== before) this.scopeListeners.forEach((listener) => listener());
    this.listeners.forEach((listener) => listener());
  }
}

const asApiError = (error: unknown): ApiError =>
  error instanceof ApiError ? error : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Try again.");

export const session = new Session();

export const useSession = (): SessionState => useSyncExternalStore(session.subscribe, session.getState);

/** The API for features: requests as the signed-in user, for the business selected in the session. */
export const api = {
  get: <T>(path: string, schema: z.ZodType<T>, options?: Pick<RequestOptions, "query" | "signal">) =>
    session.request(path, schema, options),
  post: <T>(path: string, schema: z.ZodType<T>, body?: unknown, options?: Pick<RequestOptions, "idempotencyKey">) =>
    session.request(path, schema, { ...options, method: "POST", body }),
  put: <T>(path: string, schema: z.ZodType<T>, body: unknown) => session.request(path, schema, { method: "PUT", body }),
  patch: <T>(path: string, schema: z.ZodType<T>, body: unknown) =>
    session.request(path, schema, { method: "PATCH", body }),
  delete: (path: string) => session.request(path, z.null(), { method: "DELETE" }),
};
