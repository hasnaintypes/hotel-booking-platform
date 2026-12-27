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
  AdminSupplierListQueryDto,
  CreateSupplierDto,
  RetireSupplierCredentialDto,
  RotateSupplierCredentialDto,
  SupplierConfigDto,
  SupplierCredentialDto,
  SupplierDto,
  SupplierPageDto,
  UpdateSupplierConfigDto,
  UpdateSupplierDto,
} from "./dto/suppliers.dto";
import { SuppliersService } from "./suppliers.service";

/** Admin supplier registry: configurations, live-mode guards and credential metadata. */
@Controller("suppliers")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AdminSuppliersController {
  constructor(private readonly suppliersService: SuppliersService) {}

  @Get()
  @RequirePermissions("supplier.read")
  @ZodResponse({ type: SupplierPageDto, status: 200, description: "One page of suppliers" })
  list(@Query() query: AdminSupplierListQueryDto) {
    return this.suppliersService.list(query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions("supplier.manage")
  @ZodResponse({ type: SupplierDto, status: 201, description: "The created supplier" })
  create(@Body() dto: CreateSupplierDto, @CurrentUser() user: AuthenticatedUser) {
    return this.suppliersService.create(dto, user.userId);
  }

  @Get(":id")
  @RequirePermissions("supplier.read")
  @ZodResponse({ type: SupplierDto, status: 200, description: "A supplier and its metadata" })
  get(@Param("id", UuidPipe) id: string) {
    return this.suppliersService.get(id);
  }

  @Patch(":id")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("supplier.manage")
  @ZodResponse({ type: SupplierDto, status: 200, description: "The updated supplier" })
  update(
    @Param("id", UuidPipe) id: string,
    @Body() dto: UpdateSupplierDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.suppliersService.update(id, dto, user.userId);
  }

  @Patch(":id/environments/:environment")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("supplier.manage")
  @ZodResponse({
    type: SupplierConfigDto,
    status: 200,
    description: "The saved environment configuration",
  })
  updateConfig(
    @Param("id", UuidPipe) id: string,
    @Param("environment") environment: string,
    @Body() dto: UpdateSupplierConfigDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.suppliersService.updateConfig(id, environment, dto, user.userId);
  }

  @Post(":id/environments/:environment/health-check")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("supplier.manage")
  @ZodResponse({
    type: SupplierConfigDto,
    status: 200,
    description: "The configuration after the health check",
  })
  healthCheck(
    @Param("id", UuidPipe) id: string,
    @Param("environment") environment: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.suppliersService.runHealthCheck(id, environment, user.userId);
  }

  @Post(":id/credentials/rotate")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("supplier.manage")
  @ZodResponse({
    type: SupplierCredentialDto,
    status: 200,
    description: "Metadata of the newly active credential version",
  })
  rotateCredential(
    @Param("id", UuidPipe) id: string,
    @Body() dto: RotateSupplierCredentialDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.suppliersService.rotateCredential(id, dto, user.userId);
  }

  @Post(":id/credentials/:credentialId/retire")
  @HttpCode(HttpStatus.OK)
  @RequirePermissions("supplier.manage")
  @ZodResponse({
    type: SupplierCredentialDto,
    status: 200,
    description: "Metadata of the retired credential",
  })
  retireCredential(
    @Param("id", UuidPipe) id: string,
    @Param("credentialId", UuidPipe) credentialId: string,
    @Body() dto: RetireSupplierCredentialDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.suppliersService.retireCredential(id, credentialId, dto, user.userId);
  }
}
