import { useForm } from "react-hook-form";
import { useMutation } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Lock, Sparkles } from "lucide-react";
import { opaqueTokenSchema, resetPasswordRequestSchema } from "@hotel-booking/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  StaggerItem,
} from "@hotel-booking/ui";
import { apiErrorMessage } from "@hotel-booking/api-client";
import * as authApi from "@/features/auth/api";
import { useToast } from "@/shared/context/ToastContext";

type ResetPasswordFormData = {
  password: string;
  confirmPassword: string;
};

const ResetPassword = () => {
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const tokenIsValid = opaqueTokenSchema.safeParse(token).success;

  const {
    register,
    setError,
    handleSubmit,
    formState: { errors },
  } = useForm<ResetPasswordFormData>();

  const mutation = useMutation({
    mutationFn: authApi.resetPassword,
    onSuccess: (response) => {
      showToast({
        title: "Password reset",
        description: response.message,
        type: "SUCCESS",
      });
      navigate("/sign-in", { replace: true });
    },
    onError: (error: Error) => {
      showToast({
        title: "Could not reset password",
        description: apiErrorMessage(error, "The reset link may have expired."),
        type: "ERROR",
      });
    },
  });

  const onSubmit = handleSubmit((data) => {
    const parsed = resetPasswordRequestSchema.safeParse({ token, password: data.password });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === "password") {
          setError("password", { message: issue.message });
        } else if (field === "token") {
          setError("confirmPassword", { message: "This reset link is invalid." });
        }
      }
      return;
    }
    if (data.password !== data.confirmPassword) {
      setError("confirmPassword", { message: "Passwords do not match" });
      return;
    }
    mutation.mutate(parsed.data);
  });

  if (!tokenIsValid) {
    return (
      <div className="flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-xl w-full">
          <Card className="border-0 shadow-2xl bg-white/95">
            <CardHeader className="text-center">
              <CardTitle className="text-lg md:text-2xl font-medium text-gray-700">
                Invalid reset link
              </CardTitle>
              <CardDescription className="mt-0 text-gray-600">
                This password reset link is incomplete or malformed. Request a new one to continue.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col items-center gap-3">
              <Link
                to="/forgot-password"
                className="text-sm font-medium text-primary-600 hover:text-primary-700"
              >
                Request a new link
              </Link>
              <Link
                to="/sign-in"
                className="inline-flex items-center gap-2 text-sm font-medium text-primary-600 hover:text-primary-700"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to sign in
              </Link>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-xl w-full space-y-8">
        <StaggerItem index={0}>
          <Card className="relative overflow-hidden border-0 shadow-2xl bg-white/95 backdrop-blur-sm">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-primary-500 to-primary-600"></div>
            <CardHeader className="space-y-0 text-center relative z-10 pb-6">
              <CardTitle className="text-lg md:text-2xl font-medium text-gray-700">
                Choose a new password
              </CardTitle>
              <CardDescription className="mt-0 text-gray-600">
                Use at least 10 characters and avoid common passwords such as “password123”.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <form className="space-y-6" onSubmit={onSubmit} noValidate>
                <div className="space-y-2">
                  <Label htmlFor="password" className="text-sm font-medium text-gray-700">
                    New Password
                  </Label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none z-10">
                      <Lock className="h-4 w-4 text-gray-600" />
                    </div>
                    <Input
                      id="password"
                      type="password"
                      autoComplete="new-password"
                      className="pl-10 pr-3 py-3 border border-gray-300 rounded-xl text-gray-700 placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-0 focus:border-primary-500 transition-all duration-200 bg-white/80 backdrop-blur-sm"
                      placeholder="Enter a new password"
                      {...register("password")}
                    />
                  </div>
                  {errors.password && (
                    <div className="flex items-center mt-1">
                      <Badge variant="outline" className="text-red-500 border-red-200 bg-red-50">
                        <Sparkles className="w-4 h-4 mr-1" />
                        {errors.password.message}
                      </Badge>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="confirmPassword" className="text-sm font-medium text-gray-700">
                    Confirm New Password
                  </Label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none z-10">
                      <Lock className="h-4 w-4 text-gray-600" />
                    </div>
                    <Input
                      id="confirmPassword"
                      type="password"
                      autoComplete="new-password"
                      className="pl-10 pr-3 py-3 border border-gray-300 rounded-xl text-gray-700 placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-0 focus:border-primary-500 transition-all duration-200 bg-white/80 backdrop-blur-sm"
                      placeholder="Repeat the new password"
                      {...register("confirmPassword")}
                    />
                  </div>
                  {errors.confirmPassword && (
                    <div className="flex items-center mt-1">
                      <Badge variant="outline" className="text-red-500 border-red-200 bg-red-50">
                        <Sparkles className="w-4 h-4 mr-1" />
                        {errors.confirmPassword.message}
                      </Badge>
                    </div>
                  )}
                </div>

                <Button
                  type="submit"
                  disabled={mutation.isPending}
                  className="w-full py-3 px-4 rounded-xl text-white bg-gradient-to-r from-primary-600 to-primary-700 hover:from-primary-700 hover:to-primary-800 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed shadow-xl"
                >
                  {mutation.isPending ? "Resetting..." : "Reset password"}
                </Button>

                <div className="text-center">
                  <Link
                    to="/sign-in"
                    className="inline-flex items-center gap-2 text-sm font-medium text-primary-600 hover:text-primary-700"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    Back to sign in
                  </Link>
                </div>
              </form>
            </CardContent>
          </Card>
        </StaggerItem>
      </div>
    </div>
  );
};

export default ResetPassword;
