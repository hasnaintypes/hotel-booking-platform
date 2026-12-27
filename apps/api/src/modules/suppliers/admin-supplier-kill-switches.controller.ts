import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  UseGuards,
} from "@nestjs/common";
import { ZodResponse } from "nestjs-zod";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { RequirePermissions } from "../../common/decorators/require-permissions.decorator";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../common/guards/permissions.guard";
import { UuidPipe } from "../../common/pipes/uuid.pipe";
import { AuthenticatedUser } from "../../common/types/jwt-payload.interface";
import {
  SupplierKillSwitchOverviewDto,
  SupplierKillSwitchStateDto,
  UpdateSupplierKillSwitchDto,
} from "./dto/supplier-kill-switches.dto";
import { SupplierFeatureFlagsService } from "./supplier-feature-flags.service";

/** Admin control of the global and per-supplier mutation kill switches. */
@Controller("supplier-kill-switches")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminSupplierKillSwitchesController {
  constructor(private readonly featureFlags: SupplierFeatureFlagsService) {}

  @Get()
  @RequirePermissions("supplier.read")
  @ZodResponse({
    type: SupplierKillSwitchOverviewDto,
    status: 200,
    description: "Current global and per-supplier kill switch states",
  })
  overview() {
    return this.featureFlags.getKillSwitchOverview();
  }

  @Patch("global")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("supplier.manage")
  @ZodResponse({
    type: SupplierKillSwitchStateDto,
    status: 200,
    description: "The updated global kill switch state",
  })
  setGlobal(@Body() dto: UpdateSupplierKillSwitchDto, @CurrentUser() user: AuthenticatedUser) {
    return this.featureFlags.setGlobalKillSwitch(dto, user.userId);
  }

  @Patch("suppliers/:supplierId")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("supplier.manage")
  @ZodResponse({
    type: SupplierKillSwitchStateDto,
    status: 200,
    description: "The updated supplier kill switch override",
  })
  setSupplier(
    @Param("supplierId", UuidPipe) supplierId: string,
    @Body() dto: UpdateSupplierKillSwitchDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.featureFlags.setSupplierKillSwitch(supplierId, dto, user.userId);
  }
}
