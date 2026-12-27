import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  supplierEnvironmentSchema,
  type CursorPage,
  type Supplier,
  type SupplierConfig,
  type SupplierCredential,
  type SupplierEnvironment,
  type SupplierHealthStatus,
} from "@hotel-booking/contracts";
import { CLOCK, type Clock } from "../../common/clock";
import { PreconditionFailedException } from "../../common/errors/precondition-failed.exception";
import { scrubSecrets } from "../../common/logging/redaction";
import { anchorOf, pageOf, pageSize } from "../../common/pagination/cursor-page";
import { readTimestampCursor } from "../../common/pagination/sorted-cursor";
import type {
  SupplierConfig as SupplierConfigRecord,
  SupplierDetail,
  SupplierGuardState,
} from "../../database/repositories/supplier.repository";
import { SuppliersRepository } from "../../database/repositories/supplier.repository";
import type {
  AdminSupplierListQueryDto,
  CreateSupplierDto,
  RetireSupplierCredentialDto,
  RotateSupplierCredentialDto,
  UpdateSupplierConfigDto,
  UpdateSupplierDto,
} from "./dto/suppliers.dto";
import { evaluateLiveModeGuard } from "./live-mode.guard";
import { SupplierAdapterRegistry } from "./supplier-adapter.registry";
import { supplierCredentialAad, SupplierCredentialCipher } from "./supplier-crypto.service";
import { SupplierCredentialVault } from "./supplier-credential-vault.service";

const SUPPLIER_SCOPE = "suppliers:list";
const HEALTH_CHECK_TIMEOUT_MS = 10_000;

/** Admin operations for supplier registry rows, configurations and encrypted credentials. */
@Injectable()
export class SuppliersService {
  constructor(
    private readonly repository: SuppliersRepository,
    private readonly cipher: SupplierCredentialCipher,
    private readonly vault: SupplierCredentialVault,
    private readonly adapters: SupplierAdapterRegistry,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(query: AdminSupplierListQueryDto): Promise<CursorPage<Supplier>> {
    const limit = pageSize(query);
    const rows = await this.repository.listPage(
      {
        enabled: query.enabled === undefined ? undefined : query.enabled === "true",
        q: query.q,
      },
      { limit, cursor: readTimestampCursor(query.cursor, SUPPLIER_SCOPE) },
    );
    const page = pageOf(rows, limit, SUPPLIER_SCOPE, (row) =>
      anchorOf({ id: row.supplier.id, cursorKey: row.cursorKey }),
    );
    const data = await Promise.all(
      page.data.map(async ({ cursorKey: _cursorKey, ...detail }) =>
        this.toSupplierResponse(detail),
      ),
    );
    return { data, pageInfo: page.pageInfo };
  }

  async get(id: string): Promise<Supplier> {
    return this.toSupplierResponse(await this.requireDetail(id));
  }

  async create(dto: CreateSupplierDto, actorUserId: string): Promise<Supplier> {
    const created = await this.repository.create(
      {
        key: dto.key,
        name: dto.name,
        adapterKind: dto.adapterKind,
        enabled: dto.enabled,
      },
      actorUserId,
    );
    if (!created) {
      throw new NotFoundException("Supplier not found");
    }
    return this.toSupplierResponse(created);
  }

  async update(id: string, dto: UpdateSupplierDto, actorUserId: string): Promise<Supplier> {
    if (dto.name === undefined && dto.adapterKind === undefined && dto.enabled === undefined) {
      throw new BadRequestException("Provide at least one supplier field to update");
    }
    const updated = await this.repository.update(
      id,
      { name: dto.name, adapterKind: dto.adapterKind, enabled: dto.enabled },
      actorUserId,
    );
    if (!updated) {
      throw new NotFoundException("Supplier not found");
    }
    return this.toSupplierResponse(updated);
  }

  async updateConfig(
    id: string,
    environmentParam: string,
    dto: UpdateSupplierConfigDto,
    actorUserId: string,
  ): Promise<SupplierConfig> {
    const environment = this.parseEnvironment(environmentParam);
    if (
      dto.enabled === undefined &&
      dto.liveMode === undefined &&
      dto.settings === undefined &&
      dto.markets === undefined &&
      dto.currencies === undefined
    ) {
      throw new BadRequestException("Provide at least one configuration field to update");
    }

    const saved = await this.repository.upsertConfig(
      id,
      environment,
      {
        enabled: dto.enabled,
        liveMode: dto.liveMode,
        settings: dto.settings,
        markets: dto.markets,
        currencies: dto.currencies,
      },
      async (state) => {
        await this.assertLiveModeGuard(environment, state);
      },
      actorUserId,
    );
    if (!saved) {
      throw new NotFoundException("Supplier not found");
    }
    return this.requireConfig(id, environment);
  }

  async runHealthCheck(
    id: string,
    environmentParam: string,
    actorUserId: string,
  ): Promise<SupplierConfig> {
    const environment = this.parseEnvironment(environmentParam);
    const detail = await this.requireDetail(id);
    const configuration = detail.configurations.find((item) => item.environment === environment);
    if (!configuration) {
      throw new NotFoundException("Supplier configuration not found");
    }

    const result = await (async (): Promise<{
      status: SupplierHealthStatus;
      error: string | null;
    }> => {
      try {
        const adapter = await this.adapters.createForHealthCheck(detail.supplier, configuration);
        if (!adapter) {
          return {
            status: "down",
            error: `No adapter is registered for kind "${detail.supplier.adapterKind}"`,
          };
        }
        const health = await adapter.healthCheck({
          signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS),
        });
        if (health.status === "ok") {
          return { status: health.status, error: null };
        }
        return {
          status: health.status,
          error: scrubSecrets(health.message ?? `Health check reported ${health.status}`).slice(
            0,
            500,
          ),
        };
      } catch (cause) {
        return {
          status: "down",
          error:
            cause instanceof Error &&
            cause.message === "Supplier credential could not be decrypted."
              ? "Supplier credential could not be decrypted."
              : "Health check failed.",
        };
      }
    })();

    const saved = await this.repository.recordHealthCheck(
      id,
      environment,
      { ...result, checkedAt: this.clock.now() },
      actorUserId,
    );
    if (!saved) {
      throw new NotFoundException("Supplier configuration not found");
    }
    return this.requireConfig(id, environment);
  }

