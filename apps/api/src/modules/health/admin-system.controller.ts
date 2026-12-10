import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiResponse } from "@nestjs/swagger";
import type { Response } from "express";
import { ZodResponse } from "nestjs-zod";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { RequirePermissions } from "../../common/decorators/require-permissions.decorator";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../common/guards/permissions.guard";
import { AuthenticatedUser } from "../../common/types/jwt-payload.interface";
import type { JobQueue } from "../../domain/jobs/job-queue";
import { JOB_QUEUE } from "../jobs/job-queue.settings";
import { AdminSystemService } from "./admin-system.service";
import {
  DeadLetterActionResultDto,
  DeadLetterListDto,
  DiscardDeadLetterDto,
} from "./dto/dead-letter.dto";
import { JobQueueMetricsDto, SystemHealthDto } from "./dto/health-response.dto";
import { HealthService } from "./health.service";

@Controller("system")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminSystemController {
  constructor(
    private readonly healthService: HealthService,
    @Inject(JOB_QUEUE) private readonly jobs: JobQueue,
    private readonly system: AdminSystemService,
  ) {}

  @Get("health")
  @RequirePermissions("system.read")
  @ZodResponse({
    type: SystemHealthDto,
    status: 200,
    description: "The API is healthy, with process and dependency details",
  })
  @ApiResponse({
    status: 503,
    type: SystemHealthDto.Output,
    description: "The API is unhealthy; the body has the same shape",
  })
  async health(@Res({ passthrough: true }) res: Response) {
    const details = await this.healthService.details();
    res.status(details.status === "healthy" ? 200 : 503);
    return details;
  }

  @Get("jobs")
  @RequirePermissions("system.read")
  @ZodResponse({
    type: JobQueueMetricsDto,
    status: 200,
    description: "Queue and outbox metrics for the job runner",
  })
  jobsMetrics() {
    return this.jobs.metrics();
  }

  @Get("dead-letter")
  @RequirePermissions("system.read")
  @ZodResponse({
    type: DeadLetterListDto,
    status: 200,
    description: "Dead-letter queues and the jobs parked in them, with redacted payloads",
  })
  deadLetters() {
    return this.system.deadLetters();
  }

  @Post("dead-letter/:queue/:id/retry")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("system.manage")
  @ZodResponse({
    type: DeadLetterActionResultDto,
    status: 200,
    description: "The job was moved back to the queue it failed on",
  })
  retryDeadLetter(
    @Param("queue") queue: string,
    @Param("id") id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.system.retryDeadLetter(queue, id, user.userId);
  }

  @Delete("dead-letter/:queue/:id")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("system.manage")
  @ZodResponse({
    type: DeadLetterActionResultDto,
    status: 200,
    description: "The dead-letter job was discarded and the decision audited",
  })
  discardDeadLetter(
    @Param("queue") queue: string,
    @Param("id") id: string,
    @Body() dto: DiscardDeadLetterDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.system.discardDeadLetter(queue, id, dto.reason, user.userId);
  }
}
