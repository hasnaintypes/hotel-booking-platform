import { createZodDto } from "nestjs-zod";
import {
  supplierKillSwitchOverviewSchema,
  supplierKillSwitchStateSchema,
  updateSupplierKillSwitchRequestSchema,
} from "@hotel-booking/contracts";

export class SupplierKillSwitchOverviewDto extends createZodDto(supplierKillSwitchOverviewSchema) {}

export class SupplierKillSwitchStateDto extends createZodDto(supplierKillSwitchStateSchema) {}

export class UpdateSupplierKillSwitchDto extends createZodDto(
  updateSupplierKillSwitchRequestSchema,
) {}
