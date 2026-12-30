import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok, permissionsOf } from "./support/api";
import { choose } from "./support/cash-bank";
import {
  COUNTER,
  MEMBERS,
  STORES,
  asha,
  bimal,
  member,
  memberRoutes as routes,
  memberRoutesOf,
} from "./support/members";
import { openAs } from "./support/render-app";

const LIST = "GET /business/members";
const ADD = "POST /business/members";
const CHANGE = "PATCH /business/members/:id";
const NOT_ALLOWED = [403, "FORBIDDEN", "You do not have permission to do this"] as const;

type User = Awaited<ReturnType<typeof openAs>>["user"];

const rowOf = (name: string) => screen.findByRole("row", { name: new RegExp(name) });
const openMenu = async (user: User, name: string) =>
  user.click(await screen.findByRole("button", { name: `Actions for ${name}` }));

describe("list of members", () => {
  it("shows everybody, and says who cannot sign in", async () => {
    await openAs(undefined, "/members", routes);
    const row = await rowOf("Asha Example");
    for (const text of ["asha@example.test", "+919800000002", COUNTER.name, "Active"])
      expect(row).toHaveTextContent(text);
    expect(within(row).getByRole("link", { name: "Asha Example" })).toHaveAttribute("href", "/members/member-asha");
    expect(await rowOf("Bimal Example")).toHaveTextContent("Inactive");
    // Their membership is active, but not their account.
    expect(await rowOf("Chetan Example")).toHaveTextContent("Their account is inactive, so they cannot sign in.");
    expect(screen.getAllByText(/cannot sign in/)).toHaveLength(1);
  });

  it("marks the own row, and offers nothing there", async () => {
    await openAs(undefined, "/members", routes);
    const row = await rowOf("Test User");
    expect(within(row).getByText("You")).toBeInTheDocument();
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getAllByText("You")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /^Actions for/ })).toHaveLength(MEMBERS.length - 1);
  });

  it("searches and filters by itself, because the API cannot", async () => {
    const { user, api, location } = await openAs(undefined, "/members", routes);
    await rowOf("Asha Example");
    const table = within(screen.getByRole("table"));
    const expectOnly = (...names: string[]) =>
      waitFor(() =>
        expect(table.getAllByRole("link").map(({ textContent }) => textContent)).toEqual(
          names.map((name) => `${name} Example`),
        ),
      );
    const search = screen.getByRole("searchbox");
    for (const [text, ...names] of [
      ["800000", "Asha", "Bimal"],
      ["CHETAN@", "Chetan"],
      ["bimal e", "Bimal"],
    ]) {
      await user.clear(search);
      await user.type(search, String(text));
      await expectOnly(...names);
    }
    await user.clear(search);
    await waitFor(() => expect(location()).toBe("/members"));
    await choose(user, "Role", COUNTER.name);
    await expectOnly("Asha", "Bimal");
    await choose(user, "Status", "Inactive");
    await expectOnly("Bimal");
    expect(location()).toBe(`/members?role=${COUNTER.code}&status=INACTIVE`);
    await choose(user, "Role", STORES.name);
    expect(await screen.findByText("Nothing matches")).toBeInTheDocument();
    expect(api.to(LIST).map(({ query }) => query)).toEqual([{ page: "1", pageSize: "100" }]);
  });

  it("reads all pages of more than 100 members", async () => {
    const many = Array.from({ length: 130 }, (_, index) => member(`number-${1001 + index}`));
    const { user, api } = await openAs(undefined, "/members", memberRoutesOf(many));
    expect(await screen.findByText("1 to 25 of 130")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByRole("link", { name: "Member number-1026" })).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox"), "number-1130");
    expect(await screen.findByText("1 to 1 of 1")).toBeInTheDocument();
    expect(api.to(LIST).map(({ query }) => query)).toEqual([
      { page: "1", pageSize: "100" },
      { page: "2", pageSize: "100" },
    ]);
  });

  it("shows what a link filters by, even if nobody has that role any more", async () => {
    await openAs(undefined, "/members?role=GONE_1&status=nonsense", routes);
    expect(await screen.findByText("Nothing matches")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Role" })).toHaveTextContent("GONE_1");
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveTextContent("All statuses");
  });
});

