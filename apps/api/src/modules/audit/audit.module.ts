import { Module } from "@nestjs/common";
import { AdminAuditController } from "./admin-audit.controller";
import { AuditService } from "./audit.service";

/** Admin-only, read-only view over the append-only audit trail. */
@Module({
  controllers: [AdminAuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
