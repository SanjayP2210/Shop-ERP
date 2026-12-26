import { render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouterProvider, createMemoryRouter } from "react-router";
import { Providers } from "@/app/providers";
import { createQueryClient } from "@/app/query-client";
import { routes } from "@/app/routes";
import { session } from "@/lib/session";
import { grant, mockApi, ok } from "./api";

/** Opens the whole application on a page. The session is restored first, as after loading the page. */
export async function renderApp(path: string) {
  await session.restore();
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup({ delay: null });
  render(
    <Providers client={createQueryClient()}>
      <RouterProvider router={router} />
    </Providers>,
  );
  // The code of the first page is loaded before anything is rendered.
  await waitFor(() => {
    if (!router.state.initialized) throw new Error("The router has not started");
  });
  return { user, router, location: () => `${router.state.location.pathname}${router.state.location.search}` };
}

/** Opens a page for a signed-in user with these permissions, or for an owner. */
export async function openAs(
  permissions: readonly string[] | undefined,
  path: string,
  handlers: Parameters<typeof mockApi>[0],
) {
  const api = mockApi({ "POST /auth/refresh": () => ok(grant({ permissions })), ...handlers });
  return { api, ...(await renderApp(path)) };
}