  async rotateCredential(
    id: string,
    dto: RotateSupplierCredentialDto,
    actorUserId: string,
  ): Promise<SupplierCredential> {
    await this.requireDetail(id);
    const aad = supplierCredentialAad({
      supplierId: id,
      environment: dto.environment,
      name: dto.name,
    });
    const envelope = this.cipher.encrypt(dto.value, aad);
    const created = await this.repository.rotateCredential(
      id,
      dto.environment,
      dto.name,
      envelope,
      actorUserId,
    );
    if (!created) {
      throw new NotFoundException("Supplier not found");
    }
    return this.toCredentialResponse(created);
  }

  async retireCredential(
    id: string,
    credentialId: string,
    dto: RetireSupplierCredentialDto,
    actorUserId: string,
  ): Promise<SupplierCredential> {
    const result = await this.repository.retireCredential(
      id,
      credentialId,
      dto.reason ?? null,
      actorUserId,
    );
    if (result.kind === "not_found") {
      throw new NotFoundException("Supplier credential not found");
    }
    if (result.kind === "already_retired") {
      throw new ConflictException("Supplier credential is already retired");
    }
    if (result.kind === "last_active_credential") {
      throw new PreconditionFailedException(
        "Cannot retire the last active credential while live mode is enabled",
      );
    }
    return this.toCredentialResponse(result.credential);
  }

  private parseEnvironment(value: string): SupplierEnvironment {
    const parsed = supplierEnvironmentSchema.safeParse(value);
    if (!parsed.success) {
      throw new BadRequestException("Supplier environment must be sandbox or production");
    }
    return parsed.data;
  }

  private async requireDetail(id: string): Promise<SupplierDetail> {
    const detail = await this.repository.findById(id);
    if (!detail) {
      throw new NotFoundException("Supplier not found");
    }
    return detail;
  }

  private async requireConfig(
    id: string,
    environment: SupplierEnvironment,
  ): Promise<SupplierConfig> {
    const detail = await this.requireDetail(id);
    const supplier = await this.toSupplierResponse(detail);
    const configuration = supplier.configurations.find((item) => item.environment === environment);
    if (!configuration) {
      throw new NotFoundException("Supplier configuration not found");
    }
    return configuration;
  }

