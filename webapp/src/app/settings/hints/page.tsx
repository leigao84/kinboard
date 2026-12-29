"use client";

import { Lightbulb } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { useState } from "react";
import { SettingsListFilter } from "@/components/settings/settings-list-filter";
import { PageHeader } from "@/components/page-header";
import { useContextRules, useSetRuleConfig, useSetRuleEnabled } from "@/hooks/use-attention";
import { useTimeFormat } from "@/hooks/use-time-format";
import { ruleEnabled } from "@/lib/attention/engine";
import { RULES } from "@/lib/attention/rules";
import type { Rule, RuleSetting } from "@/lib/attention/types";
import { SettingsLoadGate } from "@/components/settings/settings-load-gate";

/**
 * The choices a setting offers: its hours, a level in steps of 5, or the minutes or days it names. A stored
 * value that is not among them (written elsewhere, or under an older range)
 * is offered too, in order, so the select shows what the rule acts on
 * rather than an empty field.
 */
function choices(setting: RuleSetting, current: number): number[] {
  const step = setting.step ?? (setting.kind === "percent" ? 5 : 1);
  const out: number[] = [];
  for (let v = setting.min; v <= setting.max; v += step) out.push(v);
  if (!out.includes(current)) out.push(current);
  return out.sort((a, b) => a - b);
}

/** The rule's settings as saved, each falling back to the rule's default. */
function settingValues(rule: Rule, saved: Record<string, unknown> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const setting of rule.settings ?? []) {
    const value = saved?.[setting.key] ?? rule.defaultConfig?.[setting.key];
    out[setting.key] = typeof value === "number" && Number.isFinite(value) ? value : setting.min;
  }
  return out;
}

/**
 * Which hints the board is allowed to give.
 *
 * This page exists because turning a hint off from the hint itself — which the
 * plan requires, and which is the right place to do it — is otherwise a
 * **one-way door**. The moment it is switched off the hint stops appearing, so
 * the only control that could bring it back has gone with it. A family that
 * dismissed something in a hurry could never undo it.
 *
 * The rules are listed from the shipped set rather than from the database, so
 * a rule a family has never touched still appears, as it ships: on, or off for
 * a rule with `defaultEnabled: false`. Absence of a row means that default,
 * and a list built from the rows would show nothing at all to the family that
 * has never opened this page.
 */
export default function HintsSettingsPage() {
  const t = useTranslations("settings.hints");
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const rulesQuery = useContextRules();
  const { data: rules } = rulesQuery;
  const setEnabled = useSetRuleEnabled();
  const setConfig = useSetRuleConfig();
  const format = useFormatter();
  const { formatHourLabel } = useTimeFormat();

  const rulesToShow = RULES.map(rule => ({
    rule,
    title: t.has(`rules.${rule.id}.title`) ? t(`rules.${rule.id}.title`) : rule.title,
    description: t.has(`rules.${rule.id}.description`) ? t(`rules.${rule.id}.description`) : rule.description,
  })).filter(({ rule, title, description }) =>
    [rule.id, title, description].some(text => text.toLowerCase().includes(term)),
  );

  const rows = new Map((rules ?? []).map((r) => [r.rule_id, r]));

  return (
    // The same shell every other settings page uses. Without it this page had
    // no top padding, so the title touched the viewport edge and the subtitle
    // was cut off; the cards ran the full width of a
    // desktop panel instead of the centred column, and the last rule row
    // disappeared under the navigation bar. 25 of the 28 settings pages
    // already open exactly like this — the page was simply missing it.
    <main
      id="main-content"
      className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset"
    >
      <div className="relative z-10 max-w-2xl mx-auto space-y-6">
        <PageHeader
          icon={Lightbulb}
          title={t("title")}
          subtitle={t("description")}
        />

        <SettingsListFilter value={query} onChange={setQuery} empty={!rulesToShow.length} />
        <SettingsLoadGate queries={[rulesQuery]}>
          <Card className="gap-0 divide-y divide-border/60 py-0 empty:hidden">
            {rulesToShow.map(({ rule, title, description }) => {
              const row = rows.get(rule.id);
              const isOn = ruleEnabled(rule, row && { enabled: row.enabled !== false });
              const values = settingValues(rule, row?.config);
              return (
                <div key={rule.id} className="p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <label className="cursor-pointer font-medium" htmlFor={`rule-${rule.id}`}>{title}</label>
                      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
                      <code className="mt-1 block text-xs text-muted-foreground">{rule.id}</code>
                    </div>
                    <Switch
                      checked={isOn}
                      id={`rule-${rule.id}`}
                      aria-label={title}
                      className="hit-44 mt-1"
                      onCheckedChange={(next) =>
                        setEnabled.mutate({ ruleId: rule.id, enabled: next })
                      }
                    />
                  </div>
                  {rule.settings && rule.settings.length > 0 && (
                    // Changeable while the rule is off, so a family can set it up
                    // before switching it on. The save writes `enabled` as it is
                    // (useSetRuleConfig): choosing an hour never switches it on.
                    <div className="mt-3 grid gap-3 rounded-xl bg-muted/40 p-3 sm:grid-cols-2">
                      {rule.settings.map((setting) => {
                        const id = `hint-${rule.id}-${setting.key}`;
                        const current = values[setting.key];
                        return (
                          <label key={setting.key} htmlFor={id} className="flex min-w-0 flex-col gap-1.5 text-sm">
                            <span className="text-muted-foreground">{t(`rules.${rule.id}.${setting.key}`)}</span>
                            <select
                              id={id}
                              name={`${rule.id}.${setting.key}`}
                              className="min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-2"
                              value={String(current)}
                              onChange={(e) =>
                                setConfig.mutate({
                                  ruleId: rule.id,
                                  enabled: isOn,
                                  config: { ...(row?.config ?? {}), ...values, [setting.key]: Number(e.target.value) },
                                })
                              }
                            >
                              {choices(setting, current).map((v) => (
                                <option key={v} value={String(v)}>
                                  {setting.kind === "hour"
                                    ? formatHourLabel(v)
                                    : setting.kind === "minutes"
                                      ? format.number(v, { style: "unit", unit: "minute" })
                                      : setting.kind === "days"
                                        ? format.number(v, { style: "unit", unit: "day", unitDisplay: "long" })
                                        : format.number(v / 100, { style: "percent" })}
                                </option>
                              ))}
                            </select>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </Card>
        </SettingsLoadGate>
      </div>
    </main>
  );
}
