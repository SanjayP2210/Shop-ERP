import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.ts";

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly database: DatabaseService) {}

  async readiness(): Promise<{ status: "ok"; database: "connected" }> {
    try {
      await this.database.ping();
    } catch (error) {
      this.logger.error(`Database is unavailable: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException({ code: "DATABASE_UNAVAILABLE", message: "Database is unavailable" });
    }
    return { status: "ok", database: "connected" };
  }
}
