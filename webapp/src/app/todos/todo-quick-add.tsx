"use client";

import { motion } from "framer-motion";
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
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.08 }}
      className="mb-4"
    >
      <div className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/5 border border-border/30 focus-within:border-month-primary/50 focus-within:ring-1 focus-within:ring-month-primary/20 transition-all">
        <Plus className="size-4 text-muted-foreground shrink-0" />
        <input
          type="text"
          placeholder={t("quickAddPlaceholder")}
          value={quickAddTitle}
          onChange={(e) => setQuickAddTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleQuickAdd();
          }}
          className="flex-1 bg-transparent border-none outline-none text-sm placeholder:text-muted-foreground/60"
          aria-label={t("quickAddAria")}
        />
        {quickAddTitle.trim() && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-month-primary hover:text-month-primary"
            onClick={handleQuickAdd}
            disabled={createTodo.isPending}
          >
            {createTodo.isPending ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              t("quickAddSubmit")
            )}
          </Button>
        )}
      </div>
    </motion.div>
  );
}
