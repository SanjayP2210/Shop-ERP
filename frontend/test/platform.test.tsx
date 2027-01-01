import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { platformSession } from "@/features/platform/platform-session";
import { fail, mockApi, ok } from "./support/api";
import { renderApp } from "./support/render-app";

const AUTH = "/platform/auth";
const PASSWORD = "a long and unusual sentence";
const TOKEN = "t".repeat(43);
const noSession = () => fail(401, "SESSION_ENDED", "Sign in again");
const grant = (token = "platform-1") =>
  ok({
    accessToken: token,
    tokenType: "Bearer",
    expiresIn: 600,
    administrator: { id: "admin-1", name: "Some Admin", email: "admin@example.test", role: "PLATFORM_SUPER_ADMIN" },
    permissions: ["platform:users:view"],
  });

/** Nobody is signed in to a business. The session of the portal is restored as after loading the page. */
async function open(path: string, routes: Parameters<typeof mockApi>[0]) {
  const api = mockApi({ "POST /auth/refresh": noSession, ...routes });
  void platformSession.restore();
  return { api, ...(await renderApp(path)) };
}
const openSignedIn = (routes: Parameters<typeof mockApi>[0] = {}) =>
  open("/platform", { [`POST ${AUTH}/refresh`]: () => grant(), ...routes });

