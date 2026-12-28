import { Module } from "@nestjs/common";
import { PricingModule } from "../pricing/pricing.module";
import { SuppliersModule } from "../suppliers/suppliers.module";
import { InventoryProviderRegistry } from "./inventory-provider.registry";
import { CanonicalHotelMapper, OfferSearchService } from "./offer-search.service";
import { OffersController } from "./offers.controller";
import { OffersService } from "./offers.service";
import { ManagedInventoryProvider } from "./providers/managed-inventory.provider";

/**
 * The unified inventory boundary. Booking and cancellation import `OffersService` only; supplier
 * adapters (M4) register here without changing those callers.
 */
@Module({
  imports: [PricingModule, SuppliersModule],
  controllers: [OffersController],
  providers: [
    ManagedInventoryProvider,
    InventoryProviderRegistry,
    OffersService,
    CanonicalHotelMapper,
    OfferSearchService,
  ],
  exports: [OffersService, OfferSearchService, InventoryProviderRegistry, ManagedInventoryProvider],
})
export class InventoryModule {}
