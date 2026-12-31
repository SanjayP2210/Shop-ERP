import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, grant, ok, permissionsOf } from "./support/api";
import { businessRoutes as routes, profile, settings } from "./support/business";
import { choose } from "./support/cash-bank";
import { openAs } from "./support/render-app";

const VIEW = ["business:view", "settings:view"];
const EDIT_PROFILE = "/business-profile/edit";
const EDIT_SETTINGS = "/business-settings/edit";

const review = () => screen.findByRole("alertdialog", { name: "Save these changes?" });

describe("business profile", () => {
  it("shows the details, a dash for what is empty, and no way to deactivate the business", async () => {
    await openAs(undefined, "/business-profile", routes);
    expect(await screen.findByText("Gujarat (24)")).toBeInTheDocument();
    expect(screen.getByText("Email address").nextElementSibling).toHaveTextContent("—");
    expect(screen.getByText("+91 98765 43210")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute("href", EDIT_PROFILE);
    expect(screen.queryByRole("button", { name: /deactivate/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/The state is not set/)).not.toBeInTheDocument();
  });

  it("warns about a missing state, and offers no change without the permission", async () => {
    await openAs(VIEW, "/business-profile", { ...routes, "GET /business": () => ok(profile({ stateCode: null })) });
    expect(await screen.findByRole("alert")).toHaveTextContent("Sales and purchase bills cannot be saved without it");
    expect(screen.queryByRole("link", { name: /Edit|Choose the state/ })).not.toBeInTheDocument();
  });

  it("lists old and new values, sends only the changed fields, and updates the header", async () => {
    let name = "First Shop";
    const { user, api, location } = await openAs(undefined, EDIT_PROFILE, {
      ...routes,
      "GET /business": () => ok(profile({ name, email: "shop@example.test" })),
      "PATCH /business": () => ok(profile({ name: (name = "New Name") }), { message: "Business updated" }),
      "GET /auth/me": () => ok(grant({ businesses: [name] })),
    });
    const input = await screen.findByLabelText(/^Name/);
    expect(screen.getByLabelText("Code")).toBeDisabled();
    await user.clear(input);
    await user.type(input, "New Name");
    await user.clear(screen.getByLabelText("Email address"));
    const phone = screen.getByLabelText("Mobile number");
    await user.clear(phone);
    await user.type(phone, "0281 (234) 567");
    await user.click(screen.getByRole("button", { name: "Review changes" }));

    const dialog = await review();
    const items = within(dialog).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("NameWas: First ShopNew: New Name");
    expect(items[1]).toHaveTextContent("Email addressWas: shop@example.testNew: —");
    expect(api.to("PATCH /business")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(location()).toBe("/business-profile"));
    expect(api.to("PATCH /business")[0]?.body).toEqual({
      name: "New Name",
      email: null,
      phone: "0281 (234) 567",
    });
    await waitFor(() => expect(screen.getByLabelText("Current business")).toHaveTextContent("New Name"));
    expect(api.to("GET /auth/me")).toHaveLength(1);
  });

  it("takes the owner, the PAN and several licence numbers in one field", async () => {
    const { user, api } = await openAs(undefined, EDIT_PROFILE, {
      ...routes,
      "PATCH /business": () => ok(profile(), { message: "Business updated" }),
    });
    await user.type(await screen.findByLabelText("Owner name"), "Asha Rao");
    await user.type(screen.getByLabelText("PAN number"), "abcde1234");
    expect(screen.getAllByLabelText(/D\.L\./)).toHaveLength(1);
    const licences = screen.getByLabelText("D.L. number");
    await user.type(licences, "20B#1");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    expect(await screen.findByText(/^Enter 10 characters/)).toBeInTheDocument();
    expect(screen.getByText(/separate the numbers with commas$/)).toBeInTheDocument();

    await user.type(screen.getByLabelText("PAN number"), "f");
    await user.clear(licences);
    await user.type(licences, "XX-YYY-20B-000000, XX-YYY-20B-000001,,XX-YYY-20B-000000");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    await user.click(within(await review()).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.to("PATCH /business")).toHaveLength(1));
    expect(api.to("PATCH /business")[0]?.body).toEqual({
      ownerName: "Asha Rao",
      pan: "ABCDE1234F",
      drugLicenceNumbers: "XX-YYY-20B-000000,XX-YYY-20B-000001",
    });
  });

  it("changes the GST scheme, and says what that does to invoices", async () => {
    const { user, api } = await openAs(undefined, EDIT_PROFILE, {
      ...routes,
      "PATCH /business": () => ok(profile({ isCompositionTaxpayer: true }), { message: "Business updated" }),
    });
    await user.click(await screen.findByLabelText("GST scheme"));
    await user.click(await screen.findByRole("option", { name: "Composition scheme" }));
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    const dialog = await review();
    expect(dialog).toHaveTextContent("Was: RegularNew: Composition scheme");
    expect(dialog).toHaveTextContent("New invoices become bills of supply");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.to("PATCH /business")[0]?.body).toEqual({ isCompositionTaxpayer: true }));
  });

  it("warns in the review about a cleared state and a GSTIN of another state", async () => {
    const { user } = await openAs(undefined, EDIT_PROFILE, routes);
    await choose(user, /^State/, "No state");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    let dialog = await review();
    expect(dialog).toHaveTextContent("Was: Gujarat (24)New: —");
    expect(dialog).toHaveTextContent("Sales and purchase bills cannot be saved without the state.");
    await user.click(within(dialog).getByRole("button", { name: "Keep editing" }));

    await choose(user, /^State/, "Maharashtra (27)");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    dialog = await review();
    expect(dialog).toHaveTextContent("The first two digits of the GSTIN are not the code of this state.");
  });

  it("checks the fields before anything is sent", async () => {
    const { user, api } = await openAs(undefined, EDIT_PROFILE, routes);
    await user.clear(await screen.findByLabelText(/^Name/));
    await user.type(screen.getByLabelText("Email address"), "shop");
    await user.type(screen.getByLabelText("Mobile number"), "x");
    await user.clear(screen.getByLabelText("GSTIN"));
    await user.type(screen.getByLabelText("GSTIN"), "24AA");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    expect(await screen.findByText("This field is required")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid email address")).toBeInTheDocument();
    expect(screen.getByText(/^Enter 6 to 19 digits/)).toBeInTheDocument();
    expect(screen.getByText(/^Enter 15 characters/)).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.to("PATCH /business")).toHaveLength(0);
  });

  it("shows a refusal next to its field and keeps what was typed", async () => {
    const message = "gstin must be 2 digits followed by 13 digits or capital letters";
    const { user, api } = await openAs(undefined, EDIT_PROFILE, {
      ...routes,
      "PATCH /business": () => fail(400, "VALIDATION_FAILED", "Validation failed", [{ field: "gstin", message }]),
    });
    const gstin = await screen.findByLabelText("GSTIN");
    await user.clear(gstin);
    await user.type(gstin, "24bbbbb0000b1z5");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    await user.click(within(await review()).getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/^This field must be 2 digits/)).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(gstin).toBeInvalid();
    expect(gstin).toHaveValue("24bbbbb0000b1z5");
    expect(api.to("PATCH /business")[0]?.body).toEqual({ gstin: "24BBBBB0000B1Z5" });
  });

  it("sends nothing when nothing was changed", async () => {
    const { user, api, location } = await openAs(undefined, EDIT_PROFILE, routes);
    await user.click(await screen.findByRole("button", { name: "Review changes" }));
    expect(await screen.findByText("Nothing was changed")).toBeInTheDocument();
    await waitFor(() => expect(location()).toBe("/business-profile"));
    expect(api.to("PATCH /business")).toHaveLength(0);
  });
});

