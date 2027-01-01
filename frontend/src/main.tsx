import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, createBrowserRouter } from "react-router";
import { Providers } from "./app/providers";
import { createQueryClient } from "./app/query-client";
import { routes } from "./app/routes";
import "./index.css";
import { session } from "./lib/session";

const container = document.getElementById("root");
if (!container) throw new Error("index.html has no #root");

// The pages of the platform have a session of their own, and restore that one.
if (!/^\/platform(\/|$)/.test(window.location.pathname)) void session.restore();
createRoot(container).render(
  <StrictMode>
    <Providers client={createQueryClient()}>
      <RouterProvider router={createBrowserRouter(routes)} />
    </Providers>
  </StrictMode>,
);
