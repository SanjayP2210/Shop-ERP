import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, ok, permissionsOf } from "./support/api";
import { businessRoutes, profile } from "./support/business";
import { COUNTER, STORES, member, memberRoutesOf } from "./support/members";
import { openAs } from "./support/render-app";

const PATH = "/administration";
/** More than one page of the API: 100 active at the counter, 30 inactive in the stores. */
const MANY = [
  ...Array.from({ length: 100 }, (_, index) => member(`counter-${index}`)),
  ...Array.from({ length: 30 }, (_, index) => member(`stores-${index}`, { role: STORES, status: "INACTIVE" })),
];
const routes = { ...businessRoutes, ...memberRoutesOf(MANY) };

/** Without the menu, whose headings can have the same names. */
const content = () => within(screen.getByRole("main"));
const part = (name: string) => {
  const card = content().getByRole("heading", { level: 2, name }).closest<HTMLElement>("[data-slot=card]");
  if (!card) throw new Error(`No card ${name}`);
  return within(card);
};
const headings = () =>
  content()
    .getAllByRole("heading", { level: 2 })
    .map(({ textContent }) => textContent);
const paths = (api: { calls: { path: string }[] }) => api.calls.map(({ path }) => path).slice(1);

describe("admin overview", () => {
  it("counts every member, not only those of the first page", async () => {
    const { api } = await openAs(["users:view", "roles:view"], PATH, routes);
    const active = within(await screen.findByRole("region", { name: "Active members" }));
    expect(await active.findByText("100")).toBeInTheDocument();
    expect(active.getByRole("link")).toHaveAttribute("href", "/members?status=ACTIVE");
    const inactive = within(screen.getByRole("region", { name: "Inactive members" }));
    expect(inactive.getByText("30")).toBeInTheDocument();
    expect(inactive.getByRole("link")).toHaveAttribute("href", "/members?status=INACTIVE");
    expect(within(screen.getByRole("region", { name: "Roles in use" })).getByText("2")).toBeInTheDocument();

    const [counter, stores] = part("Members by role").getAllByRole("listitem");
    expect(counter).toHaveTextContent("Shop counter100 members, 100 active");
    expect(stores).toHaveTextContent("Stores30 members, 0 active");
    expect(part("Members by role").getByRole("link", { name: COUNTER.name })).toHaveAttribute(
      "href",
      `/roles/${COUNTER.code}`,
    );
    // The figures and the roles share one reading of the list.
    expect(paths(api)).toEqual(["/business/members", "/business/members"]);
  });

  it("shows an owner every part, without any amount of money", async () => {
    await openAs(undefined, PATH, routes);
    expect(await screen.findByText("24AAAAA0000A1Z5")).toBeInTheDocument();
    expect(await screen.findByText("Prices include GST")).toBeInTheDocument();
    expect(headings()).toEqual([
      "Active members",
      "Inactive members",
      "Roles in use",
      "Business",
      "Settings",
      "Payment methods",
      "Members by role",
      "Reports",
      "Audit log",
    ]);
    const methods = part("Payment methods");
    expect(await methods.findByText("2")).toBeInTheDocument();
    expect(methods.getByText("Active").parentElement).toHaveTextContent("Active2");
    expect(methods.getByText("Inactive").parentElement).toHaveTextContent("Inactive1");
    expect(part("Reports").getAllByRole("link")).toHaveLength(7);
    expect(screen.getByRole("main")).not.toHaveTextContent("₹");
  });

  it("requests and shows only what the user may see", async () => {
    const { api } = await openAs(["business:view"], PATH, routes);
    expect(await screen.findByText("24AAAAA0000A1Z5")).toBeInTheDocument();
    expect(headings()).toEqual(["Business"]);
    expect(paths(api)).toEqual(["/business"]);
  });

  it("offers only the reports that the user may open", async () => {
    await openAs(["business:view", "reports:view-operational", "sales:view"], PATH, routes);
    await screen.findByText("24AAAAA0000A1Z5");
    const links = part("Reports").getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/sales-report", "/reports"]);
  });

  it("says that the audit log cannot be shown, and offers nothing to open", async () => {
    const { api } = await openAs(["audit-logs:view"], PATH, {});
    expect(await screen.findByText(/They cannot be shown here yet/)).toBeInTheDocument();
    const audit = part("Audit log");
    expect(audit.queryByRole("link")).not.toBeInTheDocument();
    expect(audit.queryByRole("button")).not.toBeInTheDocument();
    expect(paths(api)).toEqual([]);
  });

  it("keeps the other parts when one cannot be loaded, and can try it again", async () => {
    let isDown = true;
    const { user } = await openAs(["business:view", "settings:view"], PATH, {
      ...routes,
      "GET /business": () => (isDown ? fail(503, "UNAVAILABLE", "The database is busy") : ok(profile())),
    });
    expect(await screen.findByText("The database is busy", {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(await screen.findByText("Prices include GST")).toBeInTheDocument();
    isDown = false;
    await user.click(part("Business").getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("24AAAAA0000A1Z5")).toBeInTheDocument();
  });

  it("warns when the state is missing", async () => {
    await openAs(["business:view"], PATH, { "GET /business": () => ok(profile({ stateCode: null })) });
    expect(await screen.findByText(/The state is not set/)).toBeInTheDocument();
  });

  it("refuses staff, and requests nothing", async () => {
    const { api } = await openAs(permissionsOf("STAFF"), PATH, routes);
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(paths(api)).toEqual([]);
  });
});
