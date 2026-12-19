import axiosInstance, { authSession, getApiBaseUrl } from "@hotel-booking/api-client";
import { queryClient } from "@hotel-booking/api-client";
import type {
  ForgotPasswordResponse,
  PublicUser,
  ResetPasswordRequest,
  ResetPasswordResponse,
  VerifyEmailResponse,
} from "@hotel-booking/contracts";
import { authKeys } from "@/shared/lib/query-keys";
import type { RegisterFormData, SignInFormData } from "./types";

export { getApiBaseUrl };

export const fetchCurrentUser = async (): Promise<PublicUser> => {
  const response = await axiosInstance.get("/api/v1/me");
  return response.data;
};

export const register = async (formData: RegisterFormData) => {
  const response = await axiosInstance.post("/api/v1/auth/register", formData);

  authSession.set();
  localStorage.setItem("user_email", formData.email);
  const name = [formData.firstName, formData.lastName].filter(Boolean).join(" ");
  if (name) localStorage.setItem("user_name", name);
  await queryClient.invalidateQueries({ queryKey: authKeys.currentUser() });

  return response.data;
};

export const signIn = async (formData: SignInFormData) => {
  const response = await axiosInstance.post("/api/v1/auth/login", formData);

  authSession.set();

  // Store display fields only; the opaque session token lives in the httpOnly cookie.
  if (response.data?.userId) {
    localStorage.setItem("user_id", response.data.userId);
  }
  if (response.data?.user) {
    const { email, firstName, lastName } = response.data.user;
    if (email) localStorage.setItem("user_email", email);
    const name = [firstName, lastName].filter(Boolean).join(" ") || email;
    if (name) localStorage.setItem("user_name", name);
  }

  // Refresh current-user cache so isLoggedIn flips without a full reload.
  try {
    await queryClient.invalidateQueries({ queryKey: authKeys.currentUser() });
  } catch {
    // Cookie stored — UI still works if the refresh races; do not spam console.
  }

  return response.data;
};

/** Clears local session state when the server session is invalid. */
export const clearAuthStorage = () => {
  authSession.clear();
  localStorage.removeItem("user_id");
  localStorage.removeItem("user_email");
  localStorage.removeItem("user_name");
  localStorage.removeItem("user_image");
};

export const signOut = async () => {
  const response = await axiosInstance.post("/api/v1/auth/logout");

  clearAuthStorage();

  return response.data;
};

export const requestPasswordReset = async (email: string): Promise<ForgotPasswordResponse> => {
  const response = await axiosInstance.post("/api/v1/auth/forgot-password", { email });
  return response.data;
};

export const resetPassword = async (
  request: ResetPasswordRequest,
): Promise<ResetPasswordResponse> => {
  const response = await axiosInstance.post("/api/v1/auth/reset-password", request);
  return response.data;
};

export const verifyEmail = async (token: string): Promise<VerifyEmailResponse> => {
  const response = await axiosInstance.post("/api/v1/auth/verify-email", { token });
  return response.data;
};

// Development utility to clear all browser storage
export const clearAllStorage = () => {
  localStorage.clear();
  authSession.clear();
  sessionStorage.clear();
  document.cookie.split(";").forEach((c) => {
    document.cookie = c
      .replace(/^ +/, "")
      .replace(/=.*/, "=;expires=" + new Date().toUTCString() + ";path=/");
  });
};
