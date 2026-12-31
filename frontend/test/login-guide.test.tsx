import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { fail, mockApi } from "./support/api";
import { renderApp } from "./support/render-app";

const noSession = () => fail(401, "SESSION_ENDED", "Sign in again");
const contact = (email: string, whatsapp: string) => () => new Response(JSON.stringify({ email, whatsapp }));

describe("sign-in instructions", () => {
  it("offers the user guide in the chosen language and remembers the choice", async () => {
    mockApi({ "POST /auth/refresh": noSession });
    const { user } = await renderApp("/login");

    expect(await screen.findByRole("link", { name: "User guide (PDF)" })).toHaveAttribute(
      "href",
      "/guides/shopledgix-user-guide-en.pdf",
    );
    await user.click(screen.getByRole("button", { name: "ગુજરાતી" }));

    expect(screen.getByRole("link", { name: /PDF/ })).toHaveAttribute("href", "/guides/shopledgix-user-guide-gu.pdf");
    expect(localStorage.getItem("shopledgix.guide-language")).toBe("gu");
  });

  it("shows the help contact of the installation", async () => {
    mockApi({
      "POST /auth/refresh": noSession,
      "GET /support.json": contact("help@example.test", "+91 90000 00000"),
    });
    await renderApp("/login");

    expect(await screen.findByRole("link", { name: "help@example.test" })).toHaveAttribute(
      "href",
      "mailto:help@example.test",
    );
    expect(screen.getByRole("link", { name: "WhatsApp +91 90000 00000" })).toHaveAttribute(
      "href",
      "https://wa.me/919000000000",
    );
  });

  it("shows no contact when none is set", async () => {
    const { to } = mockApi({ "POST /auth/refresh": noSession, "GET /support.json": contact("", "") });
    await renderApp("/login");

    await screen.findByRole("heading", { name: "Sign in" });
    expect(to("GET /support.json")).toHaveLength(1);
    expect(screen.queryByText("Need help?")).not.toBeInTheDocument();
  });
});

describe("sign-in theme", () => {
  it("starts light, switches to dark and remembers it", async () => {
    mockApi({ "POST /auth/refresh": noSession });
    const { user } = await renderApp("/login");
    const main = await screen.findByRole("main");
    expect(main.parentElement).not.toHaveClass("dark");

    await user.click(screen.getByRole("button", { name: "Switch to dark theme" }));

    expect(main.parentElement).toHaveClass("dark");
    expect(localStorage.getItem("shopledgix.sign-in-theme")).toBe("dark");
    expect(screen.getByRole("button", { name: "Switch to light theme" })).toBeInTheDocument();
  });
});
