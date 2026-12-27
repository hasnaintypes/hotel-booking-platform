import { Module } from "@nestjs/common";
import { PricingService } from "./pricing.service";

/** Admin pricing rules and the reusable supplier-net pricing service. */
@Module({
  providers: [PricingService],
  exports: [PricingService],
})
export class PricingModule {}
