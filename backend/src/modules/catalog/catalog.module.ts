import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/index.ts";
import { BrandsController } from "./brands.controller.ts";
import { BrandsService } from "./brands.service.ts";
import { CategoriesController } from "./categories.controller.ts";
import { CategoriesService } from "./categories.service.ts";
import { ProductLookupService } from "./product-lookup.service.ts";
import { ProductsController } from "./products.controller.ts";
import { ProductsService } from "./products.service.ts";
import { UnitsController } from "./units.controller.ts";
import { UnitsService } from "./units.service.ts";

@Module({
  imports: [AuditModule],
  controllers: [CategoriesController, BrandsController, UnitsController, ProductsController],
  providers: [CategoriesService, BrandsService, UnitsService, ProductsService, ProductLookupService],
  exports: [ProductLookupService],
})
export class CatalogModule {}
