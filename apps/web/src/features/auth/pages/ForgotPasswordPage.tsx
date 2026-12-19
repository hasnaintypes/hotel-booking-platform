import { useState } from "react";
import { useForm } from "react-hook-form";
import { useMutation } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowLeft, Mail, Sparkles } from "lucide-react";
import { FORGOT_PASSWORD_MESSAGE, forgotPasswordRequestSchema } from "@hotel-booking/contracts";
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

type ForgotPasswordFormData = {
  email: string;
};

const ForgotPassword = () => {
  const { showToast } = useToast();
  const [sent, setSent] = useState(false);
  const {
    register,
    setError,
    handleSubmit,
    formState: { errors },
  } = useForm<ForgotPasswordFormData>();

  const mutation = useMutation({
    mutationFn: authApi.requestPasswordReset,
    onSuccess: (response) => {
      setSent(true);
      showToast({
        title: "Check your email",
        description: response.message,
        type: "SUCCESS",
      });
    },
    onError: (error: Error) => {
      showToast({
        title: "Could not send reset email",
        description: apiErrorMessage(error, "Please try again in a moment."),
        type: "ERROR",
      });
    },
  });

  const onSubmit = handleSubmit((data) => {
    const parsed = forgotPasswordRequestSchema.safeParse(data);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "email") {
          setError("email", { message: issue.message });
        }
      }
      return;
    }
    mutation.mutate(parsed.data.email);
  });

  return (
    <div className="flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-xl w-full space-y-8">
        <StaggerItem index={0}>
          <Card className="relative overflow-hidden border-0 shadow-2xl bg-white/95 backdrop-blur-sm">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-primary-500 to-primary-600"></div>
            <CardHeader className="space-y-0 text-center relative z-10 pb-6">
              <CardTitle className="text-lg md:text-2xl font-medium text-gray-700">
                {sent ? "Check your email" : "Forgot your password?"}
              </CardTitle>
              <CardDescription className="mt-0 text-gray-600">
                {sent
                  ? FORGOT_PASSWORD_MESSAGE
                  : "Enter your email address and we will send you a reset link if it belongs to an account."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {sent ? (
                <div className="space-y-4 text-center">
                  <p className="text-sm text-gray-600">
                    The link expires shortly, so use it soon. Check your spam folder if it does not
                    arrive.
                  </p>
                  <Link
                    to="/sign-in"
                    className="inline-flex items-center gap-2 text-sm font-medium text-primary-600 hover:text-primary-700"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    Back to sign in
                  </Link>
                </div>
              ) : (
                <form className="space-y-6" onSubmit={onSubmit} noValidate>
                  <div className="space-y-2">
                    <Label htmlFor="email" className="text-sm font-medium text-gray-700">
                      Email Address
                    </Label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none z-10">
                        <Mail className="h-4 w-4 text-gray-600" />
                      </div>
                      <Input
                        id="email"
                        type="email"
                        autoComplete="email"
                        className="pl-10 pr-3 py-3 border border-gray-300 rounded-xl text-gray-700 placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-0 focus:border-primary-500 transition-all duration-200 bg-white/80 backdrop-blur-sm"
                        placeholder="Enter your email"
                        {...register("email")}
                      />
                    </div>
                    {errors.email && (
                      <div className="flex items-center mt-1">
                        <Badge variant="outline" className="text-red-500 border-red-200 bg-red-50">
                          <Sparkles className="w-4 h-4 mr-1" />
                          {errors.email.message}
                        </Badge>
                      </div>
                    )}
                  </div>

                  <Button
                    type="submit"
                    disabled={mutation.isPending}
                    className="w-full py-3 px-4 rounded-xl text-white bg-gradient-to-r from-primary-600 to-primary-700 hover:from-primary-700 hover:to-primary-800 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed shadow-xl"
                  >
                    {mutation.isPending ? "Sending..." : "Send reset link"}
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
              )}
            </CardContent>
          </Card>
        </StaggerItem>
      </div>
    </div>
  );
};

export default ForgotPassword;
