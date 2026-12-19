import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  privacyDeletionSummarySchema,
  type AccountDeletionResponse,
  type DataExportResponse,
  type PrivacyJobPayload,
  type PrivacyRequestKind,
} from "@hotel-booking/contracts";
import { currentRequestId } from "../../common/logging/request-context";
import { AuditRepository } from "../../database/repositories/audit.repository";
import { PrivacyRepository } from "../../database/repositories/privacy.repository";
import { withRequestTransaction } from "../../database/request-transaction";
import { DATABASE, type Database } from "../../database/postgres.database";
import type { JobQueue } from "../../domain/jobs/job-queue";
import { JOB_NAMES } from "../jobs/job-names";
import { JOB_QUEUE } from "../jobs/job-queue.settings";

type PrivacyRequestRecord = NonNullable<Awaited<ReturnType<PrivacyRepository["findById"]>>>;

export type PrivacyRouteResponse<T> = {
  status: 200 | 202;
  body: T;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Coordinates data-subject export and account deletion. The HTTP request only records the
 * pending request, writes the outbox job and audits the request; the heavy read or anonymisation
 * runs in a background job, and repeat clicks return the existing pending row.
 */
@Injectable()
export class PrivacyService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly privacy: PrivacyRepository,
    private readonly audit: AuditRepository,
    private readonly config: ConfigService,
  ) {}

  get completionWindowHours(): number {
    return this.config.get<number>("privacy.completionWindowHours") ?? 24;
  }

  async getDataExport(userId: string): Promise<PrivacyRouteResponse<DataExportResponse>> {
    const latest = await this.privacy.findLatest(userId, "export");
    if (latest?.status === "pending") {
      return { status: 202, body: this.exportResponse(latest, false) };
    }
    if (latest?.status === "completed") {
      return { status: 200, body: this.exportResponse(latest, true) };
    }

    const request = await this.createRequest(userId, "export");
    return { status: 202, body: this.exportResponse(request, false) };
  }

  async deleteAccount(userId: string): Promise<PrivacyRouteResponse<AccountDeletionResponse>> {
    const pending = await this.privacy.findPending(userId, "deletion");
    if (pending) {
      return { status: 202, body: this.deletionResponse(pending) };
    }
    const latest = await this.privacy.findLatest(userId, "deletion");
    if (latest?.status === "completed") {
      return { status: 200, body: this.deletionResponse(latest) };
    }

    const request = await this.createRequest(userId, "deletion");
    return { status: 202, body: this.deletionResponse(request) };
  }

  async runExport(privacyRequestId: string): Promise<void> {
    const request = await this.privacy.findById(privacyRequestId);
    if (!request) throw new Error(`Privacy request ${privacyRequestId} not found`);
    if (request.kind !== "export")
      throw new Error(`Privacy request ${privacyRequestId} is not an export`);
    if (request.status === "completed") return;

    try {
      const data = await this.privacy.collectExportData(request.userId);
      await withRequestTransaction(this.db, async (tx) => {
        const locked = await this.privacy.lockById(tx, privacyRequestId);
        if (!locked || locked.status === "completed") return;
        const completed = await this.privacy.markCompleted(tx, privacyRequestId, data);
        if (!completed) return;
        await this.audit.record(tx, {
          actor: { userId: null, systemName: "privacy.worker" },
          action: "privacy.export_completed",
          entityType: "privacy_request",
          entityId: privacyRequestId,
          after: { kind: "export", status: "completed" },
        });
      });
    } catch (error) {
      await this.privacy.markFailed(privacyRequestId, errorMessage(error));
      throw error;
    }
  }

  async runDeletion(privacyRequestId: string): Promise<void> {
    const request = await this.privacy.findById(privacyRequestId);
    if (!request) throw new Error(`Privacy request ${privacyRequestId} not found`);
    if (request.kind !== "deletion") {
      throw new Error(`Privacy request ${privacyRequestId} is not a deletion`);
    }
    if (request.status === "completed") return;

    try {
      await withRequestTransaction(this.db, async (tx) => {
        const locked = await this.privacy.lockById(tx, privacyRequestId);
        if (!locked || locked.status === "completed") return;
        const user = await this.privacy.lockUserForUpdate(tx, locked.userId);
        if (!user) throw new Error("Account not found");
        const summary = await this.privacy.anonymiseAccount(
          tx,
          user,
          `deleted-${user.id}@deleted.invalid`,
        );
        const completed = await this.privacy.markCompleted(
          tx,
          privacyRequestId,
          summary as unknown as Record<string, unknown>,
        );
        if (!completed) return;
        await this.audit.record(tx, {
          actor: { userId: null, systemName: "privacy.worker" },
          action: "privacy.deletion_completed",
          entityType: "privacy_request",
          entityId: privacyRequestId,
          after: { kind: "deletion", status: "completed", ...summary },
        });
      });
    } catch (error) {
      await this.privacy.markFailed(privacyRequestId, errorMessage(error));
      throw error;
    }
  }

  private async createRequest(
    userId: string,
    kind: PrivacyRequestKind,
  ): Promise<PrivacyRequestRecord> {
    return withRequestTransaction(this.db, async (tx) => {
      const { request, created } = await this.privacy.createPending(tx, userId, kind);
      if (!created) return request;

      const requestId = currentRequestId();
      const payload: PrivacyJobPayload = {
        privacyRequestId: request.id,
        ...(requestId ? { requestId } : {}),
      };
      const topic = kind === "export" ? JOB_NAMES.exportUserData : JOB_NAMES.deleteUserAccount;
      await this.queue.enqueueInTransaction(
        tx,
        topic,
        payload as unknown as Record<string, unknown>,
      );
      await this.audit.record(tx, {
        actor: {},
        action: `privacy.${kind === "export" ? "export_requested" : "deletion_requested"}`,
        entityType: "privacy_request",
        entityId: request.id,
        after: { kind, status: "pending" },
      });
      return request;
    });
  }

  private baseFields(request: PrivacyRequestRecord) {
    return {
      id: request.id,
      status: request.status,
      requestedAt: request.requestedAt.toISOString(),
      completedAt: request.completedAt?.toISOString() ?? null,
      completionWindowHours: this.completionWindowHours,
    };
  }

  private exportResponse(request: PrivacyRequestRecord, includeData: boolean): DataExportResponse {
    return {
      ...this.baseFields(request),
      kind: "export",
      data:
        includeData && isRecord(request.result)
          ? (request.result as Record<string, unknown>)
          : null,
    };
  }

  private deletionResponse(request: PrivacyRequestRecord): AccountDeletionResponse {
    const parsed = privacyDeletionSummarySchema.safeParse(request.result);
    return {
      ...this.baseFields(request),
      kind: "deletion",
      summary: request.status === "completed" && parsed.success ? parsed.data : null,
    };
  }
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