describe("permissions", () => {
  it("offers a user who may only look nothing to change", async () => {
    await openAs(["users:view"], "/members", routes);
    await rowOf("Asha Example");
    expect(screen.queryByRole("button", { name: /^Actions for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add member" })).not.toBeInTheDocument();
  });

  it("lets users who may change members activate but not deactivate them", async () => {
    const { user } = await openAs(["users:view", "users:update"], "/members", routes);
    await openMenu(user, "Asha Example");
    expect(await screen.findByRole("menuitem", { name: "Change role" })).toBeInTheDocument();
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
    await user.keyboard("{Escape}");
    await openMenu(user, "Bimal Example");
    expect(await screen.findByRole("menuitem", { name: "Activate" })).toBeInTheDocument();
  });

  it("lets users who may deactivate members do only that", async () => {
    const { user } = await openAs(["users:view", "users:deactivate"], "/members", routes);
    await openMenu(user, "Asha Example");
    expect(await screen.findByRole("menuitem", { name: "Deactivate" })).toBeInTheDocument();
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Actions for Bimal Example", hidden: true })).not.toBeInTheDocument();
  });

  it.each(["/members", "/members/new", "/members/member-asha"])("refuses staff %s", async (path) => {
    const { api } = await openAs(permissionsOf("STAFF"), path, {});
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(api.calls.map((call) => call.path)).toEqual(["/auth/refresh"]);
  });

  it("needs a permission of its own for adding", async () => {
    await openAs(["users:view", "users:update"], "/members/new", {});
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
  });
});

describe("adding a member", () => {
  const open = async (handlers: Parameters<typeof openAs>[2] = {}) => {
    const app = await openAs(undefined, "/members/new", { ...routes, ...handlers });
    await screen.findByRole("combobox", { name: "Role" });
    return { ...app, person: screen.getByLabelText(/^Email or mobile number/) };
  };
  const review = async (user: User) => {
    await user.click(screen.getByRole("button", { name: "Review" }));
    return screen.findByRole("alertdialog", { name: "Add this member?" });
  };
  const confirm = async (user: User) =>
    user.click(within(await review(user)).getByRole("button", { name: "Add member" }));

  it("checks what it can before it uses one of the few attempts", async () => {
    const { user, api, person } = await open();
    await user.click(screen.getByRole("button", { name: "Review" }));
    expect(await screen.findAllByText("This field is required")).toHaveLength(2);
    await choose(user, "Role", STORES.name);
    for (const wrong of ["asha", "98000", "asha @example.test"]) {
      await user.clear(person);
      await user.type(person, wrong);
      await user.click(screen.getByRole("button", { name: "Review" }));
      expect(await screen.findByText(/^Enter an email address, or a mobile number/)).toBeInTheDocument();
    }
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.to(ADD)).toHaveLength(0);
  });

  it("is reviewed first, sends only the person and the role, and opens the new member", async () => {
    const members = [...MEMBERS];
    const added = member("new", { role: STORES, user: { name: "New Person" } });
    const { user, api, location, person } = await open({
      ...memberRoutesOf(members),
      [ADD]: () => {
        members.push(added);
        return ok(added, { message: "Member added" });
      },
    });
    await choose(user, "Role", STORES.name);
    await user.type(person, " +91 98000-00009 ");
    const dialog = await review(user);
    expect(dialog).toHaveTextContent("+91 98000-00009 gets the role “Stores” in First Shop");
    expect(dialog).toHaveTextContent("They can open this business with that role at once, with their own password.");
    // The person has an account already, and hears nothing about it.
    expect(document.body).not.toHaveTextContent(/invit/i);
    await user.click(within(dialog).getByRole("button", { name: "Go back" }));
    expect(person).toHaveValue(" +91 98000-00009 ");
    expect(api.to(ADD)).toHaveLength(0);

    await confirm(user);
    expect(await screen.findByText("Member added")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "New Person" })).toBeInTheDocument();
    expect(location()).toBe("/members/member-new");
    expect(api.to(ADD).map(({ body }) => body)).toEqual([{ emailOrPhone: "+91 98000-00009", role: STORES.code }]);
    await user.click(within(screen.getByRole("main")).getByRole("link", { name: "Users and members" }));
    expect(await rowOf("New Person")).toHaveTextContent(STORES.name);
  });

  it.each([
    [404, "USER_NOT_FOUND", "No active user has this email or number", "or one of another business, cannot be added."],
    [409, "MEMBER_EXISTS", "This user is already a member of the business", "Look for them in the list of members."],
  ])("shows the refusal %i %s at the person", async (status, code, message, advice) => {
    const { user, person } = await open({ [ADD]: () => fail(status, code, message) });
    await choose(user, "Role", STORES.name);
    await user.type(person, "asha@example.test");
    await confirm(user);
    await waitFor(() => expect(person).toHaveAccessibleDescription(expect.stringContaining(`${message}. `) as string));
    expect(person).toHaveAccessibleDescription(expect.stringContaining(advice) as string);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(person).toHaveValue("asha@example.test");
    expect(screen.getByRole("combobox", { name: "Role" })).toHaveTextContent(STORES.name);
  });

  it("takes the code of a role that nobody has yet, and shows at the role that the API does not know it", async () => {
    const { user, api, person } = await open({
      [ADD]: () =>
        fail(400, "ROLE_NOT_AVAILABLE", "The business has no such active role", [
          { field: "role", message: "role must be the code of an active role of the business" },
        ]),
    });
    const refusal = "This field must be the code of an active role of the business";
    await user.type(person, "asha@example.test");
    await choose(user, "Role", STORES.name);
    await confirm(user);
    const role = await screen.findByRole("combobox", { name: "Role" });
    await waitFor(() => expect(role).toHaveAccessibleDescription(refusal));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await choose(user, "Role", "Another role…");
    const code = screen.getByLabelText(/^Code of the role/);
    await user.type(code, " Night_Desk ");
    expect(code).toHaveAccessibleDescription(/only the roles that somebody already has/);
    expect(await review(user)).toHaveTextContent("gets the role “Night_Desk”");
    await user.click(screen.getByRole("button", { name: "Add member" }));
    await waitFor(() => expect(code).toHaveAccessibleDescription(refusal));
    expect(role).toBeValid();
    expect(api.to(ADD).map(({ body }) => body)).toEqual([
      { emailOrPhone: "asha@example.test", role: STORES.code },
      { emailOrPhone: "asha@example.test", role: "Night_Desk" },
    ]);
  });

  it.each([
    [429, "TOO_MANY_REQUESTS", "Too many attempts. Try again later", /Try again in 10 minutes/],
    [...NOT_ALLOWED, /^You do not have permission to do this$/],
  ])("shows the refusal %i %s with the form", async (status, code, message, shown) => {
    const { user, person } = await open({
      [ADD]: () => {
        const response = fail(status, code, message);
        if (status === 429) response.headers.set("Retry-After", "600");
        return response;
      },
    });
    await choose(user, "Role", STORES.name);
    await user.type(person, "asha@example.test");
    await confirm(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(shown);
    expect(person).toBeValid();
    expect(person).toHaveValue("asha@example.test");
  });
});

describe("changing the role", () => {
  const request = CHANGE.replace(":id", asha.id);

  it("says what changes, sends only the role, and loads the list again", async () => {
    const members = [...MEMBERS];
    const { user, api } = await openAs(undefined, "/members", {
      ...memberRoutesOf(members),
      [CHANGE]: () => ok((members[0] = { ...asha, role: STORES }), { message: "Role changed" }),
    });
    await openMenu(user, "Asha Example");
    await user.click(await screen.findByRole("menuitem", { name: "Change role" }));
    const dialog = await screen.findByRole("dialog", { name: "Change the role of Asha Example" });
    expect(dialog).toHaveTextContent("Their role now is “Shop counter”.");
    expect(dialog).not.toHaveTextContent("Only an owner");

    const save = within(dialog).getByRole("button", { name: "Change role" });
    await choose(user, "Role", COUNTER.name);
    await user.click(save);
    expect(await within(dialog).findByText("They already have this role")).toBeInTheDocument();
    expect(api.to(request)).toHaveLength(0);

    await choose(user, "Role", STORES.name);
    expect(dialog).toHaveTextContent("Asha Example goes from “Shop counter” to “Stores”.");
    await user.click(save);
    expect(await screen.findByText("Role changed")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(async () => expect(await rowOf("Asha Example")).toHaveTextContent(STORES.name));
    expect(api.to(request).map(({ body }) => body)).toEqual([{ role: STORES.code }]);
  });

  it("keeps a refusal in the dialog, and shows on the page of the member what was saved", async () => {
    const members = [...MEMBERS];
    const answers = [
      () => fail(...NOT_ALLOWED),
      () => ok((members[0] = { ...asha, role: STORES }), { message: "Role changed" }),
    ];
    const { user } = await openAs(["users:view", "users:update"], `/members/${asha.id}`, {
      ...memberRoutesOf(members),
      [CHANGE]: () => (answers.shift() as () => Response)(),
    });
    await user.click(await screen.findByRole("button", { name: "Change role" }));
    const dialog = await screen.findByRole("dialog");
    await choose(user, "Role", STORES.name);
    expect(dialog).toHaveTextContent("Only an owner can change an owner, or make somebody else an owner.");
    const save = within(dialog).getByRole("button", { name: "Change role" });
    await user.click(save);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(NOT_ALLOWED[2]);
    expect(within(dialog).getByRole("combobox", { name: "Role" })).toHaveTextContent(STORES.name);

    await user.click(save);
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("Role").nextElementSibling).toHaveTextContent(STORES.name));
  });
});