  private async assertLiveModeGuard(
    environment: SupplierEnvironment,
    state: SupplierGuardState,
  ): Promise<void> {
    if (!state.configuration.liveMode) return;
    if (environment !== "production") {
      throw new PreconditionFailedException(
        "Live mode is only available for production configurations",
      );
    }
    if (!state.configuration.enabled) {
      throw new PreconditionFailedException("Live mode requires the configuration to be enabled");
    }
    const inspection = this.vault.inspectRows(
      state.activeCredentials,
      state.supplier.id,
      environment,
    );
    const guard = evaluateLiveModeGuard({
      supplierEnabled: state.supplier.enabled,
      environment,
      configurationEnabled: state.configuration.enabled,
      adapterRegistered: this.adapters.has(state.supplier.adapterKind),
      activeCredentialCount: inspection.count,
      allActiveCredentialsDecryptable: inspection.allDecryptable,
      settings: state.configuration.settings,
    });
    if (!guard.ready) {
      throw new PreconditionFailedException(`Live mode is blocked: ${guard.blockers.join(", ")}`);
    }
  }

  private async toSupplierResponse(detail: SupplierDetail): Promise<Supplier> {
    const { supplier } = detail;
    const configurations = await Promise.all(
      detail.configurations.map(async (configuration) => {
        const inspection = await this.vault.inspectActive(
          supplier.id,
          configuration.environment as SupplierEnvironment,
        );
        const guard = evaluateLiveModeGuard({
          supplierEnabled: supplier.enabled,
          environment: configuration.environment as SupplierEnvironment,
          configurationEnabled: configuration.enabled,
          adapterRegistered: this.adapters.has(supplier.adapterKind),
          activeCredentialCount: inspection.count,
          allActiveCredentialsDecryptable: inspection.allDecryptable,
          settings: configuration.settings as Record<string, unknown>,
        });
        return this.toConfigResponse(configuration, guard);
      }),
    );
    return {
      id: supplier.id,
      key: supplier.key,
      name: supplier.name,
      adapterKind: supplier.adapterKind,
      enabled: supplier.enabled,
      configurations,
      credentials: detail.credentials.map((credential) => ({
        id: credential.id,
        supplierId: credential.supplierId,
        environment: credential.environment as SupplierEnvironment,
        name: credential.name,
        keyId: credential.keyId,
        status: credential.status as SupplierCredential["status"],
        version: credential.version,
        retiredAt: credential.retiredAt?.toISOString() ?? null,
        createdAt: credential.createdAt.toISOString(),
        updatedAt: credential.updatedAt.toISOString(),
      })),
      createdAt: supplier.createdAt.toISOString(),
      updatedAt: supplier.updatedAt.toISOString(),
    };
  }

  private toConfigResponse(
    configuration: SupplierConfigRecord,
    guard: { ready: boolean; blockers: string[] },
  ): SupplierConfig {
    return {
      id: configuration.id,
      supplierId: configuration.supplierId,
      environment: configuration.environment as SupplierEnvironment,
      enabled: configuration.enabled,
      liveMode: configuration.liveMode,
      settings: configuration.settings as Record<string, unknown>,
      markets: configuration.markets as string[],
      currencies: configuration.currencies as string[],
      healthStatus: configuration.healthStatus as SupplierHealthStatus,
      lastHealthCheckAt: configuration.lastHealthCheckAt?.toISOString() ?? null,
      lastHealthError: configuration.lastHealthError,
      liveModeReady: guard.ready,
      liveModeBlockers: guard.blockers,
      createdAt: configuration.createdAt.toISOString(),
      updatedAt: configuration.updatedAt.toISOString(),
    };
  }

  private toCredentialResponse(credential: {
    id: string;
    supplierId: string;
    environment: string;
    name: string;
    keyId: string;
    status: string;
    version: number;
    retiredAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }): SupplierCredential {
    return {
      id: credential.id,
      supplierId: credential.supplierId,
      environment: credential.environment as SupplierEnvironment,
      name: credential.name,
      keyId: credential.keyId,
      status: credential.status as SupplierCredential["status"],
      version: credential.version,
      retiredAt: credential.retiredAt?.toISOString() ?? null,
      createdAt: credential.createdAt.toISOString(),
      updatedAt: credential.updatedAt.toISOString(),
    };
  }
}
