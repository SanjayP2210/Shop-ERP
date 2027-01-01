import { useSyncExternalStore } from "react";
import * as z from "zod";
import { ApiError, send } from "@/lib/api-client";
import { SessionStore } from "@/lib/session-store";

const profileSchema = z.object({
  administrator: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  permissions: z.array(z.string()),
});
const grantSchema = profileSchema.extend({ accessToken: z.string() });

export type PlatformProfile = z.infer<typeof profileSchema>;

/** Who is signed in to administer the platform. Nothing of it is shared with the session of a business user. */
class PlatformSession extends SessionStore<PlatformProfile> {
  constructor() {
    super("/platform/auth", grantSchema);
  }

  async signIn(email: string, password: string): Promise<void> {
    this.accept(await send("/platform/auth/login", grantSchema, { method: "POST", body: { email, password } }));
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    const body = { currentPassword, newPassword };
    await this.request("/platform/auth/change-password", z.null(), { method: "POST", body });
  }

  async signOutEverywhere(): Promise<void> {
    await this.request("/platform/auth/logout-all", z.null(), { method: "POST" });
    this.end("left");
  }

  protected override scope(): string {
    return this.state.status === "signed-in" ? this.state.profile.administrator.id : "";
  }

  protected override scopeChanged(): ApiError {
    return new ApiError(0, "ADMINISTRATOR_CHANGED", "Somebody else signed in in another tab. Nothing was saved.");
  }
}

export const platformSession = new PlatformSession();

export const usePlatformSession = () => useSyncExternalStore(platformSession.subscribe, platformSession.getState);

/** Without a session: the link is the proof of who opens it. */
export async function completeSetup(token: string, newPassword: string): Promise<void> {
  await send("/platform/auth/setup", z.null(), { method: "POST", body: { token, newPassword } });
}
