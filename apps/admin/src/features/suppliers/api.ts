import apiClient from "@hotel-booking/api-client";
import type {
  AdminSupplierListQuery,
  CreateSupplierRequest,
  CursorPage,
  RetireSupplierCredentialRequest,
  RotateSupplierCredentialRequest,
  Supplier,
  SupplierConfig,
  SupplierCredential,
  SupplierEnvironment,
  SupplierKillSwitchOverview,
  SupplierKillSwitchState,
  UpdateSupplierConfigRequest,
  UpdateSupplierKillSwitchRequest,
  UpdateSupplierRequest,
} from "@hotel-booking/contracts";

const BASE = "/api/v1/admin/suppliers";
const KILL_SWITCH_BASE = "/api/v1/admin/supplier-kill-switches";

export const fetchSuppliers = async (
  filters: AdminSupplierListQuery = {},
): Promise<CursorPage<Supplier>> => {
  const response = await apiClient.get(BASE, {
    params: Object.fromEntries(
      Object.entries(filters).filter(([, value]) => value !== undefined && value !== ""),
    ),
  });
  return response.data;
};

export const fetchSupplier = async (id: string): Promise<Supplier> => {
  const response = await apiClient.get(`${BASE}/${id}`);
  return response.data;
};

export const createSupplier = async (input: CreateSupplierRequest): Promise<Supplier> => {
  const response = await apiClient.post(BASE, input);
  return response.data;
};

export const updateSupplier = async (
  id: string,
  input: UpdateSupplierRequest,
): Promise<Supplier> => {
  const response = await apiClient.patch(`${BASE}/${id}`, input);
  return response.data;
};

export const updateSupplierConfig = async (
  id: string,
  environment: SupplierEnvironment,
  input: UpdateSupplierConfigRequest,
): Promise<SupplierConfig> => {
  const response = await apiClient.patch(
    `${BASE}/${id}/environments/${encodeURIComponent(environment)}`,
    input,
  );
  return response.data;
};

export const runSupplierHealthCheck = async (
  id: string,
  environment: SupplierEnvironment,
): Promise<SupplierConfig> => {
  const response = await apiClient.post(
    `${BASE}/${id}/environments/${encodeURIComponent(environment)}/health-check`,
  );
  return response.data;
};

export const rotateSupplierCredential = async (
  id: string,
  input: RotateSupplierCredentialRequest,
): Promise<SupplierCredential> => {
  const response = await apiClient.post(`${BASE}/${id}/credentials/rotate`, input);
  return response.data;
};

export const retireSupplierCredential = async (
  id: string,
  credentialId: string,
  input: RetireSupplierCredentialRequest = {},
): Promise<SupplierCredential> => {
  const response = await apiClient.post(`${BASE}/${id}/credentials/${credentialId}/retire`, input);
  return response.data;
};

export const fetchSupplierKillSwitches = async (): Promise<SupplierKillSwitchOverview> => {
  const response = await apiClient.get(KILL_SWITCH_BASE);
  return response.data;
};

export const updateGlobalSupplierKillSwitch = async (
  input: UpdateSupplierKillSwitchRequest,
): Promise<SupplierKillSwitchState> => {
  const response = await apiClient.patch(`${KILL_SWITCH_BASE}/global`, input);
  return response.data;
};

export const updateSupplierKillSwitch = async (
  supplierId: string,
  input: UpdateSupplierKillSwitchRequest,
): Promise<SupplierKillSwitchState> => {
  const response = await apiClient.patch(
    `${KILL_SWITCH_BASE}/suppliers/${encodeURIComponent(supplierId)}`,
    input,
  );
  return response.data;
};
