import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle, Loader2, XCircle } from "lucide-react";
import { opaqueTokenSchema } from "@hotel-booking/contracts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@hotel-booking/ui";
import { apiErrorMessage } from "@hotel-booking/api-client";
import * as authApi from "@/features/auth/api";
import { useToast } from "@/shared/context/ToastContext";

type VerificationState = {
  status: "loading" | "success" | "error";
  message: string;
};

const VerifyEmail = () => {
  const { showToast } = useToast();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const tokenIsValid = opaqueTokenSchema.safeParse(token).success;
  const attemptedToken = useRef<string | null>(null);
  const [state, setState] = useState<VerificationState>(() =>
    tokenIsValid
      ? { status: "loading", message: "Verifying your email address…" }
      : {
          status: "error",
          message: "This verification link is incomplete or malformed.",
        },
  );

  useEffect(() => {
    if (!tokenIsValid) return;
    if (attemptedToken.current === token) return;
    attemptedToken.current = token;

    let cancelled = false;
    authApi
      .verifyEmail(token)
      .then((response) => {
        if (cancelled) return;
        setState({ status: "success", message: response.message });
        showToast({
          title: "Email verified",
          description: response.message,
          type: "SUCCESS",
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = apiErrorMessage(error, "The verification link may be invalid or expired.");
        setState({ status: "error", message });
        showToast({
          title: "Could not verify email",
          description: message,
          type: "ERROR",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [token, tokenIsValid, showToast]);

  return (
    <div className="flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-xl w-full">
        <Card className="border-0 shadow-2xl bg-white/95">
          <CardHeader className="text-center">
            <CardTitle className="text-lg md:text-2xl font-medium text-gray-700">
              {state.status === "success"
                ? "Email verified"
                : state.status === "loading"
                  ? "Verifying your email"
                  : "Verification failed"}
            </CardTitle>
            <CardDescription className="mt-0 text-gray-600">{state.message}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-center gap-4 text-center">
            {state.status === "loading" ? (
              <Loader2 className="h-10 w-10 animate-spin text-primary-600" aria-hidden="true" />
            ) : state.status === "success" ? (
              <CheckCircle className="h-10 w-10 text-green-600" aria-hidden="true" />
            ) : (
              <XCircle className="h-10 w-10 text-red-600" aria-hidden="true" />
            )}
            <Link
              to="/sign-in"
              className="inline-flex items-center gap-2 text-sm font-medium text-primary-600 hover:text-primary-700"
            >
              <ArrowLeft className="h-4 w-4" />
              Continue to sign in
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default VerifyEmail;