describe("activating and deactivating", () => {
  it("asks both times, and then shows what the API saved", async () => {
    const members = [...MEMBERS];
    const save = (status: string) => () => ok((members[0] = { ...asha, status }), { message: "Saved" });
    const { user, api } = await openAs(undefined, `/members/${asha.id}`, {
      ...memberRoutesOf(members),
      "POST /business/members/:id/deactivate": save("INACTIVE"),
      "POST /business/members/:id/activate": save("ACTIVE"),
    });
    await user.click(await screen.findByRole("button", { name: "Deactivate" }));
    const first = await screen.findByRole("alertdialog", { name: "Deactivate Asha Example?" });
    expect(first).toHaveTextContent("They can no longer open this business.");
    expect(first).toHaveTextContent("what they recorded stays");
    expect(first).not.toHaveTextContent("Only an owner");
    expect(api.to(`POST /business/members/${asha.id}/deactivate`)).toHaveLength(0);
    await user.click(within(first).getByRole("button", { name: "Deactivate member" }));

    await user.click(await screen.findByRole("button", { name: "Activate" }));
    const second = await screen.findByRole("alertdialog", { name: "Activate Asha Example?" });
    expect(second).toHaveTextContent("They can open this business again, with their role “Shop counter”.");
    expect(api.to(`POST /business/members/${asha.id}/activate`)).toHaveLength(0);
    await user.click(within(second).getByRole("button", { name: "Activate member" }));
    expect(await screen.findByRole("button", { name: "Deactivate" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /delete|remove/i })).not.toBeInTheDocument();
  });

  it("keeps a refusal in the dialog", async () => {
    const message = "The business must keep at least one active owner";
    const { user } = await openAs(["users:view", "users:deactivate"], "/members", {
      ...routes,
      "POST /business/members/:id/deactivate": () => fail(409, "LAST_OWNER", message),
    });
    await openMenu(user, "Asha Example");
    await user.click(await screen.findByRole("menuitem", { name: "Deactivate" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Only an owner can change an owner");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate member" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message);
    expect(within(dialog).getByRole("button", { name: "Deactivate member" })).toBeEnabled();
  });
});

describe("page of a member", () => {
  it("tells the account from the membership, and leads to the role", async () => {
    await openAs(undefined, "/members/member-chetan", routes);
    const role = await screen.findByRole("link", { name: STORES.name });
    expect(role).toHaveAttribute("href", `/roles/${STORES.code}`);
    expect(screen.getByText("Account").nextElementSibling).toHaveTextContent("Inactive, so they cannot sign in");
    expect(screen.getByText("Status").nextElementSibling).toHaveTextContent(/^Active$/);
    expect(screen.getByText("Mobile number").nextElementSibling).toHaveTextContent("—");
  });

  it("does not link the role for users who may not open it", async () => {
    await openAs(["users:view"], `/members/${bimal.id}`, routes);
    expect(await screen.findByRole("heading", { name: "Bimal Example" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: COUNTER.name })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Change role|ctivate/ })).not.toBeInTheDocument();
  });

  it("offers nothing on the own membership, and says why", async () => {
    await openAs(undefined, "/members/member-own", routes);
    expect(await screen.findByText(/^Nobody can change their own membership/)).toBeInTheDocument();
    expect(screen.getByText("You")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Change role|Deactivate/ })).not.toBeInTheDocument();
  });

  it("says that a member does not exist", async () => {
    await openAs(undefined, "/members/member-gone", routes);
    expect(await screen.findByText("Not found")).toBeInTheDocument();
  });
});
