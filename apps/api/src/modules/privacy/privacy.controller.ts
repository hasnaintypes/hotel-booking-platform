import { Controller, Delete, Get, Res, UseGuards } from "@nestjs/common";
import { ApiResponse } from "@nestjs/swagger";
import type { Response } from "express";
import { ZodResponse } from "nestjs-zod";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import type { AuthenticatedUser } from "../../common/types/jwt-payload.interface";
import { AccountDeletionResponseDto, DataExportResponseDto } from "./dto/privacy.dto";
import { PrivacyService } from "./privacy.service";

/** Data-subject export and account deletion for the signed-in account holder. */
@Controller("me")
@UseGuards(JwtAuthGuard)
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Get("data-export")
  @ZodResponse({
    type: DataExportResponseDto,
    status: 200,
    description: "The completed machine-readable export of the signed-in account's data",
  })
  @ApiResponse({
    status: 202,
    type: DataExportResponseDto.Output,
    description: "The export request is pending and will be produced in the background",
  })
  async dataExport(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.privacy.getDataExport(user.userId);
    res.status(result.status);
    return result.body;
  }

  @Delete()
  @ZodResponse({
    type: AccountDeletionResponseDto,
    status: 202,
    description: "The account deletion request is pending and will run in the background",
  })
  @ApiResponse({
    status: 200,
    type: AccountDeletionResponseDto.Output,
    description: "The account deletion has already completed",
  })
  async deleteAccount(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.privacy.deleteAccount(user.userId);
    res.status(result.status);
    return result.body;
  }
}
