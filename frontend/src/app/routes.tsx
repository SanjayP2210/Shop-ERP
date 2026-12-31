import { Loader2 } from "lucide-react";
import { Outlet, type RouteObject } from "react-router";
import { PermissionGuard } from "@/components/shared/permission-guard";
import { ForbiddenState } from "@/components/shared/states";
import { LoginPage, RequireSession, SelectBusinessPage } from "@/features/auth";
import { AppLayout } from "@/layouts/app-layout";
import { REPORTS, type Requirement, VIEW_ACCOUNTS, VIEW_ADMINISTRATION, VIEW_REPORTS } from "@/lib/permissions";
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
const productPage = () => import("@/features/product-page");
const suppliers = () => import("@/features/suppliers");
const customers = () => import("@/features/customers");
const purchases = () => import("@/features/purchases");
const inventory = () => import("@/features/inventory");
const sales = () => import("@/features/sales");
const ledger = () => import("@/features/ledger");
const accounting = () => import("@/features/accounting");
const cashBank = () => import("@/features/cash-bank");
const expenses = () => import("@/features/expenses");
const reports = () => import("@/features/reports");
const administration = () => import("@/features/administration");
const business = () => import("@/features/business");
const auditLogs = () => import("@/features/audit-logs");
const members = () => import("@/features/members");
const platform = () => import("@/features/platform");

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
        // For those who run the platform, with a session of their own. Nothing in a business leads here.
        path: "/platform",
        lazy: async () => ({ Component: (await platform()).PlatformRoot }),
        children: [
          { path: "login", lazy: async () => ({ Component: (await platform()).PlatformLoginPage }) },
          { path: "setup", lazy: async () => ({ Component: (await platform()).PlatformSetupPage }) },
          {
            lazy: async () => ({ Component: (await platform()).PlatformLayout }),
            children: [{ index: true, lazy: async () => ({ Component: (await platform()).PlatformAccountPage }) }],
          },
          { path: "*", lazy: async () => ({ Component: (await platform()).PlatformNotFoundPage }) },
        ],
      },
      {
        element: <RequireSession />,
        children: [
          // Without the layout, so that nothing but the invoice is on paper.
          guarded(
            ["sales:view"],
            [{ path: "/sales-bills/:id/invoice", lazy: async () => ({ Component: (await sales()).InvoicePage }) }],
          ),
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
                        lazy: async () => ({ Component: (await productPage()).ProductPage }),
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
                  guarded(
                    ["sales:view"],
                    [
                      { path: "/sales-bills", lazy: async () => ({ Component: (await sales()).SalesBillsPage }) },
                      {
                        path: "/sales-bills/:id",
                        lazy: async () => ({ Component: (await sales()).SalesBillDetailsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["sales:create", "customers:view", "products:view"],
                    [{ path: "/sales-bills/new", lazy: async () => ({ Component: (await sales()).NewSalesBillPage }) }],
                  ),
                  guarded(
                    ["sales:create", "customers:view", "products:view", "customers:create"],
                    [{ path: "/counter-sale", lazy: async () => ({ Component: (await sales()).CounterSalePage }) }],
                  ),
                  guarded(
                    ["sales:view", "sales:update", "customers:view", "products:view"],
                    [
                      {
                        path: "/sales-bills/:id/edit",
                        lazy: async () => ({ Component: (await sales()).EditSalesBillPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["dispatches:view"],
                    [
                      { path: "/dispatches", lazy: async () => ({ Component: (await sales()).DispatchesPage }) },
                      {
                        path: "/dispatches/:id",
                        lazy: async () => ({ Component: (await sales()).DispatchDetailsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["dispatches:create", "sales:view"],
                    [{ path: "/dispatches/new", lazy: async () => ({ Component: (await sales()).NewDispatchPage }) }],
                  ),
                  guarded(
                    ["sales-returns:view"],
                    [
                      { path: "/sales-returns", lazy: async () => ({ Component: (await sales()).SalesReturnsPage }) },
                      {
                        path: "/sales-returns/:id",
                        lazy: async () => ({ Component: (await sales()).SalesReturnDetailsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["sales-returns:create", "sales:view"],
                    [
                      {
                        path: "/sales-returns/new",
                        lazy: async () => ({ Component: (await sales()).NewSalesReturnPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["sales-returns:view", "sales-returns:update", "sales:view"],
                    [
                      {
                        path: "/sales-returns/:id/edit",
                        lazy: async () => ({ Component: (await sales()).EditSalesReturnPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["customer-ledgers:view"],
                    [
                      {
                        path: "/customer-ledger",
                        lazy: async () => ({ Component: (await ledger()).CustomerLedgerPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["supplier-ledgers:view"],
                    [
                      {
                        path: "/supplier-ledger",
                        lazy: async () => ({ Component: (await ledger()).SupplierLedgerPage }),
                      },
                    ],
                  ),
                  guarded({ any: ["payments:view", "reports:view-operational", "reports:view-financial"] }, [
                    { path: "/accounting", lazy: async () => ({ Component: (await accounting()).AccountingPage }) },
                  ]),
                  guarded({ any: ["payments:view", "customer-receipts:create"] }, [
                    {
                      path: "/customer-receipts",
                      lazy: async () => ({ Component: (await accounting()).CustomerReceiptsPage }),
                    },
                  ]),
                  guarded({ any: ["payments:view", "supplier-payments:create"] }, [
                    {
                      path: "/supplier-payments",
                      lazy: async () => ({ Component: (await accounting()).SupplierPaymentsPage }),
                    },
                  ]),
                  guarded({ any: ["payments:view", "refunds:create"] }, [
                    {
                      path: "/customer-refunds",
                      lazy: async () => ({ Component: (await accounting()).CustomerRefundsPage }),
                    },
                    {
                      path: "/supplier-refunds",
                      lazy: async () => ({ Component: (await accounting()).SupplierRefundsPage }),
                    },
                  ]),
                  guarded(
                    ["payments:view"],
                    [
                      {
                        path: "/payments/:id",
                        lazy: async () => ({ Component: (await accounting()).MoneyDetailsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["customer-receipts:create", "customers:view"],
                    [
                      {
                        path: "/customer-receipts/new",
                        lazy: async () => ({ Component: (await accounting()).NewCustomerReceiptPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["supplier-payments:create", "inventory:view-cost", "suppliers:view"],
                    [
                      {
                        path: "/supplier-payments/new",
                        lazy: async () => ({ Component: (await accounting()).NewSupplierPaymentPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["refunds:create", "customers:view", "customer-ledgers:view"],
                    [
                      {
                        path: "/customer-refunds/new",
                        lazy: async () => ({ Component: (await accounting()).NewCustomerRefundPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["refunds:create", "inventory:view-cost", "suppliers:view", "supplier-ledgers:view"],
                    [
                      {
                        path: "/supplier-refunds/new",
                        lazy: async () => ({ Component: (await accounting()).NewSupplierRefundPage }),
                      },
                    ],
                  ),
                  guarded({ any: ["customer-ledgers:view", "reports:view-operational"] }, [
                    {
                      path: "/customer-outstanding",
                      lazy: async () => ({ Component: (await accounting()).CustomerOutstandingPage }),
                    },
                    {
                      path: "/customer-advances",
                      lazy: async () => ({ Component: (await accounting()).CustomerAdvancesPage }),
                    },
                  ]),
                  {
                    // Everything on these pages is an amount of a supplier.
                    element: (
                      <PermissionGuard require={["inventory:view-cost"]} fallback={<ForbiddenState />}>
                        <Outlet />
                      </PermissionGuard>
                    ),
                    children: [
                      guarded({ any: ["supplier-ledgers:view", "reports:view-financial"] }, [
                        {
                          path: "/supplier-outstanding",
                          lazy: async () => ({ Component: (await accounting()).SupplierOutstandingPage }),
                        },
                        {
                          path: "/supplier-advances",
                          lazy: async () => ({ Component: (await accounting()).SupplierAdvancesPage }),
                        },
                      ]),
                    ],
                  },
                  guarded({ any: ["opening-balances:create", "opening-balances:reverse"] }, [
                    {
                      path: "/opening-balances",
                      lazy: async () => ({ Component: (await accounting()).OpeningBalancesPage }),
                    },
                    {
                      path: "/opening-balances/:id",
                      lazy: async () => ({ Component: (await accounting()).OpeningBalanceDetailsPage }),
                    },
                  ]),
                  guarded(
                    ["opening-balances:create"],
                    [
                      {
                        path: "/opening-balances/new",
                        lazy: async () => ({ Component: (await accounting()).NewOpeningBalancePage }),
                      },
                    ],
                  ),
                  guarded(VIEW_ACCOUNTS, [
                    {
                      path: "/financial-accounts",
                      lazy: async () => ({ Component: (await cashBank()).FinancialAccountsPage }),
                    },
                    {
                      path: "/financial-accounts/:id",
                      lazy: async () => ({ Component: (await cashBank()).FinancialAccountDetailsPage }),
                    },
                    {
                      path: "/account-statements",
                      lazy: async () => ({ Component: (await cashBank()).AccountStatementPage }),
                    },
                    {
                      path: "/account-transfers/:id",
                      lazy: async () => ({ Component: (await cashBank()).AccountTransferDetailsPage }),
                    },
                    {
                      path: "/account-adjustments/:id",
                      lazy: async () => ({ Component: (await cashBank()).AccountAdjustmentDetailsPage }),
                    },
                  ]),
                  guarded(
                    ["financial-accounts:manage", ...VIEW_ACCOUNTS],
                    [
                      {
                        path: "/financial-accounts/new",
                        lazy: async () => ({ Component: (await cashBank()).NewFinancialAccountPage }),
                      },
                      {
                        path: "/financial-accounts/:id/edit",
                        lazy: async () => ({ Component: (await cashBank()).EditFinancialAccountPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["financial-accounts:manage"],
                    [
                      {
                        path: "/default-accounts",
                        lazy: async () => ({ Component: (await cashBank()).DefaultAccountsPage }),
                      },
                    ],
                  ),
                  guarded({ any: [VIEW_ACCOUNTS, "account-transactions:create"] }, [
                    {
                      path: "/account-transfers",
                      lazy: async () => ({ Component: (await cashBank()).AccountTransfersPage }),
                    },
                    {
                      path: "/account-adjustments",
                      lazy: async () => ({ Component: (await cashBank()).AccountAdjustmentsPage }),
                    },
                  ]),
                  guarded(
                    ["account-transactions:create"],
                    [
                      {
                        path: "/account-transfers/new",
                        lazy: async () => ({ Component: (await cashBank()).NewAccountTransferPage }),
                      },
                      {
                        path: "/account-adjustments/new",
                        lazy: async () => ({ Component: (await cashBank()).NewAccountAdjustmentPage }),
                      },
                    ],
                  ),
                  guarded({ any: ["expenses:view", "expenses:create"] }, [
                    { path: "/expenses", lazy: async () => ({ Component: (await expenses()).ExpensesPage }) },
                  ]),
                  guarded(
                    ["expenses:view"],
                    [
                      {
                        path: "/expenses/:id",
                        lazy: async () => ({ Component: (await expenses()).ExpenseDetailsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["expenses:create"],
                    [{ path: "/expenses/new", lazy: async () => ({ Component: (await expenses()).NewExpensePage }) }],
                  ),
                  guarded({ any: ["expenses:view", "expenses:create", "expense-categories:manage"] }, [
                    {
                      path: "/expense-categories",
                      lazy: async () => ({ Component: (await expenses()).ExpenseCategoriesPage }),
                    },
                  ]),
                  guarded(VIEW_REPORTS, [
                    { path: "/reports", lazy: async () => ({ Component: (await reports()).ReportsPage }) },
                  ]),
                  guarded(REPORTS.sales, [
                    { path: "/sales-report", lazy: async () => ({ Component: (await reports()).SalesReportPage }) },
                  ]),
                  guarded(REPORTS.purchases, [
                    {
                      path: "/purchase-report",
                      lazy: async () => ({ Component: (await reports()).PurchaseReportPage }),
                    },
                  ]),
                  guarded(REPORTS.gst, [
                    { path: "/gst-summary", lazy: async () => ({ Component: (await reports()).GstSummaryPage }) },
                  ]),
                  guarded(REPORTS.payments, [
                    { path: "/payment-report", lazy: async () => ({ Component: (await reports()).PaymentReportPage }) },
                  ]),
                  guarded(REPORTS.expenses, [
                    { path: "/expense-report", lazy: async () => ({ Component: (await reports()).ExpenseReportPage }) },
                  ]),
                  guarded(REPORTS.stockValue, [
                    {
                      path: "/stock-value-report",
                      lazy: async () => ({ Component: (await reports()).StockValueReportPage }),
                    },
                  ]),
                  guarded(VIEW_ADMINISTRATION, [
                    {
                      path: "/administration",
                      lazy: async () => ({ Component: (await administration()).AdministrationPage }),
                    },
                  ]),
                  guarded(
                    ["business:view"],
                    [
                      {
                        path: "/business-profile",
                        lazy: async () => ({ Component: (await business()).BusinessProfilePage }),
                      },
                    ],
                  ),
                  guarded(
                    ["business:view", "business:update"],
                    [
                      {
                        path: "/business-profile/edit",
                        lazy: async () => ({ Component: (await business()).EditBusinessProfilePage }),
                      },
                      {
                        path: "/business-profile/bank-details",
                        lazy: async () => ({ Component: (await business()).EditBankDetailsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["settings:view"],
                    [
                      {
                        path: "/business-settings",
                        lazy: async () => ({ Component: (await business()).BusinessSettingsPage }),
                      },
                      {
                        path: "/payment-methods",
                        lazy: async () => ({ Component: (await business()).PaymentMethodsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["settings:view", "settings:update"],
                    [
                      {
                        path: "/business-settings/edit",
                        lazy: async () => ({ Component: (await business()).EditBusinessSettingsPage }),
                      },
                    ],
                  ),
                  guarded(
                    ["users:view"],
                    [
                      { path: "/members", lazy: async () => ({ Component: (await members()).MembersPage }) },
                      { path: "/members/:id", lazy: async () => ({ Component: (await members()).MemberDetailsPage }) },
                    ],
                  ),
                  guarded(
                    ["users:view", "users:create"],
                    [{ path: "/members/new", lazy: async () => ({ Component: (await members()).NewMemberPage }) }],
                  ),
                  guarded(
                    ["roles:view"],
                    [
                      { path: "/roles", lazy: async () => ({ Component: (await members()).RolesPage }) },
                      { path: "/roles/:code", lazy: async () => ({ Component: (await members()).RoleDetailsPage }) },
                    ],
                  ),
                  guarded(
                    ["audit-logs:view"],
                    [
                      { path: "/audit-logs", lazy: async () => ({ Component: (await auditLogs()).AuditLogsPage }) },
                      {
                        path: "/audit-logs/:id",
                        lazy: async () => ({ Component: (await auditLogs()).AuditLogDetailsPage }),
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
