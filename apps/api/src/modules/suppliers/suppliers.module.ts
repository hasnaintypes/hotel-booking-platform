import { Module } from "@nestjs/common";
import { SupplierCredentialVault } from "./supplier-credential-vault.service";
import { SupplierAdapterRegistry } from "./supplier-adapter.registry";
import { SupplierCredentialCipher } from "./supplier-crypto.service";
import { SuppliersService } from "./suppliers.service";

/**
 * Supplier registry, encrypted credential storage and the only adapter factory boundary. Live
 * supplier adapters register themselves through `SupplierAdapterRegistry`; admin routes expose
 * metadata and guarded configuration, never credential plaintext.
 */
@Module({
  providers: [
    SupplierCredentialCipher,
    SupplierCredentialVault,
    SupplierAdapterRegistry,
    SuppliersService,
  ],
  exports: [
    SupplierCredentialCipher,
    SupplierCredentialVault,
    SupplierAdapterRegistry,
    SuppliersService,
  ],
})
export class SuppliersModule {}
