"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { CalendarPlus, Plus, Loader2 } from "lucide-react";
import { useShowSaved } from "@/hooks/use-show-saved";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PageHeader } from "@/components/page-header";
import { toast } from "sonner";
import {
  useCalendars,
  useCreateCalendar,
  useUpdateCalendar,
  useDeleteCalendar,
  usePeople,
} from "@/hooks";
import { isLocalCalendar } from "@/lib/local-calendars";
import type { Calendar } from "@/types/database";
import { CalendarSourceList } from "@/components/settings/calendar-source-list";
import { isUnread, SettingsLoadGate } from "@/components/settings/settings-load-gate";

// The same swatches as the ICS page, so a household's calendars share one set.
const PRESET_COLORS = [
  "#3b82f6",
  "#ec4899",
  "#a855f7",
  "#22c55e",
  "#f97316",
  "#06b6d4",
  "#eab308",
  "#ef4444",
  "#64748b",
];

interface FormState {
  name: string;
  color: string;
  person_id: string | null;
}

const emptyForm = (): FormState => ({
  name: "",
  color: PRESET_COLORS[0],
  person_id: null,
});

/**
 * Calendars that live only in Tiedenwerk.
 *
 * Every event belongs to a calendar, and the only calendars a household could
 * get were ones it connected: Google, CalDAV or an ICS feed. Without any of
 * those the calendar page said "No calendars yet" and the event editor would
 * not save. A local calendar is just a row with no source, which the event
 * editor and every sync path already handle.
 */
export default function LocalCalendarsSettingsPage() {
  const t = useTranslations("settings.localCalendars");
  const tCommon = useTranslations("common");

  const calendarsQuery = useCalendars();
  const { data: allCalendars = [] } = calendarsQuery;
  const { data: people = [] } = usePeople();
  const showSaved = useShowSaved();
  const createCalendar = useCreateCalendar();
  const updateCalendar = useUpdateCalendar();
  const deleteCalendar = useDeleteCalendar();

  const localCalendars = useMemo(() => allCalendars.filter(isLocalCalendar), [allCalendars]);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Calendar | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());

  const isSaving = createCalendar.isPending || updateCalendar.isPending;

  const openAddDialog = () => {
    setEditing(null);
    setForm(emptyForm());
    setDialogOpen(true);
  };

  const openEditDialog = (cal: Calendar) => {
    setEditing(cal);
    setForm({ name: cal.name, color: cal.color, person_id: cal.person_id });
    setDialogOpen(true);
  };

  const handleSave = () => {
    const name = form.name.trim();
    // A second Enter while the first save runs would create the calendar twice.
    if (!name || createCalendar.isPending || updateCalendar.isPending) return;
    const callbacks = (message: string) => ({
      onSuccess: (calendar: Calendar) => {
        showSaved(calendar.id, message);
        setDialogOpen(false);
      },
      onError: () => {
        toast.error(t("toastError"));
      },
    });

    if (editing) {
      updateCalendar.mutate(
        { id: editing.id, name, color: form.color, person_id: form.person_id },
        callbacks(t("toastUpdated")),
      );
    } else {
      createCalendar.mutate(
        { name, color: form.color, person_id: form.person_id },
        callbacks(t("toastAdded")),
      );
    }
  };

  const handleDelete = (calId: string) => {
    deleteCalendar.mutate(calId, {
      onSuccess: () => {
        toast.success(t("toastDeleted"));
      },
      onError: () => {
        toast.error(t("toastError"));
      },
    });
  };

  const personName = (id: string | null) => people.find((p) => p.id === id)?.name ?? null;

  return (
    <main
      id="main-content"
      className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset"
    >
      <div className="relative z-10 max-w-2xl mx-auto flex flex-col gap-6">
        <PageHeader
          icon={CalendarPlus}
          title={t("title")}
          subtitle={t("subtitle")}
          actions={
            <Button onClick={openAddDialog} size="sm" className="min-h-11">
              <Plus className="size-4 mr-2" />
              {t("addButton")}
            </Button>
          }
        />

        {isUnread(calendarsQuery) ? (
          <SettingsLoadGate queries={[calendarsQuery]} />
        ) : (
          <CalendarSourceList
            t={t}
            icon={CalendarPlus}
            calendars={localCalendars}
            onAdd={openAddDialog}
            onEdit={openEditDialog}
            onDelete={handleDelete}
            badges={(cal) =>
              personName(cal.person_id) && (
                <Badge variant="secondary" className="text-xs shrink-0">
                  {personName(cal.person_id)}
                </Badge>
              )
            }
            details={() => <p className="text-xs text-muted-foreground mt-0.5">{t("onlyInTiedenwerk")}</p>}
          />
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? t("dialogEditTitle") : t("dialogAddTitle")}</DialogTitle>
          </DialogHeader>

          <div className="grid gap-5 py-2">
            <div className="grid gap-1.5">
              <Label htmlFor="local-calendar-name">{t("nameLabel")}</Label>
              <Input
                id="local-calendar-name"
                value={form.name}
                placeholder={t("namePlaceholder")}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSave();
                }}
              />
            </div>

            <div className="grid gap-1.5">
              <Label>{t("colorLabel")}</Label>
              <div className="flex flex-wrap gap-2">
                {PRESET_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, color: c }))}
                    className="size-10 rounded-full ring-offset-2 ring-offset-background transition-all"
                    style={{
                      backgroundColor: c,
                      outline: form.color === c ? `3px solid ${c}` : "3px solid transparent",
                    }}
                    aria-label={c}
                    aria-pressed={form.color === c}
                  />
                ))}
                <input
                  type="color"
                  value={form.color}
                  onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))}
                  className="size-10 rounded-full border border-border cursor-pointer bg-transparent p-0"
                  title={t("customColorTitle")}
                  aria-label={t("customColorTitle")}
                />
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="local-calendar-person">{t("personLabel")}</Label>
              <Select
                value={form.person_id ?? "none"}
                onValueChange={(v) => setForm((f) => ({ ...f, person_id: v === "none" ? null : v }))}
              >
                <SelectTrigger id="local-calendar-person">
                  <SelectValue placeholder={t("personPlaceholder")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("personPlaceholder")}</SelectItem>
                  {people.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              {tCommon("cancel")}
            </Button>
            <Button onClick={handleSave} disabled={!form.name.trim() || isSaving}>
              {isSaving && <Loader2 className="size-4 mr-2 animate-spin" />}
              {editing ? t("saveButton") : t("addSubmitButton")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
