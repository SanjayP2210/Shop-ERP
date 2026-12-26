import { Loader2 } from "lucide-react";
import { Outlet, type RouteObject } from "react-router";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ForbiddenState } from "@/components/shared/states";
import { LoginPage, RequireSession, SelectBusinessPage } from "@/features/auth";
import { AppLayout } from "@/layouts/app-layout";
import type { Requirement } from "@/lib/permissions";
import { NotFoundPage, RouteErrorPage } from "./error-pages";

const guarded = (require: Requirement, children: RouteObject[]): RouteObject => ({
  element: (
    <PermissionGuard require={require} fallback={<ForbiddenState />}>
      <Outlet />
    </PermissionGuard>
  ),
  children,
});

const catalog = () => import("@/features/catalog");
const suppliers = () => import("@/features/suppliers");
const customers = () => import("@/features/customers");

/** Every page of the application. A page is downloaded when it is first opened. */
export const routes: RouteObject[] = [
  {
    errorElement: <RouteErrorPage />,
    hydrateFallbackElement: (
      <div role="status" aria-label="Loading" className="flex min-h-dvh items-center justify-center">
        <Loader2 className="size-6 animate-spin text-primary" aria-hidden />
      </div>
    ),
    children: [
      { path: "/login", element: <LoginPage /> },
      { path: "/select-business", element: <SelectBusinessPage /> },
      {
        element: <RequireSession />,
        children: [
          {
            element: <AppLayout />,
            children: [
              {
                // Inside the layout, so that the navigation stays when a page fails.
                errorElement: <RouteErrorPage />,
                children: [
                  {
                    index: true,
                    lazy: async () => ({ Component: (await import("@/features/dashboard")).DashboardPage }),
                  },
                  guarded(
                    ["products:view"],
                    [
                      { path: "/products", lazy: async () => ({ Component: (await catalog()).ProductsPage }) },
                      {
                        path: "/products/:id",
                        lazy: async () => ({ Component: (await catalog()).ProductDetailsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["products:create"],
                    [{ path: "/products/new", lazy: async () => ({ Component: (await catalog()).NewProductPage }) }],
                  ),
                  guarded({ any: ["products:update", "products:update-prices"] }, [
                    {
                      path: "/products/:id/edit",
                      lazy: async () => ({ Component: (await catalog()).EditProductPage }),
                    },
                  ]),
                  guarded(
                    ["categories:view"],
                    [
                      { path: "/categories", lazy: async () => ({ Component: (await catalog()).CategoriesPage }) },
                      { path: "/brands", lazy: async () => ({ Component: (await catalog()).BrandsPage }) },
                      { path: "/units", lazy: async () => ({ Component: (await catalog()).UnitsPage }) },
                    ],
                  ),
                  guarded(
                    ["suppliers:view"],
                    [
                      { path: "/suppliers", lazy: async () => ({ Component: (await suppliers()).SuppliersPage }) },
                      {
                        path: "/suppliers/:id",
                        lazy: async () => ({ Component: (await suppliers()).SupplierDetailsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["suppliers:create"],
                    [
                      {
                        path: "/suppliers/new",
                        lazy: async () => ({ Component: (await suppliers()).NewSupplierPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["suppliers:update"],
                    [
                      {
                        path: "/suppliers/:id/edit",
                        lazy: async () => ({ Component: (await suppliers()).EditSupplierPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["customers:view"],
                    [
                      { path: "/customers", lazy: async () => ({ Component: (await customers()).CustomersPage }) },
                      {
                        path: "/customers/:id",
                        lazy: async () => ({ Component: (await customers()).CustomerDetailsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["customers:create"],
                    [
                      {
                        path: "/customers/new",
                        lazy: async () => ({ Component: (await customers()).NewCustomerPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["customers:update"],
                    [
                      {
                        path: "/customers/:id/edit",
                        lazy: async () => ({ Component: (await customers()).EditCustomerPage }),
                      },
                    ],
                  ),
                  { path: "*", element: <NotFoundPage /> },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];
