import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, grant, mockApi, ok, page } from "./support/api";
import { openAs, renderApp } from "./support/render-app";

const noSession = () => fail(401, "SESSION_ENDED", "Sign in again");

describe("sign-in", () => {
  it("sends signed-out users to sign-in and back to the page they wanted", async () => {
    const { to } = mockApi({
      "POST /auth/refresh": noSession,
      "POST /auth/login": () => ok(grant()),
      "GET /brands": () => page([]),
    });
    const { user, location } = await renderApp("/brands?status=ACTIVE");
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(location()).toBe("/login");
    expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Email or mobile number"), " user@example.test ");
    await user.type(screen.getByLabelText("Password"), " secret with spaces ");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { name: "Brands" })).toBeInTheDocument();
    expect(location()).toBe("/brands?status=ACTIVE");
    expect(to("POST /auth/login")[0]?.body).toEqual({
      identifier: "user@example.test",
      password: " secret with spaces ",
    });
  });

  it("asks for both fields before it sends anything", async () => {
    const { to } = mockApi({ "POST /auth/refresh": noSession });
    const { user } = await renderApp("/login");
    await user.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter your password")).toBeInTheDocument();
    expect(screen.getByLabelText("Email or mobile number")).toBeInvalid();
    expect(to("POST /auth/login")).toHaveLength(0);
  });

  it("shows why sign-in failed and clears only the password", async () => {
    mockApi({
      "POST /auth/refresh": noSession,
      "POST /auth/login": () => fail(401, "INVALID_CREDENTIALS", "The password is incorrect"),
    });
    const { user } = await renderApp("/login");
    await user.type(await screen.findByLabelText("Email or mobile number"), "user@example.test");
    await user.type(screen.getByLabelText("Password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The password is incorrect");
    expect(screen.getByLabelText("Password")).toHaveValue("");
    expect(screen.getByLabelText("Email or mobile number")).toHaveValue("user@example.test");
  });

  it("offers another attempt when the server is unreachable, instead of signing out", async () => {
    let isOnline = false;
    mockApi({
      "POST /auth/refresh": () => (isOnline ? ok(grant()) : Promise.reject(new TypeError("offline"))),
      "GET /brands": () => page([]),
    });
    const { user, location } = await renderApp("/brands");
    expect(await screen.findByRole("alert")).toHaveTextContent("The server cannot be reached");
    expect(location()).toBe("/brands");
    isOnline = true;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Brands" })).toBeInTheDocument();
  });
});

describe("business selection", () => {
  it("lets a user of several businesses choose one first", async () => {
    const businesses = ["First Shop", "Second Shop"];
    const { to } = mockApi({
      "POST /auth/refresh": () => ok(grant({ businesses, active: null })),
      "POST /auth/select-business": () => ok(grant({ businesses, active: 1 })),
      "GET /brands": () => page([]),
    });
    const { user, location } = await renderApp("/brands");
    expect(await screen.findByRole("heading", { name: "Choose a business" })).toBeInTheDocument();
    expect(location()).toBe("/select-business");
    expect(to("GET /brands")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: /Second Shop/ }));
    expect(await screen.findByRole("heading", { name: "Brands" })).toBeInTheDocument();
    expect(screen.getByLabelText("Current business")).toHaveTextContent("Second Shop");
    expect(to("POST /auth/select-business")[0]?.body).toEqual({ businessId: "business-1" });
  });

  it("explains it when the user has no business", async () => {
    mockApi({ "POST /auth/refresh": () => ok(grant({ businesses: [], active: null })) });
    await renderApp("/");
    expect(await screen.findByText(/no access to an active business/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });
});

describe("sign-out", () => {
  const openMenu = async (logout: () => Response) => {
    const opened = await openAs(undefined, "/brands", { "GET /brands": () => page([]), "POST /auth/logout": logout });
    await opened.user.click(await screen.findByRole("button", { name: "Account of Test User" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("user@example.test")).toBeInTheDocument();
    await opened.user.click(within(menu).getByRole("menuitem", { name: "Sign out" }));
    return opened;
  };

  it("goes to sign-in", async () => {
    const { location } = await openMenu(() => ok(null));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(location()).toBe("/login");
  });

  it("does not pretend to have signed out when the server did not", async () => {
    const { location } = await openMenu(() => fail(503, "DATABASE_UNAVAILABLE", "Try later"));
    expect(await screen.findByText("You are still signed in. Try later")).toBeInTheDocument();
    expect(location()).toBe("/brands");
  });
});
