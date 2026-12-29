"use client";

import { Plus, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { useCreateTodo } from "@/hooks";

/** The one-line add above the list: a title and Enter. */
export function TodoQuickAdd({
  quickAddTitle,
  setQuickAddTitle,
  handleQuickAdd,
  createTodo,
}: {
  quickAddTitle: string;
  setQuickAddTitle: (title: string) => void;
  handleQuickAdd: () => Promise<void>;
  createTodo: ReturnType<typeof useCreateTodo>;
}) {
  const t = useTranslations("todos");
  return (
    <div className="mb-4">
      <div className="quick-entry flex items-center gap-2 px-4 py-1 rounded-2xl bg-card border border-border elev-sm">
        <Plus className="size-5 text-primary shrink-0" />
        <input
          type="text"
          placeholder={t("quickAddPlaceholder")}
          value={quickAddTitle}
          onChange={(e) => setQuickAddTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleQuickAdd();
          }}
          className="min-w-0 h-11 flex-1 bg-transparent border-none outline-none text-base placeholder:text-muted-foreground"
          aria-label={t("quickAddAria")}
        />
        {quickAddTitle.trim() && (
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11 px-2 text-sm text-month-primary hover:text-month-primary"
            onClick={handleQuickAdd}
            disabled={createTodo.isPending}
          >
            {createTodo.isPending ? (
              // The word stays for the first half second, like an icon does (busy-icon.tsx).
              <span className="busy-icon">
                <span>{t("quickAddSubmit")}</span>
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              </span>
            ) : (
              t("quickAddSubmit")
            )}
          </Button>
        )}
      </div>
    </div>
  );
}
