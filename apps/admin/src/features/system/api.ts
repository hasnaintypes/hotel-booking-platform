import apiClient from "@hotel-booking/api-client";
import type {
  DeadLetterActionResult,
  DeadLetterList,
  JobQueueMetrics,
  SystemHealth,
} from "@hotel-booking/contracts";

export const fetchSystemHealth = async (): Promise<SystemHealth> => {
  const response = await apiClient.get("/api/v1/admin/system/health");
  return response.data;
};

export const fetchJobMetrics = async (): Promise<JobQueueMetrics> => {
  const response = await apiClient.get("/api/v1/admin/system/jobs");
  return response.data;
};

export const fetchDeadLetters = async (): Promise<DeadLetterList> => {
  const response = await apiClient.get("/api/v1/admin/system/dead-letter");
  return response.data;
};

export const retryDeadLetter = async (
  queue: string,
  id: string,
): Promise<DeadLetterActionResult> => {
  const response = await apiClient.post(
    `/api/v1/admin/system/dead-letter/${encodeURIComponent(queue)}/${id}/retry`,
  );
  return response.data;
};

export const discardDeadLetter = async (
  queue: string,
  id: string,
  reason: string,
): Promise<DeadLetterActionResult> => {
  const response = await apiClient.delete(
    `/api/v1/admin/system/dead-letter/${encodeURIComponent(queue)}/${id}`,
    { data: { reason } },
  );
  return response.data;
};
