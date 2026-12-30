"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Puzzle } from "lucide-react";
import { useState } from "react";
import { SettingsListFilter } from "@/components/settings/settings-list-filter";
import { SettingsLoadGate } from "@/components/settings/settings-load-gate";
import { PageHeader } from "@/components/page-header";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { PLUGINS } from "@/plugins/registry";
import type { SurfacePlugin } from "@/plugins/types";
import { useEnabledPlugins, useUpdateEnabledPlugins, isPluginEnabled } from "@/hooks/use-enabled-plugins";
import type { EnabledPluginsMap } from "@/hooks/use-enabled-plugins";

export default function PluginsSettingsPage() {
  const t = useTranslations("settings.plugins");
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const saved = useEnabledPlugins();
  const enabled = saved.data ?? ({} as EnabledPluginsMap);
  const update = useUpdateEnabledPlugins();

  const visiblePlugins = PLUGINS.filter(p =>
    [p.id, t(`label.${p.id}` as never), t(`description.${p.id}` as never)]
      .some(text => text.toLowerCase().includes(term)),
  );

  function isEnabled(p: SurfacePlugin): boolean {
    return isPluginEnabled(enabled, p.id, p.defaultEnabled ?? true);
  }

  async function toggle(id: string, next: boolean) {
    try {
      await update.mutateAsync({
        key: "enabled_plugins",
        value: { ...enabled, [id]: next },
      });
    } catch {
      // The Switch snaps back to the saved value on its own; without a
      // toast that reads as the click not registering.
      toast.error(t("toggleFailed"));
    }
  }

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
      <div className="relative z-10 max-w-2xl mx-auto space-y-6">
        <PageHeader
          title={t("title")}
          icon={Puzzle}
        />

        <p className="text-sm text-muted-foreground">{t("intro")}</p>
        <SettingsListFilter value={query} onChange={setQuery} empty={!!PLUGINS.length && !visiblePlugins.length} />
        <SettingsLoadGate queries={[saved]}>
        <Card className={PLUGINS.length && !visiblePlugins.length ? "hidden" : "p-4 sm:px-5"}>

          {PLUGINS.length === 0 ? (
            <p className="text-muted-foreground">{t("noPlugins")}</p>
          ) : (
            <div className="divide-y divide-border/60">
              {visiblePlugins.map((p) => {
                const Icon = p.navItem.icon;
                const checked = isEnabled(p);
                return (
                  <div
                    key={p.id}
                    className="flex items-start justify-between gap-3 py-4 first:pt-0 last:pb-0"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${checked ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>
                        <Icon className="size-5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <Label className="cursor-pointer font-medium" htmlFor={`plugin-${p.id}`}>
                          {t(`label.${p.id}` as never)}
                        </Label>
                        <p className="text-sm text-muted-foreground mt-0.5">
                          {t(`description.${p.id}` as never)}
                        </p>
                      </div>
                    </div>
                    <Switch
                      // The name for a screen reader: htmlFor does not associate a <label>
                      // with a button, which is what Radix Switch renders. The visible
                      // Label above is decorative to assistive tech.
                      aria-label={t(`label.${p.id}` as never)}
                      id={`plugin-${p.id}`}
                      className="hit-44 mt-1"
                      checked={checked}
                      onCheckedChange={(v) => toggle(p.id, v)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </Card>
        </SettingsLoadGate>

        <p className="text-xs text-muted-foreground">{t("footnote")}</p>
      </div>
    </main>
  );
}