describe("business settings", () => {
  it("shows the settings and links only to what the user may open", async () => {
    await openAs(["settings:view"], "/business-settings", routes);
    expect(await screen.findByText("Asia/Kolkata")).toBeInTheDocument();
    expect(screen.getByText("INR")).toBeInTheDocument();
    expect(screen.getByText("Prices include GST")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit" })).not.toBeInTheDocument();
    const main = within(screen.getByRole("main"));
    expect(main.getByRole("link", { name: "Payment methods" })).toBeInTheDocument();
    expect(main.queryByRole("link", { name: /accounts|categories|profile/i })).not.toBeInTheDocument();
  });

  it("explains the change, and sends only the changed setting", async () => {
    const { user, api, location } = await openAs(undefined, EDIT_SETTINGS, {
      ...routes,
      "PATCH /business/settings": () => ok(settings({ salesPricesIncludeTax: false }), { message: "Settings updated" }),
    });
    await choose(user, /^Prices of new sales/, "GST is added to the prices");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    const dialog = await review();
    expect(dialog).toHaveTextContent("Was: Prices include GSTNew: GST is added to the prices");
    expect(dialog).toHaveTextContent("This applies to new sales only.");
    expect(dialog).not.toHaveTextContent("Time zone");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(location()).toBe("/business-settings"));
    expect(api.to("PATCH /business/settings")[0]?.body).toEqual({ salesPricesIncludeTax: false });
  });

  it("says what another time zone changes, and shows a refusal", async () => {
    const message = "timezone must be a valid IANA time-zone";
    const { user, api } = await openAs(undefined, EDIT_SETTINGS, {
      ...routes,
      "PATCH /business/settings": () =>
        fail(400, "VALIDATION_FAILED", "Validation failed", [{ field: "timezone", message }]),
    });
    await choose(user, /^Time zone/, "Europe/London");
    await user.click(screen.getByRole("button", { name: "Review changes" }));
    const dialog = await review();
    expect(dialog).toHaveTextContent("decides which day is today");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("This field must be a valid IANA time-zone")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /Europe\/London/ })).toBeInTheDocument();
    expect(api.to("PATCH /business/settings")[0]?.body).toEqual({ timezone: "Europe/London" });
  });
});

describe("without the permissions", () => {
  it.each(["/business-profile", EDIT_PROFILE, "/business-settings", EDIT_SETTINGS, "/payment-methods"])(
    "staff cannot open %s, and nothing is requested",
    async (path) => {
      const { api } = await openAs(permissionsOf("STAFF"), path, routes);
      expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
      expect(api.calls.map(({ path }) => path)).toEqual(["/auth/refresh"]);
    },
  );
});
