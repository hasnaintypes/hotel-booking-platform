import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  SUPPLIER_KILL_SWITCH_FLAG_KEY,
  type SupplierKillSwitchEntry,
  type SupplierKillSwitchOverview,
  type SupplierKillSwitchState,
  type UpdateSupplierKillSwitchRequest,
} from "@hotel-booking/contracts";
import { CLOCK, type Clock } from "../../common/clock";
import { PreconditionFailedException } from "../../common/errors/precondition-failed.exception";
import { FeatureFlagRepository } from "../../database/repositories/feature-flag.repository";
import { SuppliersRepository } from "../../database/repositories/supplier.repository";
import type { FeatureFlag } from "@hotel-booking/db";

type CachedFlag = { flag: FeatureFlag | null; expiresAt: number };

/**
 * Supplier mutation kill switches backed by `feature_flags`. Reads for mutation paths are cached
 * so a known-engaged switch fails without a database round trip, while an unengaged cache entry is
 * always verified against PostgreSQL so engaging the switch takes effect on the next call.
 */
@Injectable()
export class SupplierFeatureFlagsService {
  private readonly cache = new Map<string, CachedFlag>();

  constructor(
    private readonly repository: FeatureFlagRepository,
    private readonly suppliers: SuppliersRepository,
    private readonly config: ConfigService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private ttlMs(): number {
    return this.config.get<number>("suppliers.killSwitchCacheTtlMs") ?? 5_000;
  }

  private cacheKey(supplierId: string | null): string {
    return `${SUPPLIER_KILL_SWITCH_FLAG_KEY}:${supplierId ?? "global"}`;
  }

  private cachedFlag(supplierId: string | null): FeatureFlag | null | undefined {
    const entry = this.cache.get(this.cacheKey(supplierId));
    if (!entry || entry.expiresAt <= this.clock.now().getTime()) return undefined;
    return entry.flag;
  }

  private store(supplierId: string | null, flag: FeatureFlag | undefined): void {
    const ttl = this.ttlMs();
    if (ttl <= 0) {
      this.cache.delete(this.cacheKey(supplierId));
      return;
    }
    this.cache.set(this.cacheKey(supplierId), {
      flag: flag ?? null,
      expiresAt: this.clock.now().getTime() + ttl,
    });
  }

  invalidateKillSwitchCache(): void {
    for (const key of this.cache.keys()) {
      if (key.startsWith(`${SUPPLIER_KILL_SWITCH_FLAG_KEY}:`)) this.cache.delete(key);
    }
  }

  private blockedException(scope: "global" | "supplier"): PreconditionFailedException {
    return new PreconditionFailedException(
      scope === "global"
        ? `Supplier mutations are blocked by the global kill switch (${SUPPLIER_KILL_SWITCH_FLAG_KEY}).`
        : `Supplier mutations are blocked by the supplier kill switch (${SUPPLIER_KILL_SWITCH_FLAG_KEY}).`,
    );
  }

  /** Throws 412 before any new supplier mutation when either kill switch is engaged. */
  async assertMutationsAllowed(supplierId: string): Promise<void> {
    const cachedGlobal = this.cachedFlag(null);
    if (cachedGlobal?.enabled) throw this.blockedException("global");
    const cachedOverride = this.cachedFlag(supplierId);
    if (cachedOverride?.enabled) throw this.blockedException("supplier");

    const [global, override] = await Promise.all([
      this.repository.findByKey(SUPPLIER_KILL_SWITCH_FLAG_KEY, null),
      this.repository.findByKey(SUPPLIER_KILL_SWITCH_FLAG_KEY, supplierId),
    ]);
    this.store(null, global);
    this.store(supplierId, override);
    if (global?.enabled) throw this.blockedException("global");
    if (override?.enabled) throw this.blockedException("supplier");
  }

  private stateFromFlag(
    supplierId: string | null,
    flag: FeatureFlag | undefined,
  ): SupplierKillSwitchState {
    return {
      key: SUPPLIER_KILL_SWITCH_FLAG_KEY,
      supplierId,
      engaged: flag?.enabled ?? false,
      reason: flag?.reason ?? null,
      updatedAt: flag?.updatedAt.toISOString() ?? null,
    };
  }

  async getKillSwitchOverview(): Promise<SupplierKillSwitchOverview> {
    const [flags, supplierRows] = await Promise.all([
      this.repository.listByKey(SUPPLIER_KILL_SWITCH_FLAG_KEY),
      this.suppliers.listAll(),
    ]);
    const globalFlag = flags.find((flag) => flag.supplierId === null);
    const global = this.stateFromFlag(null, globalFlag);
    const overrides = new Map(
      flags
        .filter((flag): flag is FeatureFlag & { supplierId: string } => flag.supplierId !== null)
        .map((flag) => [flag.supplierId, flag]),
    );
    const entries: SupplierKillSwitchEntry[] = supplierRows.map((supplier) => {
      const override = overrides.get(supplier.id);
      return {
        supplierId: supplier.id,
        supplierKey: supplier.key,
        supplierName: supplier.name,
        supplierEnabled: supplier.enabled,
        override: override ? this.stateFromFlag(supplier.id, override) : null,
        effectiveEngaged: global.engaged || (override?.enabled ?? false),
      };
    });
    return { global, suppliers: entries };
  }

  async setGlobalKillSwitch(
    input: UpdateSupplierKillSwitchRequest,
    actorUserId: string,
  ): Promise<SupplierKillSwitchState> {
    const saved = await this.repository.setFlag(
      {
        key: SUPPLIER_KILL_SWITCH_FLAG_KEY,
        supplierId: null,
        enabled: input.engaged,
        reason: input.reason ?? null,
      },
      actorUserId,
    );
    if (!saved) throw new NotFoundException("Feature flag could not be updated");
    this.invalidateKillSwitchCache();
    return this.stateFromFlag(null, saved);
  }

  async setSupplierKillSwitch(
    supplierId: string,
    input: UpdateSupplierKillSwitchRequest,
    actorUserId: string,
  ): Promise<SupplierKillSwitchState> {
    const saved = await this.repository.setFlag(
      {
        key: SUPPLIER_KILL_SWITCH_FLAG_KEY,
        supplierId,
        enabled: input.engaged,
        reason: input.reason ?? null,
      },
      actorUserId,
    );
    if (!saved) throw new NotFoundException("Supplier not found");
    this.invalidateKillSwitchCache();
    return this.stateFromFlag(supplierId, saved);
  }
}
