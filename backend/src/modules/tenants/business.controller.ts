import { Body, Controller, Delete, Get, HttpCode, Patch, Post, Put, Req, UseInterceptors } from "@nestjs/common";
import type { Request } from "express";
import { ApiSuccess } from "../../common/types/api-response.ts";
import { Permissions } from "../access/index.ts";
import { type BankDetails, BankDetailsService, type QrImage } from "./bank-details.service.ts";
import { UpdateBankDetailsDto } from "./dto/bank-details.dto.ts";
import { DeactivateBusinessDto } from "./dto/deactivate-business.dto.ts";
import { UpdateBusinessDto } from "./dto/update-business.dto.ts";
import { UpdateSettingsDto } from "./dto/update-settings.dto.ts";
import { ImageBodyInterceptor } from "./image-body.interceptor.ts";
import { type BusinessProfile, type BusinessSettings, TenantsService } from "./tenants.service.ts";

/** The selected business. It is never named in the request; `auth/select-business` changes it. */
@Controller("business")
export class BusinessController {
  constructor(
    private readonly tenants: TenantsService,
    private readonly bankDetails: BankDetailsService,
  ) {}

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

  /** The whole account number only for users who may change it. */
  @Permissions(["business:view"])
  @Get("bank-details")
  async getBankDetails(): Promise<BankDetails> {
    return this.bankDetails.get();
  }

  @Permissions(["business:update"])
  @Patch("bank-details")
  async updateBankDetails(@Body() body: UpdateBankDetailsDto): Promise<ApiSuccess<BankDetails>> {
    return new ApiSuccess(await this.bankDetails.update(body), { message: "Bank details updated" });
  }

  @Permissions(["business:view"])
  @Get("bank-details/qr-image")
  async getQrImage(): Promise<QrImage> {
    return this.bankDetails.qrImage();
  }

  /** The body is the image itself, as `image/png` or `image/jpeg`. */
  @Permissions(["business:update"])
  @Put("bank-details/qr-image")
  @UseInterceptors(ImageBodyInterceptor)
  async replaceQrImage(@Req() request: Request): Promise<ApiSuccess<BankDetails>> {
    return new ApiSuccess(await this.bankDetails.replaceQrImage(request.body), { message: "Payment QR code saved" });
  }

  @Permissions(["business:update"])
  @Delete("bank-details/qr-image")
  async removeQrImage(): Promise<ApiSuccess<BankDetails>> {
    return new ApiSuccess(await this.bankDetails.removeQrImage(), { message: "Payment QR code removed" });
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
