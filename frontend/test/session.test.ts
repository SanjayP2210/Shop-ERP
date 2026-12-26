import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { api, session } from "@/lib/session";
import { fail, grant, mockApi, ok } from "./support/api";

const expired = () => fail(401, "UNAUTHORIZED", "Sign in to continue");
/** Accepts only this access token. */
const needs = (token: string) => (call: { headers: Headers }) =>
  call.headers.get("Authorization") === `Bearer ${token}` ? ok("data") : expired();
const get = () => api.get("/thing", z.string());

async function signIn(options?: Parameters<typeof grant>[0]) {
  mockApi({ "POST /auth/refresh": () => ok(grant(options)) });
  await session.restore();
}

describe("session", () => {
  beforeEach(() => signIn());

  it("sends the access token and the CSRF header", async () => {
    const { calls } = mockApi({ "GET /thing": needs("token-1") });
    expect((await get()).data).toBe("data");
    expect(calls[0]?.headers.get("X-CSRF-Protection")).toBe("1");
  });

  it("refreshes an expired token once for simultaneous requests, and repeats them", async () => {
    const { to } = mockApi({
      "GET /thing": needs("token-2"),
      "POST /auth/refresh": () => ok(grant({ token: "token-2" })),
    });
    const answers = await Promise.all([get(), get(), get()]);
    expect(answers.map(({ data }) => data)).toEqual(["data", "data", "data"]);
    expect(to("POST /auth/refresh")).toHaveLength(1);
  });

  it("does not refresh forever if the new token is refused as well", async () => {
    const { to } = mockApi({ "GET /thing": expired, "POST /auth/refresh": () => ok(grant({ token: "token-2" })) });
    await expect(get()).rejects.toMatchObject({ status: 401 });
    expect(to("GET /thing")).toHaveLength(2);
    expect(to("POST /auth/refresh")).toHaveLength(1);
  });

  it("waits and tries again when another tab has just refreshed", async () => {
    let attempts = 0;
    mockApi({
      "GET /thing": needs("token-2"),
      "POST /auth/refresh": () =>
        ++attempts === 1 ? fail(409, "REFRESH_CONFLICT", "Try again") : ok(grant({ token: "token-2" })),
    });
    expect((await get()).data).toBe("data");
    expect(attempts).toBe(2);
  });

  it("signs out when the session has ended", async () => {
    mockApi({ "GET /thing": expired, "POST /auth/refresh": () => fail(401, "SESSION_ENDED", "Sign in again") });
    await expect(get()).rejects.toMatchObject({ code: "SESSION_ENDED" });
    expect(session.getState()).toEqual({ status: "signed-out", reason: "expired" });
  });

  it("stays signed in when the server cannot be reached", async () => {
    mockApi({ "GET /thing": expired, "POST /auth/refresh": () => Promise.reject(new TypeError("offline")) });
    await expect(get()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(session.getState().status).toBe("signed-in");
  });

  it("does not repeat a request for a business that another tab has selected", async () => {
    await signIn({ businesses: ["A", "B"] });
    const { to } = mockApi({
      "POST /thing": expired,
      "POST /auth/refresh": () => ok(grant({ businesses: ["A", "B"], active: 1, token: "token-2" })),
    });
    const onScopeChange = vi.fn();
    const stop = session.onScopeChange(onScopeChange);
    await expect(api.post("/thing", z.string(), {})).rejects.toMatchObject({ code: "BUSINESS_CHANGED" });
    stop();
    expect(to("POST /thing")).toHaveLength(1);
    expect(onScopeChange).toHaveBeenCalledOnce();
  });

  it("loads the permissions again when the API refuses something", async () => {
    mockApi({
      "GET /thing": () => fail(403, "FORBIDDEN", "You do not have permission to do this"),
      "GET /auth/me": () => ok(grant({ permissions: ["products:view"] })),
    });
    await expect(get()).rejects.toMatchObject({ status: 403 });
    await vi.waitFor(() =>
      expect(session.getState()).toMatchObject({ profile: { memberships: [{ permissions: ["products:view"] }] } }),
    );
  });

  it("keeps no token in the storage of the browser", () => {
    expect({ ...localStorage, ...sessionStorage }).toEqual({});
    expect(JSON.stringify(session.getState())).not.toContain("token-1");
  });

  it("reports an answer that does not have the expected form", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockApi({ "GET /thing": () => ok(5) });
    await expect(get()).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
  });

  it("reports nothing when a request is cancelled while its answer arrives", async () => {
    const logged = vi.spyOn(console, "error");
    const page = new AbortController();
    const left = new DOMException("The page was left", "AbortError");
    mockApi({
      "GET /thing": () => {
        setTimeout(() => page.abort(left));
        const start = (body: ReadableStreamController<unknown>) =>
          page.signal.addEventListener("abort", () => body.error(left));
        return new Response(new ReadableStream({ start }));
      },
    });
    await expect(api.get("/thing", z.string(), { signal: page.signal })).rejects.toBe(left);
    expect(logged).not.toHaveBeenCalled();
  });

  it("says how long to wait after too many requests", async () => {
    const limited = () => {
      const response = fail(429, "TOO_MANY_REQUESTS", "Too many attempts");
      response.headers.set("Retry-After", "600");
      return response;
    };
    mockApi({ "GET /thing": limited });
    await expect(get()).rejects.toThrow("Too many attempts. Try again in 10 minutes.");
  });
});
