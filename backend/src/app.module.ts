import { type BeforeApplicationShutdown, Logger, Module } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core";
import { ApiExceptionFilter } from "./common/filters/api-exception.filter.ts";
import { SuccessResponseInterceptor } from "./common/interceptors/success-response.interceptor.ts";
import { createValidationPipe } from "./common/pipes/validation.pipe.ts";
import { ConfigModule } from "./config/config.module.ts";
import { DatabaseModule } from "./database/database.module.ts";
import { HealthModule } from "./health/health.module.ts";

@Module({
  imports: [ConfigModule, DatabaseModule, HealthModule],
  providers: [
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
