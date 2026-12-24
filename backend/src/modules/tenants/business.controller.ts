import { Body, Controller, Get, HttpCode, Patch, Post } from "@nestjs/common";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { DeactivateBusinessDto } from "./dto/deactivate-business.dto.ts";
import { UpdateBusinessDto } from "./dto/update-business.dto.ts";
import { UpdateSettingsDto } from "./dto/update-settings.dto.ts";
import { type BusinessProfile, type BusinessSettings, TenantsService } from "./tenants.service.ts";

/** The selected business. It is never named in the request; `auth/select-business` changes it. */
@Controller("business")
export class BusinessController {
  constructor(private readonly tenants: TenantsService) {}

  @Permissions(["business:view"])
  @Get()
  async getProfile(): Promise<BusinessProfile> {
    return this.tenants.getProfile();
  }

  @Permissions(["business:update"])
  @Patch()
  async updateProfile(@Body() body: UpdateBusinessDto): Promise<ApiSuccess<BusinessProfile>> {
    return new ApiSuccess(await this.tenants.updateProfile(body), { message: "Business updated" });
  }

  @Permissions(["settings:view"])
  @Get("settings")
  async getSettings(): Promise<BusinessSettings> {
    return this.tenants.getSettings();
  }

  @Permissions(["settings:update"])
  @Patch("settings")
  async updateSettings(@Body() body: UpdateSettingsDto): Promise<ApiSuccess<BusinessSettings>> {
    return new ApiSuccess(await this.tenants.updateSettings(body), { message: "Settings updated" });
  }

  @Permissions(["business:deactivate"])
  @Post("deactivate")
  @HttpCode(200)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- declared so that unknown fields are rejected
  async deactivate(@Body() _body: DeactivateBusinessDto): Promise<ApiSuccess<null>> {
    await this.tenants.deactivate();
    return new ApiSuccess(null, { message: "Business deactivated" });
  }
}
