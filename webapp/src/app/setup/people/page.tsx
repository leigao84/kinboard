"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Users, Plus, Trash2 } from "lucide-react";
import { ErrorState } from "@/components/error-state";
import { WizardHeading } from "@/components/setup/wizard-heading";
import { WizardProgress } from "@/components/setup/wizard-progress";
import { WizardStepFooter } from "@/components/setup/wizard-step-footer";
import { PersonColorPicker } from "@/components/person-color-picker";
import { PersonAvatar } from "@/components/person-avatar";
import { PERSON_COLORS } from "@/lib/person-color";
import { toast } from "sonner";
import { useCreatePerson, usePeople } from "@/hooks/use-queries";
import { safeRandomUUID } from "@/lib/uuid";
import { personRoleLabel } from "@/lib/person-role";
import { saveDraftsOnce } from "@/lib/setup-people-save";

interface Draft {
  id: string;
  name: string;
  color: string;
  isChild: boolean;
  birthDate: string;
}

function makeDraft(seed: number): Draft {
  return {
    id: safeRandomUUID(),
    name: "",
    color: PERSON_COLORS[seed % PERSON_COLORS.length].hex,
    isChild: false,
    birthDate: "",
  };
}

export default function SetupPeoplePage() {
  const t = useTranslations("setup.people");
  const tRole = (isChild: boolean, birthDate: string) =>
    personRoleLabel(isChild, birthDate || null, {
      parent: t("roleParent"),
      child: t("roleChild"),
      years: (n) => t("ageYears", { count: n }),
    });
  const createPerson = useCreatePerson();
  // Who the family has already, from an earlier visit to this step or from
  // Settings: listed, so nobody is added a second time.
  const { data: people, isLoading, isError, refetch } = usePeople();
  const already = people ?? [];
  // Not known who is there: no row to fill in, or someone is added twice.
  const notLoaded = isError && !people;
  const [firstDraft] = useState(() => makeDraft(0));
  // Null until something is changed here: one empty row for a family with
  // nobody yet, none for one that has people.
  const [edited, setEdited] = useState<Draft[] | null>(null);
  const drafts = edited ?? (isLoading || notLoaded || already.length > 0 ? [] : [firstDraft]);
  const setDrafts = (change: (ds: Draft[]) => Draft[]) => setEdited((ds) => change(ds ?? drafts));
  const canRemove = drafts.length > 1 || already.length > 0;
  const [saving, setSaving] = useState(false);
  // Drafts already created, so pressing Continue again after a partial
  // failure sends only the ones that did not make it.
  const saved = useRef<ReadonlySet<string>>(new Set());

  const updateDraft = (id: string, patch: Partial<Draft>) => {
    setDrafts((ds) => ds.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const addRow = () => setDrafts((ds) => [...ds, makeDraft(already.length + ds.length)]);
  const removeRow = (id: string) =>
    setDrafts((ds) => (canRemove ? ds.filter((d) => d.id !== id) : ds));

  const handleSave = async () => {
    const valid = drafts.filter((d) => d.name.trim().length > 0);
    if (valid.length === 0) return; // nothing to save; the WizardStepFooter's Skip handles the no-data path
    setSaving(true);
    try {
      const round = await saveDraftsOnce(valid, saved.current, (d) =>
        createPerson.mutateAsync({
          name: d.name.trim(),
          color: d.color,
          is_child: d.isChild,
          birth_date: d.birthDate || null,
        }),
      );
      saved.current = round.saved;
      // Whoever was saved is in the list above now.
      setDrafts((ds) => ds.filter((d) => !round.saved.has(d.id)));
      if (round.errors.length > 0) throw round.errors[0];
    } catch (err) {
      console.error("setup/people: save failed:", err);
      toast.error(t("saveError"));
      // Re-throw so WizardStepFooter knows not to navigate forward;
      // user stays on this step to retry.
      throw err;
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <WizardProgress current="people" />
      <Card>
        <CardContent className="p-4 sm:p-6 md:p-8">
          <WizardHeading icon={Users} title={t("title")} description={t("description")} />

          {notLoaded && (
            <ErrorState message={t("loadFailed")} onRetry={() => void refetch()} className="mb-4 py-6" />
          )}

          {already.length > 0 && (
            <div className="mb-4" data-testid="setup-people-already">
              <h2 className="mb-2 text-sm font-medium text-muted-foreground">{t("alreadyHeading")}</h2>
              <ul className="flex flex-col gap-2">
                {already.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 rounded-2xl border border-border p-3">
                    <PersonAvatar name={p.name} color={p.color} avatarUrl={p.avatar_url} size={36} />
                    <div className="min-w-0">
                      <p className="font-medium [overflow-wrap:anywhere]">{p.name}</p>
                      <p className="text-xs text-muted-foreground">{tRole(p.is_child === true, p.birth_date ?? "")}</p>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">{t("alreadyHint")}</p>
            </div>
          )}

          <div className="flex flex-col gap-3">
            {drafts.map((d) => (
              <div
                key={d.id}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-3 rounded-2xl border border-border bg-secondary/25 p-3 md:p-4"
              >
                <PersonAvatar name={d.name || "?"} color={d.color} size={44} />
                <div className={canRemove ? "min-w-0" : "col-span-2 min-w-0"}>
                  <Input
                    aria-label={t("namePlaceholder")}
                    placeholder={t("namePlaceholder")}
                    value={d.name}
                    onChange={(e) => updateDraft(d.id, { name: e.target.value })}
                  />
                  {d.name && (
                    <p className="text-xs text-muted-foreground">
                      {tRole(d.isChild, d.birthDate)}
                    </p>
                  )}
                </div>
                {canRemove && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    onClick={() => removeRow(d.id)}
                    aria-label={t("remove")}
                  >
                    <Trash2 className="size-4" strokeWidth={1.75} />
                  </Button>
                )}
                <div className="col-span-full space-y-3">
                  <div className="grid items-end gap-2 sm:grid-cols-[auto_1fr] sm:gap-5">
                    <div className="flex min-h-11 items-center gap-2">
                      <Switch
                        aria-label={t("isChildAria", { name: d.name || "" })}
                        id={`is-child-${d.id}`}
                        checked={d.isChild}
                        onCheckedChange={(v) => updateDraft(d.id, { isChild: v })}
                      />
                      <Label htmlFor={`is-child-${d.id}`} className="text-sm cursor-pointer">
                        {t("isChildLabel")}
                      </Label>
                    </div>
                    <div className="grid min-w-0 gap-1.5">
                      <Label htmlFor={`birth-date-${d.id}`}>{t("birthDateLabel")}</Label>
                      <Input
                        id={`birth-date-${d.id}`}
                        type="date"
                        value={d.birthDate}
                        onChange={(e) => updateDraft(d.id, { birthDate: e.target.value })}
                        className="min-w-0 max-w-full"
                      />
                    </div>
                  </div>
                  <PersonColorPicker
                    className="gap-3 px-1 py-1 [&_button]:size-8"
                    value={d.color}
                    onChange={(hex) => updateDraft(d.id, { color: hex })}
                  />
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={addRow}
            disabled={isLoading || notLoaded}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-primary/40 py-3.5 text-sm font-medium text-primary transition-colors hover:bg-primary/[0.06] disabled:pointer-events-none disabled:opacity-50"
          >
            <Plus className="size-5" strokeWidth={1.75} />
            {t("addAnother")}
          </button>
        </CardContent>
      </Card>

      <WizardStepFooter
        step="people"
        onNextClick={handleSave}
        disabled={saving}
      />
    </>
  );
}
