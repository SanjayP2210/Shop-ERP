import { Global, Module } from "@nestjs/common";
import { Environment, loadEnvironment } from "./environment.ts";

/** Makes the validated {@link Environment} injectable everywhere. */
@Global()
@Module({
  providers: [{ provide: Environment, useFactory: loadEnvironment }],
  exports: [Environment],
})
export class ConfigModule {}
