import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, ilike, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import {
  supplierConfigs,
  supplierCredentials,
  suppliers,
  type Database,
  type Supplier,
  type SupplierConfig,
  type SupplierCredential,
} from "@hotel-booking/db";
import { throwPostgresError } from "../../common/errors/postgres-errors";
import { afterDesc, timestampCursorKey } from "../../common/pagination/cursor-sql";
import { isUuid } from "../../common/utils/uuid";
import { DATABASE } from "../postgres.database";
import { withRequestTransaction } from "../request-transaction";
import { AuditRepository, type AuditExecutor } from "./audit.repository";

export type { Supplier, SupplierConfig, SupplierCredential } from "@hotel-booking/db";

export type SupplierListFilters = {
  enabled?: boolean;
  /** Matches the supplier key or display name. */
  q?: string;
};

export type SupplierPageParams = {
  limit: number;
  cursor?: { key: string; id: string };
};

export type SupplierCredentialMetadata = Pick<
  SupplierCredential,
  | "id"
  | "supplierId"
  | "environment"
  | "name"
  | "keyId"
  | "status"
  | "version"
  | "retiredAt"
  | "createdAt"
  | "updatedAt"
>;

export type SupplierDetail = {
  supplier: Supplier;
  configurations: SupplierConfig[];
  credentials: SupplierCredentialMetadata[];
};

export type SupplierListRow = SupplierDetail & { cursorKey: string };

export type SupplierConfigDraft = {
  enabled: boolean;
  liveMode: boolean;
  settings: Record<string, unknown>;
  markets: string[];
  currencies: string[];
};

export type SupplierConfigChange = Partial<SupplierConfigDraft>;

export type SupplierGuardState = {
  supplier: Supplier;
  configuration: SupplierConfigDraft;
  activeCredentials: SupplierCredential[];
};

export type SupplierCredentialEnvelope = {
  keyId: string;
  iv: string;
  ciphertext: string;
  authTag: string;
};

export type SupplierHealthUpdate = {
  status: "unknown" | "ok" | "degraded" | "down";
  checkedAt: Date;
  error: string | null;
};

export type SupplierRetireResult =
  | { kind: "not_found" }
  | { kind: "already_retired"; credential: SupplierCredential }
  | { kind: "last_active_credential"; credential: SupplierCredential }
  | { kind: "retired"; credential: SupplierCredential };

const supplierSummary = (supplier: Supplier) => ({
  id: supplier.id,
  key: supplier.key,
  name: supplier.name,
  adapterKind: supplier.adapterKind,
  enabled: supplier.enabled,
});

const configSummary = (
  environment: string,
  configuration: Pick<SupplierConfigDraft, "enabled" | "liveMode"> & {
    markets: unknown;
    currencies: unknown;
  },
) => ({
  environment,
  enabled: configuration.enabled,
  liveMode: configuration.liveMode,
  markets: configuration.markets,
  currencies: configuration.currencies,
});

const credentialSummary = (credential: SupplierCredential) => ({
  id: credential.id,
  supplierId: credential.supplierId,
  environment: credential.environment,
  name: credential.name,
  keyId: credential.keyId,
  status: credential.status,
  version: credential.version,
});

/** Non-secret credential columns, used everywhere outside the adapter/decryption boundary. */
const credentialMetadataColumns = {
  id: supplierCredentials.id,
  supplierId: supplierCredentials.supplierId,
  environment: supplierCredentials.environment,
  name: supplierCredentials.name,
  keyId: supplierCredentials.keyId,
  status: supplierCredentials.status,
  version: supplierCredentials.version,
  retiredAt: supplierCredentials.retiredAt,
  createdAt: supplierCredentials.createdAt,
  updatedAt: supplierCredentials.updatedAt,
};

type CredentialMetadataRow = SupplierCredentialMetadata;

type SupplierRowWithCursor = { supplier: Supplier; cursorKey: string };

