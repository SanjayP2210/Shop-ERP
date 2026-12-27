import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PERMISSION_GROUPS } from "@/features/members/permission-catalogue";
import { DEFAULT_ROLES, PERMISSIONS } from "../../backend/src/modules/access/permission-catalogue.ts";
import { permissionsOf } from "./support/api";
import { COUNTER, MEMBERS, OWN_ROLE, STORES, member, memberRoutes as routes, memberRoutesOf } from "./support/members";
import { openAs } from "./support/render-app";

const OWN_PAGE = `/roles/${OWN_ROLE.code}`;

describe("permission catalogue", () => {
  it("has each permission of the API once, with the same description", () => {
    const permissions = PERMISSION_GROUPS.flatMap((group) => Object.entries(group.permissions));
    expect(Object.fromEntries(permissions)).toEqual(PERMISSIONS);
    expect(permissions).toHaveLength(Object.keys(PERMISSIONS).length);
  });
});

describe("list of roles", () => {
  it("shows the roles that members have with their numbers, and no others", async () => {
    const { api } = await openAs(undefined, "/roles", routes);
    const table = await screen.findByRole("table", { name: "Roles" });
    const link = await within(table).findByRole("link", { name: COUNTER.name });
    expect(link).toHaveAttribute("href", `/roles/${COUNTER.code}`);
    const row = within(link.closest("tr") as HTMLElement);
    // Two members, of whom one is deactivated.
    expect(row.getByText("1 active").closest("td")).toHaveTextContent(/^21 active$/);
    expect(row.queryByText("Your role")).not.toBeInTheDocument();

    const names = within(table).getAllByRole("link");
    expect(names.map(({ textContent }) => textContent)).toEqual([COUNTER.name, STORES.name, OWN_ROLE.name]);
    expect(within(table).getByText("Your role").closest("tr")).toHaveTextContent(OWN_ROLE.name);
    expect(screen.getByText(/a role that nobody has is missing here/)).toHaveTextContent("cannot be changed here");
    for (const { name } of Object.values(DEFAULT_ROLES))
      expect(within(table).queryByText(name)).not.toBeInTheDocument();
    expect(api.calls.map(({ path }) => path)).toEqual(["/auth/refresh", "/business/members"]);
  });

  it("shows users who may not see the members only their own role, and asks for nothing", async () => {
    const { api } = await openAs(["roles:view"], "/roles", {});
    expect(await screen.findByRole("link", { name: OWN_ROLE.name })).toHaveAttribute("href", OWN_PAGE);
    expect(screen.getByText(/^Only your own role is shown/)).toBeInTheDocument();
    expect(screen.queryByText("Members")).not.toBeInTheDocument();
    expect(api.calls.map(({ path }) => path)).toEqual(["/auth/refresh"]);
  });
});

describe("page of a role", () => {
  it("shows what the own role includes, and what it does not", async () => {
    const granted = ["roles:view", "users:view", "sales:view", "sales:create", "drones:fly"];
    await openAs(granted, OWN_PAGE, routes);
    // The navigation has areas with the same names.
    const page = within(await screen.findByRole("main"));
    const sales = await page.findByRole("region", { name: "Sales" });
    expect(sales).toHaveTextContent("2 of 13 included");
    const permission = (code: string) => within(sales).getByText(code).closest("li");
    expect(permission("sales:view")).toHaveTextContent(/^Included: View sales/);
    expect(permission("sales:confirm")).toHaveTextContent(/^Not included: Confirm sales/);
    expect(page.getByRole("region", { name: "Ownership" })).toHaveTextContent("0 of 5 included");
    // A newer server can have more permissions than this version knows.
    const other = page.getByRole("region", { name: "Other" });
    expect(within(other).getByText("drones:fly").closest("li")).toHaveTextContent(/^Included:/);
    expect(screen.getAllByText("Included:")).toHaveLength(granted.length);
    expect(screen.getByRole("link", { name: "Test User" })).toHaveAttribute("href", "/members/member-own");
  });

  it("does not guess what another role includes", async () => {
    await openAs(undefined, `/roles/${COUNTER.code}`, routes);
    const members = await screen.findByRole("table", { name: "Members with this role" });
    expect(screen.getByRole("heading", { name: COUNTER.name, level: 1 })).toBeInTheDocument();
    expect(screen.getByText(COUNTER.code)).toBeInTheDocument();
    expect(
      within(members)
        .getAllByRole("link")
        .map(({ textContent }) => textContent),
    ).toEqual(["Asha Example", "Bimal Example"]);
    expect(screen.getByText(/can only show the permissions of your own role/)).toBeInTheDocument();
    expect(screen.queryByText(/included/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Your role")).not.toBeInTheDocument();
  });

  it("leads to the list for more members than it shows", async () => {
    const many = Array.from({ length: 12 }, (_, index) => member(`number-${101 + index}`));
    await openAs(undefined, `/roles/${COUNTER.code}`, memberRoutesOf([...many, ...MEMBERS.slice(2)]));
    const members = await screen.findByRole("table", { name: "Members with this role" });
    expect(within(members).getAllByRole("link")).toHaveLength(10);
    expect(screen.getByRole("link", { name: "Show all 12 members with this role" })).toHaveAttribute(
      "href",
      `/members?role=${COUNTER.code}`,
    );
  });

  it("shows the own role without its members to users who may not see them", async () => {
    const { api } = await openAs(["roles:view"], OWN_PAGE, {});
    expect(await screen.findByRole("region", { name: "Members and roles" })).toHaveTextContent("1 of 6 included");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(api.calls.map(({ path }) => path)).toEqual(["/auth/refresh"]);
  });

  it.each([
    [undefined, "/roles/GONE_1", "Nobody in this business has a role with this code."],
    [["roles:view"], `/roles/${COUNTER.code}`, /^Only your own role can be shown/],
  ])("says that a role is not found, for %s", async (permissions, path, reason) => {
    await openAs(permissions, path, permissions ? {} : routes);
    expect(await screen.findByText("Not found")).toBeInTheDocument();
    expect(screen.getByText(reason)).toBeInTheDocument();
  });

  it.each(["/roles", OWN_PAGE])("refuses staff %s", async (path) => {
    const { api } = await openAs(permissionsOf("STAFF"), path, {});
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(api.calls.map((call) => call.path)).toEqual(["/auth/refresh"]);
  });
});
