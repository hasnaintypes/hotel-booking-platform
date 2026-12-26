import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { SupplierEnvironment } from "@hotel-booking/contracts";
import type {
  SupplierAdapter,
  SupplierAdapterConfig,
  SupplierSettings,
} from "@hotel-booking/supplier-kit";
import type {
  Supplier,
  SupplierConfig,
  SupplierDetail,
} from "../../database/repositories/supplier.repository";
import { SuppliersRepository } from "../../database/repositories/supplier.repository";
import { PreconditionFailedException } from "../../common/errors/precondition-failed.exception";
import { SupplierCredentialVault } from "./supplier-credential-vault.service";
import { evaluateLiveModeGuard } from "./live-mode.guard";

export type SupplierAdapterFactoryInput = {
  supplier: { id: string; key: string; name: string };
  configuration: SupplierAdapterConfig;
  /** Decrypted active credentials keyed by name; exists only inside this boundary. */
  credentials: Readonly<Record<string, string>>;
};

export type SupplierAdapterFactory = (
  input: SupplierAdapterFactoryInput,
) => SupplierAdapter | Promise<SupplierAdapter>;

/**
 * Adapter-kind factory registry. Concrete suppliers register a factory under their configured
 * kind; this is the only place a decrypted credential map is handed to an adapter constructor.
 */
@Injectable()
export class SupplierAdapterRegistry {
  private readonly logger = new Logger(SupplierAdapterRegistry.name);
  private readonly factories = new Map<string, SupplierAdapterFactory>();

  constructor(
    private readonly repository: SuppliersRepository,
    private readonly vault: SupplierCredentialVault,
  ) {}

  register(kind: string, factory: SupplierAdapterFactory): void {
    if (this.factories.has(kind)) {
      throw new Error(`Supplier adapter kind "${kind}" is already registered`);
    }
    this.factories.set(kind, factory);
    this.logger.log(`Registered supplier adapter kind "${kind}"`);
  }

  has(kind: string): boolean {
    return this.factories.has(kind);
  }

  kinds(): string[] {
    return [...this.factories.keys()].sort();
  }

  /**
   * Builds an adapter for an already validated supplier/configuration pair. Factory code is the
   * only consumer of the decrypted credential map.
   */
  async instantiate(supplier: Supplier, configuration: SupplierConfig): Promise<SupplierAdapter> {
    const factory = this.factories.get(supplier.adapterKind);
    if (!factory) {
      throw new PreconditionFailedException(
        `No adapter is registered for supplier kind "${supplier.adapterKind}"`,
      );
    }
    const credentials = await this.vault.decryptActive(
      supplier.id,
      configuration.environment as SupplierEnvironment,
    );
    const settings = (configuration.settings ?? {}) as SupplierSettings;
    return factory({
      supplier: { id: supplier.id, key: supplier.key, name: supplier.name },
      configuration: {
        supplierId: supplier.key,
        environment: configuration.environment as SupplierEnvironment,
        settings,
      },
      credentials,
    });
  }

  /**
   * Runtime lookup used by booking/inventory code. Production requires explicit live mode and every
   * guard (enabled supplier/config, registered adapter, decryptable active credentials, mutation
   * safety flags) to pass before an adapter is constructed.
   */
  async getAdapter(supplierId: string, environment: SupplierEnvironment): Promise<SupplierAdapter> {
    const detail = await this.loadDetail(supplierId);
    const configuration = detail.configurations.find((item) => item.environment === environment);
    if (!configuration) {
      throw new PreconditionFailedException(`Supplier is not configured for ${environment}`);
    }
    const supplier = detail.supplier;
    if (!supplier.enabled) {
      throw new PreconditionFailedException("Supplier is disabled");
    }
    if (!configuration.enabled) {
      throw new PreconditionFailedException(
        `Supplier configuration is disabled for ${environment}`,
      );
    }
    if (environment === "production") {
      if (!configuration.liveMode) {
        throw new PreconditionFailedException("Live mode is not enabled for production");
      }
      const inspection = await this.vault.inspectActive(supplier.id, environment);
      const guard = evaluateLiveModeGuard({
        supplierEnabled: supplier.enabled,
        environment,
        configurationEnabled: configuration.enabled,
        adapterRegistered: this.has(supplier.adapterKind),
        activeCredentialCount: inspection.count,
        allActiveCredentialsDecryptable: inspection.allDecryptable,
        settings: configuration.settings as Record<string, unknown>,
      });
      if (!guard.ready) {
        throw new PreconditionFailedException(`Live mode is blocked: ${guard.blockers.join(", ")}`);
      }
    } else if (!this.has(supplier.adapterKind)) {
      throw new PreconditionFailedException(
        `No adapter is registered for supplier kind "${supplier.adapterKind}"`,
      );
    }
    return this.instantiate(supplier, configuration);
  }

  /** Health checks may run on a disabled/sandbox configuration; adapters still require a factory. */
  async createForHealthCheck(
    supplier: Supplier,
    configuration: SupplierConfig,
  ): Promise<SupplierAdapter | undefined> {
    if (!this.has(supplier.adapterKind)) return undefined;
    return this.instantiate(supplier, configuration);
  }

  private async loadDetail(supplierId: string): Promise<SupplierDetail> {
    const detail = await this.repository.findById(supplierId);
    if (!detail) {
      throw new NotFoundException("Supplier not found");
    }
    return detail;
  }
}
