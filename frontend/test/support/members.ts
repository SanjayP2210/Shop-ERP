import { type Call, fail, ok } from "./api";

// Roles as a business may have them. The application must not know any of these names or codes itself.
export const COUNTER = { code: "COUNTER_7", name: "Shop counter" };
export const STORES = { code: "STORES_3", name: "Stores" };
/** The role of the session, as in `grant`. */
export const OWN_ROLE = { code: "STAFF", name: "Test role" };

/** As the API sends it. The ID is that of the membership, `user.id` that of the person. */
export const member = (
  key: string,
  { user, ...values }: { status?: string; role?: { code: string; name: string }; user?: object } = {},
) => ({
  id: `member-${key}`,
  status: "ACTIVE",
  role: COUNTER,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-02T10:00:00.000Z",
  ...values,
  user: {
    id: `user-${key}`,
    name: `Member ${key}`,
    email: `${key}@example.test` as string | null,
    phone: null as string | null,
    status: "ACTIVE",
    ...user,
  },
});
type Member = ReturnType<typeof member>;

export const asha = member("asha", { user: { name: "Asha Example", phone: "+919800000002" } });
/** Deactivated in this business. */
export const bimal = member("bimal", {
  status: "INACTIVE",
  user: { name: "Bimal Example", email: null, phone: "9800000003" },
});
/** Active in this business, but with a disabled account. */
export const chetan = member("chetan", { role: STORES, user: { name: "Chetan Example", status: "INACTIVE" } });
/** The signed-in user. */
export const own = member("own", {
  role: OWN_ROLE,
  user: { id: "user-1", name: "Test User", email: "user@example.test" },
});
/** By name, like the API. */
export const MEMBERS: readonly Member[] = [asha, bimal, chetan, own];

/**
 * What the pages of members and roles read. Like the API, it sends pages and refuses every other wish.
 *
 * @param members Read anew for each request, so a test can change the array to what the API has saved.
 */
export const memberRoutesOf = (members: readonly Member[]) => ({
  "GET /business/members": ({ query: { page = "1", pageSize = "50", ...others } }: Call) => {
    const [unknown] = Object.keys(others);
    if (unknown) return fail(400, "VALIDATION_FAILED", `property ${unknown} should not exist`);
    const [number, size] = [Number(page), Number(pageSize)];
    return ok(members.slice((number - 1) * size, number * size), {
      meta: { page: number, pageSize: size, total: members.length },
    });
  },
  "GET /business/members/:id": ({ path }: Call) => {
    const found = members.find(({ id }) => path.endsWith(`/${id}`));
    return found ? ok(found) : fail(404, "MEMBER_NOT_FOUND", "Member not found");
  },
});
export const memberRoutes = memberRoutesOf(MEMBERS);
