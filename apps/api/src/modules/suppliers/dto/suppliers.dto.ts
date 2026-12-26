import { createZodDto } from "nestjs-zod";
import {
  adminSupplierListQuerySchema,
  createSupplierRequestSchema,
  retireSupplierCredentialRequestSchema,
  rotateSupplierCredentialRequestSchema,
  supplierConfigSchema,
  supplierCredentialSchema,
  supplierPageSchema,
  supplierSchema,
  updateSupplierConfigRequestSchema,
  updateSupplierRequestSchema,
} from "@hotel-booking/contracts";

export class AdminSupplierListQueryDto extends createZodDto(adminSupplierListQuerySchema) {}

export class CreateSupplierDto extends createZodDto(createSupplierRequestSchema) {}

export class UpdateSupplierDto extends createZodDto(updateSupplierRequestSchema) {}

export class UpdateSupplierConfigDto extends createZodDto(updateSupplierConfigRequestSchema) {}

export class RotateSupplierCredentialDto extends createZodDto(
  rotateSupplierCredentialRequestSchema,
) {}

export class RetireSupplierCredentialDto extends createZodDto(
  retireSupplierCredentialRequestSchema,
) {}

export class SupplierDto extends createZodDto(supplierSchema) {}

export class SupplierPageDto extends createZodDto(supplierPageSchema) {}

export class SupplierConfigDto extends createZodDto(supplierConfigSchema) {}

export class SupplierCredentialDto extends createZodDto(supplierCredentialSchema) {}
