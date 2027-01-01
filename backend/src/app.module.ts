import { type BeforeApplicationShutdown, Logger, Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core";
import { ApiExceptionFilter } from "./common/filters/api-exception.filter.ts";
import { SuccessResponseInterceptor } from "./common/interceptors/success-response.interceptor.ts";
import { createValidationPipe } from "./common/pipes/validation.pipe.ts";
import { ConfigModule } from "./config/config.module.ts";
import { TenantDatabaseModule } from "./database/database.module.ts";
import { HealthModule } from "./health/health.module.ts";
import { AccessModule, PermissionsGuard, RolesGuard } from "./modules/access/index.ts";
import { AuditLogsModule } from "./modules/audit-logs/index.ts";
import { AuthModule, JwtAuthGuard } from "./modules/auth/index.ts";
import { CashBankModule } from "./modules/cash-bank/index.ts";
import { CatalogModule } from "./modules/catalog/index.ts";
import { CustomersModule } from "./modules/customers/index.ts";
import { ExpensesModule } from "./modules/expenses/index.ts";
import { InventoryModule } from "./modules/inventory/index.ts";
import { PaymentsModule } from "./modules/payments/index.ts";
import { PlatformGuard, PlatformModule } from "./modules/platform/index.ts";
import { PurchasesModule } from "./modules/purchases/index.ts";
import { SalesModule } from "./modules/sales/index.ts";
import { SuppliersModule } from "./modules/suppliers/index.ts";
import { TenantsModule } from "./modules/tenants/index.ts";

@Module({
  imports: [
    ConfigModule,
    TenantDatabaseModule,
    HealthModule,
    AccessModule,
    AuthModule,
    TenantsModule,
    CatalogModule,
    SuppliersModule,
    CustomersModule,
    InventoryModule,
    PurchasesModule,
    SalesModule,
    CashBankModule,
    PaymentsModule,
    ExpensesModule,
    AuditLogsModule,
    PlatformModule,
  ],
  providers: [
    // For the routes of the platform, which the next three leave to it. It leaves all others to them.
    { provide: APP_GUARD, useClass: PlatformGuard },
    // In this order: who the user is, then what they may do.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    { provide: APP_INTERCEPTOR, useClass: SuccessResponseInterceptor },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule implements BeforeApplicationShutdown {
  private readonly logger = new Logger(AppModule.name);

  beforeApplicationShutdown(signal?: string): void {
    this.logger.log(`Shutting down${signal ? ` on ${signal}` : ""}`);
  }
}