/**
 * Supplier registry storage. Credential rows keep ciphertext only; admin reads project metadata
 * columns, while the vault queries the encrypted envelope explicitly for the adapter factory.
 */
@Injectable()
export class SuppliersRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditRepository,
  ) {}

  private async attach(
    executor: AuditExecutor,
    supplierRows: Supplier[],
  ): Promise<SupplierDetail[]> {
    if (supplierRows.length === 0) return [];
    const ids = supplierRows.map((supplier) => supplier.id);
    const [configurations, credentials] = await Promise.all([
      executor
        .select()
        .from(supplierConfigs)
        .where(inArray(supplierConfigs.supplierId, ids))
        .orderBy(supplierConfigs.environment),
      executor
        .select(credentialMetadataColumns)
        .from(supplierCredentials)
        .where(inArray(supplierCredentials.supplierId, ids))
        .orderBy(
          supplierCredentials.environment,
          supplierCredentials.name,
          supplierCredentials.version,
        ),
    ]);
    const configsBySupplier = new Map<string, SupplierConfig[]>();
    for (const config of configurations) {
      const list = configsBySupplier.get(config.supplierId) ?? [];
      list.push(config);
      configsBySupplier.set(config.supplierId, list);
    }
    const credentialsBySupplier = new Map<string, CredentialMetadataRow[]>();
    for (const credential of credentials) {
      const list = credentialsBySupplier.get(credential.supplierId) ?? [];
      list.push(credential);
      credentialsBySupplier.set(credential.supplierId, list);
    }
    return supplierRows.map((supplier) => ({
      supplier,
      configurations: configsBySupplier.get(supplier.id) ?? [],
      credentials: credentialsBySupplier.get(supplier.id) ?? [],
    }));
  }

  /** All supplier identities, used by the kill switch overview. */
  async listAll(): Promise<Supplier[]> {
    return this.db.select().from(suppliers).orderBy(suppliers.key, suppliers.id);
  }

  /**
   * Suppliers eligible for read-only search in one environment: enabled supplier and config, with
   * no currency restriction or a currency list containing the requested code. Bounded by `limit`
   * and ordered by stable supplier key so fan-out and truncation are deterministic.
   */
  async listEligibleForSearch(input: {
    environment: "sandbox" | "production";
    currency: string;
    limit: number;
  }): Promise<Array<{ supplier: Supplier; configuration: SupplierConfig }>> {
    const bounded = Math.max(1, Math.min(input.limit, 100));
    const currencyMatch = sql`(
      jsonb_array_length(${supplierConfigs.currencies}) = 0
      or ${supplierConfigs.currencies} @> ${JSON.stringify([input.currency])}::jsonb
    )`;
    return this.db
      .select({ supplier: suppliers, configuration: supplierConfigs })
      .from(supplierConfigs)
      .innerJoin(suppliers, eq(suppliers.id, supplierConfigs.supplierId))
      .where(
        and(
          eq(suppliers.enabled, true),
          eq(supplierConfigs.enabled, true),
          eq(supplierConfigs.environment, input.environment),
          currencyMatch,
        ),
      )
      .orderBy(suppliers.key, suppliers.id)
      .limit(bounded);
  }

  async listPage(
    filters: SupplierListFilters,
    params: SupplierPageParams,
  ): Promise<SupplierListRow[]> {
    const conditions: SQL[] = [];
    if (filters.enabled !== undefined) conditions.push(eq(suppliers.enabled, filters.enabled));
    if (filters.q) {
      const pattern = `%${filters.q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
      conditions.push(or(ilike(suppliers.key, pattern), ilike(suppliers.name, pattern))!);
    }
    if (params.cursor) {
      conditions.push(afterDesc(suppliers.createdAt, suppliers.id, params.cursor, "timestamptz"));
    }

    const rows: SupplierRowWithCursor[] = await this.db
      .select({
        supplier: suppliers,
        cursorKey: timestampCursorKey(suppliers.createdAt),
      })
      .from(suppliers)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(suppliers.createdAt), desc(suppliers.id))
      .limit(params.limit + 1);

    const attached = await this.attach(
      this.db,
      rows.map((row) => row.supplier),
    );
    return attached.map((detail, index) => ({
      ...detail,
      cursorKey: rows[index]!.cursorKey,
    }));
  }

  async findById(id: string): Promise<SupplierDetail | undefined> {
    if (!isUuid(id)) return undefined;
    const [supplier] = await this.db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1);
    if (!supplier) return undefined;
    const [detail] = await this.attach(this.db, [supplier]);
    return detail;
  }

  /** Looks up a supplier by its stable key (the identifier stored on offers and supplier effects). */
  async findByKey(key: string): Promise<SupplierDetail | undefined> {
    if (!key) return undefined;
    const [supplier] = await this.db
      .select()
      .from(suppliers)
      .where(eq(suppliers.key, key))
      .limit(1);
    if (!supplier) return undefined;
    const [detail] = await this.attach(this.db, [supplier]);
    return detail;
  }

  /** Raw active credential envelopes; only the credential vault and adapter registry call this. */
  async findActiveCredentials(
    supplierId: string,
    environment: "sandbox" | "production",
  ): Promise<SupplierCredential[]> {
    if (!isUuid(supplierId)) return [];
    return this.db
      .select()
      .from(supplierCredentials)
      .where(
        and(
          eq(supplierCredentials.supplierId, supplierId),
          eq(supplierCredentials.environment, environment),
          eq(supplierCredentials.status, "active"),
        ),
      )
      .orderBy(supplierCredentials.name);
  }

  async create(
    input: { key: string; name: string; adapterKind: string; enabled?: boolean },
    actorUserId: string,
  ): Promise<SupplierDetail | undefined> {
    let createdId: string | undefined;
    try {
      await withRequestTransaction(this.db, async (tx) => {
        const [created] = await tx
          .insert(suppliers)
          .values({
            key: input.key,
            name: input.name,
            adapterKind: input.adapterKind,
            enabled: input.enabled ?? false,
          })
          .returning();
        createdId = created.id;
        await this.audit.record(tx, {
          actor: { userId: actorUserId },
          action: "supplier.created",
          entityType: "supplier",
          entityId: created.id,
          after: supplierSummary(created),
        });
      });
    } catch (error) {
      throwPostgresError(error);
    }
    return createdId ? this.findById(createdId) : undefined;
  }

  async update(
    id: string,
    changes: { name?: string; adapterKind?: string; enabled?: boolean },
    actorUserId: string,
  ): Promise<SupplierDetail | undefined> {
    if (!isUuid(id)) return undefined;
    const updated = await withRequestTransaction(this.db, async (tx) => {
      const [existing] = await tx
        .select()
        .from(suppliers)
        .where(eq(suppliers.id, id))
        .for("update")
        .limit(1);
      if (!existing) return undefined;
      const next = {
        name: changes.name ?? existing.name,
        adapterKind: changes.adapterKind ?? existing.adapterKind,
        enabled: changes.enabled ?? existing.enabled,
        updatedAt: new Date(),
      };
      const [row] = await tx.update(suppliers).set(next).where(eq(suppliers.id, id)).returning();
      if (!row.enabled) {
        await tx
          .update(supplierConfigs)
          .set({ enabled: false, liveMode: false, updatedAt: new Date() })
          .where(eq(supplierConfigs.supplierId, id));
      }
      await this.audit.record(tx, {
        actor: { userId: actorUserId },
        action: "supplier.updated",
        entityType: "supplier",
        entityId: id,
        before: supplierSummary(existing),
        after: {
          ...supplierSummary(row),
          ...(existing.enabled && !row.enabled ? { configurationsCleared: true } : {}),
        },
      });
      return row;
    });
    return updated ? this.findById(updated.id) : undefined;
  }

  async upsertConfig(
    supplierId: string,
    environment: "sandbox" | "production",
    changes: SupplierConfigChange,
    validate: ((state: SupplierGuardState) => void | Promise<void>) | undefined,
    actorUserId: string,
  ): Promise<SupplierConfig | undefined> {
    if (!isUuid(supplierId)) return undefined;
    return withRequestTransaction(this.db, async (tx) => {
      const [supplier] = await tx
        .select()
        .from(suppliers)
        .where(eq(suppliers.id, supplierId))
        .for("update")
        .limit(1);
      if (!supplier) return undefined;

      const [existing] = await tx
        .select()
        .from(supplierConfigs)
        .where(
          and(
            eq(supplierConfigs.supplierId, supplierId),
            eq(supplierConfigs.environment, environment),
          ),
        )
        .limit(1);

      const draft: SupplierConfigDraft = {
        enabled: changes.enabled ?? existing?.enabled ?? false,
        liveMode: changes.liveMode ?? existing?.liveMode ?? false,
        settings:
          changes.settings ?? (existing?.settings as Record<string, unknown> | undefined) ?? {},
        markets: changes.markets ?? (existing?.markets as string[] | undefined) ?? [],
        currencies: changes.currencies ?? (existing?.currencies as string[] | undefined) ?? [],
      };

      const activeCredentials = await tx
        .select({ fields: supplierCredentials })
        .from(supplierCredentials)
        .where(
          and(
            eq(supplierCredentials.supplierId, supplierId),
            eq(supplierCredentials.environment, environment),
            eq(supplierCredentials.status, "active"),
          ),
        )
        .orderBy(supplierCredentials.name)
        .then((rows) => rows.map((row) => row.fields));

      if (validate) {
        await validate({ supplier, configuration: draft, activeCredentials });
      }

      let saved: SupplierConfig;
      if (existing) {
        const [row] = await tx
          .update(supplierConfigs)
          .set({ ...draft, updatedAt: new Date() })
          .where(eq(supplierConfigs.id, existing.id))
          .returning();
        saved = row;
      } else {
        const [row] = await tx
          .insert(supplierConfigs)
          .values({
            supplierId,
            environment,
            ...draft,
          })
          .returning();
        saved = row;
      }

      await this.audit.record(tx, {
        actor: { userId: actorUserId },
        action: "supplier.config_updated",
        entityType: "supplier",
        entityId: supplierId,
        before: existing ? configSummary(environment, existing) : null,
        after: configSummary(environment, draft),
      });
      return saved;
    });
  }

  async recordHealthCheck(
    supplierId: string,
    environment: "sandbox" | "production",
    update: SupplierHealthUpdate,
    actorUserId: string,
  ): Promise<SupplierConfig | undefined> {
    if (!isUuid(supplierId)) return undefined;
    return withRequestTransaction(this.db, async (tx) => {
      const [existing] = await tx
        .select()
        .from(supplierConfigs)
        .where(
          and(
            eq(supplierConfigs.supplierId, supplierId),
            eq(supplierConfigs.environment, environment),
          ),
        )
        .for("update")
        .limit(1);
      if (!existing) return undefined;
      const [row] = await tx
        .update(supplierConfigs)
        .set({
          healthStatus: update.status,
          lastHealthCheckAt: update.checkedAt,
          lastHealthError: update.error,
          updatedAt: new Date(),
        })
        .where(eq(supplierConfigs.id, existing.id))
        .returning();
      await this.audit.record(tx, {
        actor: { userId: actorUserId },
        action: "supplier.health_checked",
        entityType: "supplier",
        entityId: supplierId,
        after: {
          environment,
          healthStatus: row.healthStatus,
          lastHealthCheckAt: row.lastHealthCheckAt?.toISOString() ?? null,
        },
      });
      return row;
    });
  }

  async rotateCredential(
    supplierId: string,
    environment: "sandbox" | "production",
    name: string,
    envelope: SupplierCredentialEnvelope,
    actorUserId: string,
  ): Promise<SupplierCredential | undefined> {
    if (!isUuid(supplierId)) return undefined;
    try {
      return await withRequestTransaction(this.db, async (tx) => {
        const [supplier] = await tx
          .select()
          .from(suppliers)
          .where(eq(suppliers.id, supplierId))
          .for("update")
          .limit(1);
        if (!supplier) return undefined;

        const [previous] = await tx
          .select()
          .from(supplierCredentials)
          .where(
            and(
              eq(supplierCredentials.supplierId, supplierId),
              eq(supplierCredentials.environment, environment),
              eq(supplierCredentials.name, name),
            ),
          )
          .orderBy(desc(supplierCredentials.version))
          .limit(1);
        const version = (previous?.version ?? 0) + 1;
        const now = new Date();

        if (previous?.status === "active") {
          await tx
            .update(supplierCredentials)
            .set({ status: "retired", retiredAt: now, updatedAt: now })
            .where(eq(supplierCredentials.id, previous.id));
        }

        const [created] = await tx
          .insert(supplierCredentials)
          .values({
            supplierId,
            environment,
            name,
            keyId: envelope.keyId,
            iv: envelope.iv,
            ciphertext: envelope.ciphertext,
            authTag: envelope.authTag,
            status: "active",
            version,
          })
          .returning();

        await this.audit.record(tx, {
          actor: { userId: actorUserId },
          action: "supplier.credential_rotated",
          entityType: "supplier_credential",
          entityId: created.id,
          before: previous ? credentialSummary(previous) : null,
          after: credentialSummary(created),
        });
        return created;
      });
    } catch (error) {
      return throwPostgresError(error);
    }
  }

  async retireCredential(
    supplierId: string,
    credentialId: string,
    reason: string | null,
    actorUserId: string,
  ): Promise<SupplierRetireResult> {
    if (!isUuid(supplierId) || !isUuid(credentialId)) return { kind: "not_found" };
    return withRequestTransaction(this.db, async (tx) => {
      const [supplier] = await tx
        .select()
        .from(suppliers)
        .where(eq(suppliers.id, supplierId))
        .for("update")
        .limit(1);
      if (!supplier) return { kind: "not_found" } as const;

      const [credential] = await tx
        .select()
        .from(supplierCredentials)
        .where(
          and(
            eq(supplierCredentials.id, credentialId),
            eq(supplierCredentials.supplierId, supplierId),
          ),
        )
        .limit(1);
      if (!credential) return { kind: "not_found" } as const;
      if (credential.status === "retired") {
        return { kind: "already_retired", credential } as const;
      }

      const [configuration] = await tx
        .select()
        .from(supplierConfigs)
        .where(
          and(
            eq(supplierConfigs.supplierId, supplierId),
            eq(supplierConfigs.environment, credential.environment),
          ),
        )
        .limit(1);
      if (configuration?.enabled && configuration.liveMode) {
        const [remaining] = await tx
          .select({ id: supplierCredentials.id })
          .from(supplierCredentials)
          .where(
            and(
              eq(supplierCredentials.supplierId, supplierId),
              eq(supplierCredentials.environment, credential.environment),
              eq(supplierCredentials.status, "active"),
              ne(supplierCredentials.id, credential.id),
            ),
          )
          .limit(1);
        if (!remaining) {
          return { kind: "last_active_credential", credential } as const;
        }
      }

      const now = new Date();
      const [retired] = await tx
        .update(supplierCredentials)
        .set({ status: "retired", retiredAt: now, updatedAt: now })
        .where(eq(supplierCredentials.id, credential.id))
        .returning();
      await this.audit.record(tx, {
        actor: { userId: actorUserId },
        action: "supplier.credential_retired",
        entityType: "supplier_credential",
        entityId: credential.id,
        before: credentialSummary(credential),
        after: credentialSummary(retired),
        reason,
      });
      return { kind: "retired", credential: retired } as const;
    });
  }
}
