import * as z from "zod";
import { ApiError, type ApiResult, type RequestOptions, send } from "./api-client";

export type SessionState<Profile> =
  | { status: "restoring" }
  /** Whether the user is signed in is unknown, because the server did not answer. */
  | { status: "unavailable"; error: ApiError }
  /** `none` if there was no session, `expired` if the server ended it. */
  | { status: "signed-out"; reason: "none" | "expired" | "left" }
  | { status: "signed-in"; profile: Profile };

const REFRESH_ATTEMPTS = 4;
const REFRESH_PAUSE = 400;

/**
 * Who is signed in. The access token stays in the memory of this object. The refresh token is in a cookie that
 * scripts cannot read. Users of a business and administrators of the platform have one each, with other endpoints.
 */
export abstract class SessionStore<Profile> {
  protected state: SessionState<Profile> = { status: "restoring" };
  protected accessToken: string | undefined;
  private refreshing: Promise<void> | undefined;
  private readonly listeners = new Set<() => void>();
  private readonly scopeListeners = new Set<() => void>();

  /**
   * @param base Of the endpoints `refresh` and `logout`.
   * @param grantSchema Of an answer that brings an access token with the profile.
   */
  protected constructor(
    private readonly base: string,
    private readonly grantSchema: z.ZodType<Profile & { accessToken: string }>,
  ) {}

  readonly getState = (): SessionState<Profile> => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Calls back when what is loaded belongs to somebody else from now on, before anything is rendered for them. */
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

  /** Fails, and stays signed in, if the server cannot end the session: the cookie would still work. */
  async signOut(): Promise<void> {
    await send(`${this.base}/logout`, z.null(), { method: "POST" });
    this.end("left");
  }

  /** Sends a request as the signed-in user. Refreshes the access token once if it has expired. */
  async request<T>(path: string, schema: z.ZodType<T>, options: RequestOptions = {}): Promise<ApiResult<T>> {
    const scope = this.scope();
    const token = this.accessToken;
    try {
      return await send(path, schema, options, token);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.onRefusal?.(error);
      if (error.status !== 401) throw error;
    }
    // Another request may have refreshed it meanwhile.
    if (this.accessToken === token) await this.refresh();
    if (this.scope() !== scope) throw this.scopeChanged();
    return send(path, schema, options, this.accessToken);
  }

  /** Whose data is on the screen. Empty if nobody is signed in. */
  protected abstract scope(): string;

  protected abstract scopeChanged(): ApiError;

  /** Lets a session react to an error besides reporting it. */
  protected onRefusal?(error: ApiError): void;

  protected accept({ data }: ApiResult<Profile & { accessToken: string }>): void {
    const { accessToken, ...profile } = data;
    this.accessToken = accessToken;
    this.setProfile(profile as Profile);
  }

  protected setProfile(profile: Profile): void {
    // The same object while nothing changed, so that refreshing the token renders nothing.
    if (this.state.status === "signed-in" && JSON.stringify(this.state.profile) === JSON.stringify(profile)) return;
    this.set({ status: "signed-in", profile });
  }

  protected end(reason: "none" | "expired" | "left"): void {
    this.accessToken = undefined;
    this.set({ status: "signed-out", reason });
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
        this.accept(await send(`${this.base}/refresh`, this.grantSchema, { method: "POST" }));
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

  private set(state: SessionState<Profile>): void {
    const before = this.scope();
    this.state = state;
    if (this.scope() !== before) this.scopeListeners.forEach((listener) => listener());
    this.listeners.forEach((listener) => listener());
  }
}

const asApiError = (error: unknown): ApiError =>
  error instanceof ApiError ? error : new ApiError(0, "UNKNOWN_ERROR", "Something went wrong. Try again.");
