"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Plus, type LucideIcon } from "lucide-react";
import { TYPE } from "@/components/type-scale";
import { BusyIcon } from "@/components/busy-icon";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  /** One sentence: what will be here. */
  description: string;
  /**
   * The one filled button, which makes exactly what is missing. `calm` is for
   * a state that is no gap: everything done, or something to try again.
   */
  action?: {
    label: string;
    onClick: () => void;
    calm?: boolean;
    disabled?: boolean;
    loading?: boolean;
  };
  /** Nothing found: the same calm "Reset filters" on every page. */
  onReset?: () => void;
  children?: ReactNode;
  className?: string;
}

/** A page or list with nothing on it, the same everywhere: a symbol, a sentence, a button. */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  onReset,
  children,
  className,
}: EmptyStateProps) {
  const t = useTranslations("common");
  return (
    <div
      data-testid="empty-state"
      className={cn(
        "flex flex-col items-center justify-center min-w-0 gap-3 rounded-2xl border border-border/70 bg-card/70 px-4 py-8 text-center [overflow-wrap:anywhere] sm:px-6 sm:py-12",
        className
      )}
    >
      <span className="rounded-2xl bg-month-primary/10 p-3 text-primary ring-1 ring-inset ring-month-primary/10">
        <Icon className="size-6" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <div className="max-w-full space-y-1.5">
        <p className={cn(TYPE.section, "text-balance")}>{title}</p>
        <p className={cn(TYPE.meta, "mx-auto max-w-[42ch] text-pretty leading-relaxed")}>{description}</p>
      </div>
      {action && (
        <Button
          variant={action.calm ? "outline" : "default"}
          onClick={action.onClick}
          disabled={action.disabled || action.loading}
          aria-busy={action.loading || undefined}
          className="mt-1 h-auto min-h-11 max-w-full whitespace-normal"
        >
          {!action.calm && <BusyIcon busy={action.loading} icon={Plus} className="size-4" strokeWidth={1.75} />}
          {action.calm && action.loading && <Loader2 className="size-4 animate-spin" strokeWidth={1.75} aria-hidden="true" />}
          <span className="min-w-0">{action.label}</span>
        </Button>
      )}
      {onReset && (
        <Button variant="outline" onClick={onReset} className="mt-1 h-auto min-h-11 max-w-full whitespace-normal">
          {t("resetFilters")}
        </Button>
      )}
      {children}
    </div>
  );
}
