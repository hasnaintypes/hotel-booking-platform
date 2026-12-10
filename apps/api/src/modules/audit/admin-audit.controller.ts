import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ZodResponse } from "nestjs-zod";
import { RequirePermissions } from "../../common/decorators/require-permissions.decorator";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../common/guards/permissions.guard";
import { AuditService } from "./audit.service";
import { AuditLogListQueryDto, AuditLogPageDto } from "./dto/audit-log.dto";

/** Read-only access to the append-only operator audit trail. There is no write route. */
@Controller("audit-log")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminAuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @RequirePermissions("audit.read")
  @ZodResponse({
    type: AuditLogPageDto,
    status: 200,
    description: "One page of audit rows, newest first",
  })
  list(@Query() query: AuditLogListQueryDto) {
    return this.auditService.list(query);
  }
}
