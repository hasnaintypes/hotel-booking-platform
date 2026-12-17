import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiErrorMessage } from "@hotel-booking/api-client";
import { Button } from "@hotel-booking/ui";
import { invalidateAdminCatalogs } from "@/shared/lib/query-invalidation";
import { revokeUserSessions } from "../api";

const RevokeSessionsButton = ({ userId, email }: { userId: string; email: string }) => {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);

  const mutation = useMutation({
    mutationFn: () => revokeUserSessions(userId),
    onSuccess: async (data) => {
      const count =
        data.revoked === 1 ? "1 session signed out." : `${data.revoked} sessions signed out.`;
      toast.success("Sessions revoked", { description: count });
      setConfirming(false);
      await invalidateAdminCatalogs(queryClient);
    },
    onError: (error) => {
      toast.error("Failed to revoke sessions", {
        description: apiErrorMessage(error, "Please try again in a moment."),
      });
    },
  });

  if (!confirming) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="border-red-300 text-red-700 hover:bg-red-50"
        aria-label={`Revoke sessions for ${email}`}
        onClick={() => setConfirming(true)}
      >
        Revoke sessions
      </Button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-2">
      <span className="text-xs text-red-800">Sign this account out everywhere?</span>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate()}
      >
        {mutation.isPending ? "Revoking…" : "Confirm revoke"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={mutation.isPending}
        onClick={() => setConfirming(false)}
      >
        Keep sessions
      </Button>
    </div>
  );
};

export default RevokeSessionsButton;
