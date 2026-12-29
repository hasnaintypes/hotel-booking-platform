import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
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
  AdminPricingRuleListQueryDto,
  CreatePricingRuleDto,
  PricingPreviewDto,
  PricingPreviewResponseDto,
  PricingRuleDto,
  PricingRulePageDto,
  UpdatePricingRuleDto,
} from "./dto/pricing-rules.dto";
import { PricingService } from "./pricing.service";

/** Admin pricing rules: markup rules, preview calculations and audited changes. */
@Controller("pricing-rules")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminPricingRulesController {
  constructor(private readonly pricingService: PricingService) {}

  @Get()
  @RequirePermissions("pricing.read")
  @ZodResponse({
    type: PricingRulePageDto,
    status: 200,
    description: "One page of pricing rules, newest first",
  })
  list(@Query() query: AdminPricingRuleListQueryDto) {
    return this.pricingService.list(query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions("pricing.manage")
  @ZodResponse({ type: PricingRuleDto, status: 201, description: "The created pricing rule" })
  create(@Body() dto: CreatePricingRuleDto, @CurrentUser() user: AuthenticatedUser) {
    return this.pricingService.create(dto, user.userId);
  }

  @Post("preview")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("pricing.read")
  @ZodResponse({
    type: PricingPreviewResponseDto,
    status: 200,
    description: "The priced snapshot and trace without persisting anything",
  })
  preview(@Body() dto: PricingPreviewDto) {
    return this.pricingService.preview(dto);
  }

  @Get(":id")
  @RequirePermissions("pricing.read")
  @ZodResponse({
    type: PricingRuleDto,
    status: 200,
    description: "A pricing rule",
  })
  get(@Param("id", UuidPipe) id: string) {
    return this.pricingService.get(id);
  }

  @Patch(":id")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("pricing.manage")
  @ZodResponse({
    type: PricingRuleDto,
    status: 200,
    description: "The updated pricing rule",
  })
  update(
    @Param("id", UuidPipe) id: string,
    @Body() dto: UpdatePricingRuleDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pricingService.update(id, dto, user.userId);
  }
}
