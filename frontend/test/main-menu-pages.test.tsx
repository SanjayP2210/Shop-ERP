import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MENU, currentPages, mainMenu, routes } from "./support/main-menu";
import { openAs } from "./support/render-app";

describe("pages of the main menu", () => {
  it.each(MENU)("%s opens %s and is marked, alone", async (name, path, heading) => {
    const { user, location } = await openAs(undefined, "/categories", routes);
    await user.click(within(await mainMenu()).getByLabelText(name));
    // The code of a page is loaded when it is first opened, which takes longer on a busy machine.
    expect(await screen.findByText(heading, { selector: "h1" }, { timeout: 10_000 })).toBeInTheDocument();
    expect(location()).toBe(path);
    expect(await currentPages()).toEqual([name]);
  });

  it.each(MENU.filter(([, path]) => path !== "/"))("%s is refused without its permission", async (_name, path) => {
    const { api } = await openAs(["categories:view"], path, {});
    expect(await screen.findByText("You do not have access to this")).toBeInTheDocument();
    expect(api.calls.map((call) => call.path)).toEqual(["/auth/refresh"]);
  });
});
