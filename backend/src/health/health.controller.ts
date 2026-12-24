import { Controller, Get } from "@nestjs/common";
import { ApiSuccess } from "../common/types/api-response.ts";
import { Public } from "../modules/access/index.ts";
import { HealthService } from "./health.service.ts";

@Public()
@Controller("health")
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** Readiness: the application can serve requests, including its database. */
  @Get()
  async readiness() {
    return new ApiSuccess(await this.health.readiness(), { message: "Application is healthy" });
  }

  /** Liveness: the process responds. A database outage must not cause a restart. */
  @Get("live")
  liveness() {
    return new ApiSuccess({ status: "ok" }, { message: "Application is running" });
  }
}
