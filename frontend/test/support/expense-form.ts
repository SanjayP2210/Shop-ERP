import { screen } from "@testing-library/react";
import { ok } from "./api";
import { cashBankRoutes, choose, expense } from "./cash-bank";
import type { openAs } from "./render-app";

export type Opened = Awaited<ReturnType<typeof openAs>>;
export const POST = "POST /expenses";

/** The routes of the form, with an answer to what is recorded. */
export const withPost = (answer: () => Response | Promise<Response> = () => ok(expense())) => ({
  ...cashBankRoutes,
  [POST]: answer,
});

export async function fill({ user }: Opened, amount = "1180", method = "UPI") {
  await choose(user, "Category", "Rent");
  await user.type(screen.getByLabelText(/^Amount paid/), amount);
  await choose(user, "Payment method", method);
}

export const review = ({ user }: Opened) => user.click(screen.getByRole("button", { name: "Review expense" }));

export async function record(opened: Opened) {
  await review(opened);
  await opened.user.click(await screen.findByRole("button", { name: "Record expense" }));
}