describe("platform administration", () => {
  beforeEach(() => {
    document.title = "";
  });

  it("asks for sign-in on its own page, and opens the account", async () => {
    const { api, user, location } = await open("/platform", {
      [`POST ${AUTH}/refresh`]: noSession,
      [`POST ${AUTH}/login`]: () => grant(),
    });
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(location()).toBe("/platform/login");
    expect(screen.getByText("Platform administration")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Email"), "admin@example.test");
    await user.type(screen.getByLabelText("Password"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "My account" })).toBeInTheDocument();
    expect(location()).toBe("/platform");
    expect(document.title).toBe("My account · Platform administration");
    expect(api.to(`POST ${AUTH}/login`)[0]?.body).toEqual({ email: "admin@example.test", password: PASSWORD });
    expect({ ...localStorage, ...sessionStorage }).toEqual({});
  });

  it("shows why sign-in failed, and clears only the password", async () => {
    const { user } = await open("/platform/login", {
      [`POST ${AUTH}/refresh`]: noSession,
      [`POST ${AUTH}/login`]: () => fail(401, "INVALID_CREDENTIALS", "The email or password is incorrect"),
    });
    await user.type(await screen.findByLabelText("Email"), "admin@example.test");
    await user.type(screen.getByLabelText("Password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The email or password is incorrect");
    expect(screen.getByLabelText("Password")).toHaveValue("");
    expect(screen.getByLabelText("Email")).toHaveValue("admin@example.test");
  });

  it("has no link into a business", async () => {
    const { location } = await openSignedIn();
    expect(await screen.findByRole("heading", { name: "My account" })).toBeInTheDocument();
    for (const link of screen.getAllByRole("link")) expect(link.getAttribute("href")).toMatch(/^\/platform/);
    expect(location()).toBe("/platform");
  });

  it("offers another attempt when the server is unreachable", async () => {
    let isOnline = false;
    const { user } = await open("/platform", {
      [`POST ${AUTH}/refresh`]: () => (isOnline ? grant() : Promise.reject(new TypeError("offline"))),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("The server cannot be reached");
    isOnline = true;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "My account" })).toBeInTheDocument();
  });

  describe("setup link", () => {
    it("sets the password, and hides the secret from the address bar", async () => {
      const { api, user, router, location } = await open(`/platform/setup#${TOKEN}`, {
        [`POST ${AUTH}/refresh`]: noSession,
        [`POST ${AUTH}/setup`]: () => ok(null),
      });
      await screen.findByRole("heading", { name: "Set your password" });
      await waitFor(() => expect(router.state.location.hash).toBe(""));

      await user.type(screen.getByLabelText("New password"), "too short");
      await user.type(screen.getByLabelText("Repeat the password"), "different");
      await user.click(screen.getByRole("button", { name: "Set password" }));
      expect(await screen.findByText("Use at least 14 characters")).toBeInTheDocument();
      expect(api.to(`POST ${AUTH}/setup`)).toHaveLength(0);

      await user.clear(screen.getByLabelText("New password"));
      await user.type(screen.getByLabelText("New password"), PASSWORD);
      await user.click(screen.getByRole("button", { name: "Set password" }));
      expect(await screen.findByText("The two passwords are not the same")).toBeInTheDocument();

      await user.clear(screen.getByLabelText("Repeat the password"));
      await user.type(screen.getByLabelText("Repeat the password"), PASSWORD);
      await user.click(screen.getByRole("button", { name: "Set password" }));
      expect(await screen.findByText(/Your password is set/)).toBeInTheDocument();
      expect(location()).toBe("/platform/login");
      expect(api.to(`POST ${AUTH}/setup`)[0]?.body).toEqual({ token: TOKEN, newPassword: PASSWORD });
    });

    it("says what to do with a link that is used up, or not complete", async () => {
      const { user } = await open(`/platform/setup#${TOKEN}`, {
        [`POST ${AUTH}/refresh`]: noSession,
        [`POST ${AUTH}/setup`]: () => fail(400, "SETUP_TOKEN_INVALID", "This link was used already or has expired"),
      });
      await user.type(await screen.findByLabelText("New password"), PASSWORD);
      await user.type(screen.getByLabelText("Repeat the password"), PASSWORD);
      await user.click(screen.getByRole("button", { name: "Set password" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("This link was used already");
    });

    it("takes a newer link that is opened in the same tab", async () => {
      const newer = "n".repeat(43);
      const { api, user, router } = await open(`/platform/setup#${TOKEN}`, {
        [`POST ${AUTH}/refresh`]: noSession,
        [`POST ${AUTH}/setup`]: () => fail(400, "SETUP_TOKEN_INVALID", "This link was used already or has expired"),
      });
      const fill = async () => {
        await user.type(await screen.findByLabelText("New password"), PASSWORD);
        await user.type(screen.getByLabelText("Repeat the password"), PASSWORD);
        await user.click(screen.getByRole("button", { name: "Set password" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("This link was used already");
      };
      await fill();

      await act(() => router.navigate(`/platform/setup#${newer}`));
      await waitFor(() => expect(router.state.location.hash).toBe(""));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByLabelText("New password")).toHaveValue("");
      await fill();
      const sent = api.to(`POST ${AUTH}/setup`).map(({ body }) => (body as { token: string }).token);
      expect(sent).toEqual([TOKEN, newer]);
    });

    it("does not offer the form without the secret", async () => {
      await open("/platform/setup", { [`POST ${AUTH}/refresh`]: noSession });
      expect(await screen.findByRole("alert")).toHaveTextContent("Open the link again");
      expect(screen.queryByLabelText("New password")).not.toBeInTheDocument();
    });
  });

  describe("account", () => {
    it("changes the password", async () => {
      const { api, user } = await openSignedIn({ [`POST ${AUTH}/change-password`]: () => ok(null) });
      await user.type(await screen.findByLabelText("Current password"), PASSWORD);
      await user.type(screen.getByLabelText("New password"), "another long sentence");
      await user.type(screen.getByLabelText("Repeat the new password"), "another long sentence");
      await user.click(screen.getByRole("button", { name: "Change password" }));
      expect(await screen.findByText(/Password changed/)).toBeInTheDocument();
      expect(screen.getByLabelText("Current password")).toHaveValue("");
      const [call] = api.to(`POST ${AUTH}/change-password`);
      expect(call?.body).toEqual({ currentPassword: PASSWORD, newPassword: "another long sentence" });
      expect(call?.headers.get("Authorization")).toBe("Bearer platform-1");
    });

    it("shows a refused password at its field", async () => {
      const { user } = await openSignedIn({
        [`POST ${AUTH}/change-password`]: () =>
          fail(400, "VALIDATION_FAILED", "Validation failed", [
            { field: "currentPassword", message: "currentPassword is incorrect" },
          ]),
      });
      await user.type(await screen.findByLabelText("Current password"), "wrong");
      await user.type(screen.getByLabelText("New password"), "another long sentence");
      await user.type(screen.getByLabelText("Repeat the new password"), "another long sentence");
      await user.click(screen.getByRole("button", { name: "Change password" }));
      expect(await screen.findByText("This field is incorrect")).toBeInTheDocument();
      expect(screen.getByLabelText("Current password")).toBeInvalid();
    });

    it("signs out here, or everywhere after a question", async () => {
      const { api, user, location } = await openSignedIn({
        [`POST ${AUTH}/logout-all`]: () => ok(null),
        [`POST ${AUTH}/logout`]: () => ok(null),
        [`POST ${AUTH}/login`]: () => grant(),
      });
      await user.click(await screen.findByRole("button", { name: "Sign out everywhere" }));
      expect(api.to(`POST ${AUTH}/logout-all`)).toHaveLength(0);
      const question = within(await screen.findByRole("alertdialog"));
      await user.click(question.getByRole("button", { name: "Sign out everywhere" }));
      await waitFor(() => expect(location()).toBe("/platform/login"));
      expect(api.to(`POST ${AUTH}/logout-all`)).toHaveLength(1);
      // Left on purpose, so nothing says that the session has expired.
      expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument();
    });

    it("says that the session has ended when the server refuses it", async () => {
      let isOpen = true;
      const { user, location } = await openSignedIn({
        [`POST ${AUTH}/refresh`]: () => (isOpen ? grant() : noSession()),
        [`POST ${AUTH}/change-password`]: () => fail(401, "UNAUTHORIZED", "Authentication required"),
      });
      await user.type(await screen.findByLabelText("Current password"), PASSWORD);
      await user.type(screen.getByLabelText("New password"), "another long sentence");
      await user.type(screen.getByLabelText("Repeat the new password"), "another long sentence");
      isOpen = false;
      await user.click(screen.getByRole("button", { name: "Change password" }));
      expect(await screen.findByText(/session has ended/)).toBeInTheDocument();
      expect(location()).toBe("/platform/login");
    });
  });
});
