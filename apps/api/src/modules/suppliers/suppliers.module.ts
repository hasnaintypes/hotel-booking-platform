import { Module } from "@nestjs/common";
import { SupplierCredentialVault } from "./supplier-credential-vault.service";
import { SupplierAdapterRegistry } from "./supplier-adapter.registry";
import { SupplierCredentialCipher } from "./supplier-crypto.service";
import { SupplierEffectReconciliationService } from "./supplier-effect-reconciliation.service";
import { SupplierEffectsService } from "./supplier-effects.service";
import { SupplierFeatureFlagsService } from "./supplier-feature-flags.service";
import { SuppliersService } from "./suppliers.service";

/**
 * Supplier registry, encrypted credential storage, effect ledger and the only adapter factory
 * boundary. Live supplier adapters register themselves through `SupplierAdapterRegistry`; admin
 * routes expose metadata and guarded configuration, never credential plaintext.
 */
@Module({
  providers: [
    SupplierCredentialCipher,
    SupplierCredentialVault,
    SupplierAdapterRegistry,
    SupplierFeatureFlagsService,
    SupplierEffectsService,
    SupplierEffectReconciliationService,
    SuppliersService,
  ],
  exports: [
    SupplierCredentialCipher,
    SupplierCredentialVault,
    SupplierAdapterRegistry,
    SupplierFeatureFlagsService,
    SupplierEffectsService,
    SupplierEffectReconciliationService,
    SuppliersService,
  ],
})
export class SuppliersModule {}
