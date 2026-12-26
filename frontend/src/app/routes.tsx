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
const purchases = () => import("@/features/purchases");
const inventory = () => import("@/features/inventory");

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
                  guarded(
                    ["purchases:view"],
                    [
                      {
                        path: "/purchase-bills",
                        lazy: async () => ({ Component: (await purchases()).PurchaseBillsPage }),
                      },
                      {
                        path: "/purchase-bills/:id",
                        lazy: async () => ({ Component: (await purchases()).PurchaseBillDetailsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["purchases:create", "suppliers:view", "products:view"],
                    [
                      {
                        path: "/purchase-bills/new",
                        lazy: async () => ({ Component: (await purchases()).NewPurchaseBillPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["purchases:view", "purchases:update", "suppliers:view", "products:view"],
                    [
                      {
                        path: "/purchase-bills/:id/edit",
                        lazy: async () => ({ Component: (await purchases()).EditPurchaseBillPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["purchase-returns:view"],
                    [
                      {
                        path: "/purchase-returns",
                        lazy: async () => ({ Component: (await purchases()).PurchaseReturnsPage }),
                      },
                      {
                        path: "/purchase-returns/:id",
                        lazy: async () => ({ Component: (await purchases()).PurchaseReturnDetailsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["purchase-returns:create", "purchases:view"],
                    [
                      {
                        path: "/purchase-returns/new",
                        lazy: async () => ({ Component: (await purchases()).NewPurchaseReturnPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["purchase-returns:view", "purchase-returns:update", "purchases:view"],
                    [
                      {
                        path: "/purchase-returns/:id/edit",
                        lazy: async () => ({ Component: (await purchases()).EditPurchaseReturnPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["inventory:view"],
                    [
                      {
                        path: "/stock-overview",
                        lazy: async () => ({ Component: (await inventory()).StockOverviewPage }),
                      },
                      { path: "/stock", lazy: async () => ({ Component: (await inventory()).StockPage }) },
                      { path: "/low-stock", lazy: async () => ({ Component: (await inventory()).LowStockPage }) },
                      { path: "/batches", lazy: async () => ({ Component: (await inventory()).BatchesPage }) },
                      {
                        path: "/stock-adjustments",
                        lazy: async () => ({ Component: (await inventory()).StockAdjustmentsPage }),
                      },
                      {
                        path: "/stock-adjustments/:id",
                        lazy: async () => ({ Component: (await inventory()).StockAdjustmentDetailsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["inventory:view", "products:view"],
                    [
                      { path: "/stock/:id", lazy: async () => ({ Component: (await inventory()).StockDetailsPage }) },
                      {
                        path: "/stock-movements",
                        lazy: async () => ({ Component: (await inventory()).StockMovementsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["inventory:view", "inventory:view-cost"],
                    [
                      {
                        path: "/stock-valuation",
                        lazy: async () => ({ Component: (await inventory()).StockValuationPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["inventory:view", "inventory:adjust", "products:view"],
                    [
                      {
                        path: "/stock-adjustments/new",
                        lazy: async () => ({ Component: (await inventory()).NewStockAdjustmentPage }),
                      },
                      {
                        path: "/stock-adjustments/:id/edit",
                        lazy: async () => ({ Component: (await inventory()).EditStockAdjustmentPage }),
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
