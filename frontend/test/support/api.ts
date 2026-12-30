import { vi } from "vitest";
import { DEFAULT_ROLES, type RoleCode } from "../../../backend/src/modules/access/permission-catalogue.ts";

export interface Call {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
  headers: Headers;
}

type Reply = Response | Promise<Response>;
type Handler = (call: Call) => Reply;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Answers as the API wraps them. */
export const ok = (data: unknown, { message = "Done", meta = null }: { message?: string; meta?: unknown } = {}) =>
  json(200, { success: true, message, data, meta });
export const page = (rows: unknown[], total = rows.length) => ok(rows, { meta: { page: 1, pageSize: 25, total } });
export const fail = (
  status: number,
  code: string,
  message: string,
  errors: { field: string; message: string }[] = [],
) =>
  json(status, {
    success: false,
    statusCode: status,
    code,
    message,
    errors,
    requestId: "request-1",
    timestamp: "2026-12-26T10:00:00.000Z",
    path: "/",
  });

/**
 * Replaces the network. Routes are named like `GET /products/:id`. A request without a route fails the test,
 * because it answers with an error that no test expects.
 */
export function mockApi(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  const handlers = Object.entries(routes).map(([route, handler]) => {
    const [method, path = ""] = route.split(" ");
    return { method, pattern: new RegExp(`^${path.replace(/:[a-z]+/gi, "[^/]+")}$`), handler };
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = new URL(input, "http://localhost");
      const call: Call = {
        method: init.method ?? "GET",
        path: url.pathname.replace("/api/v1", ""),
        query: Object.fromEntries(url.searchParams),
        body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
        headers: new Headers(init.headers),
      };
      calls.push(call);
      const match = handlers.find(({ method, pattern }) => method === call.method && pattern.test(call.path));
      return match ? match.handler(call) : fail(500, "NO_ROUTE", `The test has no ${call.method} ${call.path}`);
    }),
  );
  return {
    calls,
    /** The requests for a page of a list, without those that only count it for a summary. */
    toList: (route: string) =>
      calls.filter(({ method, path, query }) => `${method} ${path}` === route && query.pageSize !== "1"),
    /** The requests to one route so far. */
    to: (route: string) => calls.filter(({ method, path }) => `${method} ${path}` === route),
  };
}

export const permissionsOf = (role: RoleCode): readonly string[] => DEFAULT_ROLES[role].permissions;

const membership = (id: string, name: string, permissions: readonly string[]) => ({
  businessId: id,
  businessName: name,
  status: "ACTIVE",
  role: { code: "STAFF", name: "Test role" },
  permissions,
});

export function grant({
  permissions = permissionsOf("BUSINESS_OWNER"),
  businesses = ["First Shop"],
  active = 0,
  token = "token-1",
}: { permissions?: readonly string[]; businesses?: string[]; active?: number | null; token?: string } = {}) {
  return {
    accessToken: token,
    tokenType: "Bearer",
    expiresIn: 900,
    user: { id: "user-1", name: "Test User", email: "user@example.test", phone: null, status: "ACTIVE" },
    memberships: businesses.map((name, index) => membership(`business-${index}`, name, permissions)),
    activeBusinessId: active === null ? null : `business-${active}`,
  };
}
