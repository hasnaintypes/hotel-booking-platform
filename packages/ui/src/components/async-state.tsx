import type { ReactNode } from "react";
import { AlertTriangle, Inbox, Loader2 } from "lucide-react";

import { Button } from "./button";
import { cn } from "../lib/utils";

export type LoadingStateProps = {
  message?: string;
  className?: string;
  /** Use inside a card or table cell instead of a full section. */
  compact?: boolean;
};

/** One loading presentation for every page so spinners and copy stay consistent. */
export function LoadingState({
  message = "Loading…",
  className,
  compact = false,
}: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex flex-col items-center justify-center gap-2 text-sm text-gray-600",
        compact ? "py-4" : "py-10",
        className,
      )}
    >
      <Loader2 className="h-5 w-5 animate-spin text-primary-600" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export type ErrorStateProps = {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
  compact?: boolean;
};

/** One error presentation, including an optional retry action for failed queries. */
export function ErrorState({
  message,
  onRetry,
  retryLabel = "Try again",
  className,
  compact = false,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-center text-sm text-red-800",
        compact && "py-3",
        className,
      )}
    >
      <AlertTriangle className="h-5 w-5 text-red-600" aria-hidden="true" />
      <p>{message}</p>
      {onRetry ? (
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
    </div>
  );
}

export type EmptyStateProps = {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
};

/** One empty-list presentation with an optional call to action. */
export function EmptyState({ title, description, icon, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn("flex flex-col items-center justify-center gap-2 py-10 text-center", className)}
    >
      <div className="text-gray-500" aria-hidden="true">
        {icon ?? <Inbox className="h-10 w-10" />}
      </div>
      <h3 className="text-base font-medium text-gray-700">{title}</h3>
      {description ? <p className="max-w-md text-sm text-gray-600">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
