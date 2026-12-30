import { screen, within } from "@testing-library/react";
import { type Mock, vi } from "vitest";

/** The browser has a dialog for it, which jsdom lacks. */
export function stubPrint(): Mock {
  const print = vi.fn();
  window.print = print;
  return print;
}

/** What is on paper. It is hidden on the screen, where the style sheet is missing in tests. */
export const paper = async () => {
  const bill = await screen.findByRole("article", { hidden: true });
  return { bill, line: (name: RegExp) => within(bill).getByRole("row", { name, hidden: true }) };
};
