import { useSyncExternalStore } from "react";
import * as z from "zod";
import { ApiError, type RequestOptions, send } from "./api-client";
import { SessionStore, type SessionState as StoreState } from "./session-store";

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

export type SessionState = StoreState<Profile>;

/** Who is signed in to a business, and to which one. */
class Session extends SessionStore<Profile> {
  private reloading: Promise<void> | undefined;

  constructor() {
    super("/auth", grantSchema);
  }

  async signIn(identifier: string, password: string): Promise<void> {
    this.accept(await send("/auth/login", grantSchema, { method: "POST", body: { identifier, password } }));
  }

  async selectBusiness(businessId: string): Promise<void> {
    this.accept(await this.request("/auth/select-business", grantSchema, { method: "POST", body: { businessId } }));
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

  protected override onRefusal({ status, code }: ApiError): void {
    if (status === 403 && ["FORBIDDEN", "BUSINESS_NOT_SELECTED"].includes(code)) void this.reloadProfile();
  }

  protected override scope(): string {
    if (this.state.status !== "signed-in") return "";
    const { user, activeBusinessId } = this.state.profile;
    return `${user.id} ${activeBusinessId}`;
  }

  protected override scopeChanged(): ApiError {
    return new ApiError(0, "BUSINESS_CHANGED", "The business was changed in another tab. Nothing was saved.");
  }
}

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
