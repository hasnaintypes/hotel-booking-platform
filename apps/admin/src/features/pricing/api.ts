import apiClient from "@hotel-booking/api-client";
import type {
  AdminPricingRuleListQuery,
  CreatePricingRuleRequest,
  CursorPage,
  PricingPreviewRequest,
  PricingPreviewResponse,
  PricingRule,
  UpdatePricingRuleRequest,
} from "@hotel-booking/contracts";

const BASE = "/api/v1/admin/pricing-rules";

export const fetchPricingRules = async (
  filters: AdminPricingRuleListQuery = {},
): Promise<CursorPage<PricingRule>> => {
  const response = await apiClient.get(BASE, {
    params: Object.fromEntries(
      Object.entries(filters).filter(([, value]) => value !== undefined && value !== ""),
    ),
  });
  return response.data;
};

export const fetchPricingRule = async (id: string): Promise<PricingRule> => {
  const response = await apiClient.get(`${BASE}/${id}`);
  return response.data;
};

export const createPricingRule = async (
  input: CreatePricingRuleRequest,
): Promise<PricingRule> => {
  const response = await apiClient.post(BASE, input);
  return response.data;
};

export const updatePricingRule = async (
  id: string,
  input: UpdatePricingRuleRequest,
): Promise<PricingRule> => {
  const response = await apiClient.patch(`${BASE}/${id}`, input);
  return response.data;
};

export const previewPricing = async (
  input: PricingPreviewRequest,
): Promise<PricingPreviewResponse> => {
  const response = await apiClient.post(`${BASE}/preview`, input);
  return response.data;
};
