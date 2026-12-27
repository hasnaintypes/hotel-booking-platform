import { createZodDto } from "nestjs-zod";
import {
  adminPricingRuleListQuerySchema,
  createPricingRuleRequestSchema,
  pricingPreviewRequestSchema,
  pricingPreviewResponseSchema,
  pricingRulePageSchema,
  pricingRuleSchema,
  updatePricingRuleRequestSchema,
} from "@hotel-booking/contracts";

export class AdminPricingRuleListQueryDto extends createZodDto(adminPricingRuleListQuerySchema) {}

export class CreatePricingRuleDto extends createZodDto(createPricingRuleRequestSchema) {}

export class UpdatePricingRuleDto extends createZodDto(updatePricingRuleRequestSchema) {}

export class PricingPreviewDto extends createZodDto(pricingPreviewRequestSchema) {}

export class PricingRuleDto extends createZodDto(pricingRuleSchema) {}

export class PricingRulePageDto extends createZodDto(pricingRulePageSchema) {}

export class PricingPreviewResponseDto extends createZodDto(pricingPreviewResponseSchema) {}
