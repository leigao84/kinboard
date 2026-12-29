"use client";

import { TYPE } from "@/components/type-scale";
import { useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { toast } from "sonner";
import { motion } from "framer-motion";
import { ArrowLeft, Battery, Check, Home, LineChart, Loader2, Monitor, Sun, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  useHomeAssistantStatus,
  useEnergyConfig,
  useSaveEnergyConfig,
  useHomeAssistantEntities,
} from "@/hooks";
import { useCurrency } from "@/hooks/use-currency";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { parsePrice } from "@/lib/tariff";
import { isEnergyConfigured } from "@/plugins/energy/live-power";
import { EnergyPage } from "@/plugins/energy/components/energy-page";
import { currencySymbol } from "@/plugins/energy/components/energy-figures";
import { ChartEntityEditor, EntitySelector } from "@/plugins/energy/components/energy-form-fields";
import type { EnergyConfig } from "@/types/home-assistant";
import type { EnergyDriver } from "./types";
import { isUnread, SettingsLoadGate } from "@/components/settings/settings-load-gate";

// The /energy page lives in plugins/energy/components/energy-page.tsx; this
// file is the /settings/energy form and the driver manifest.

type InvertSlot = "battery_power" | "grid_power";

/**
 * The config with one field set. An emptied field removes its key: the stored
 * config then reads exactly as one where it was never set (no price is no
 * price, not 0). A combined sensor taken away takes its Invert with it: a
 * flag left behind would flip whichever sensor is picked for the slot next.
 */
export function withField(prev: EnergyConfig, field: keyof EnergyConfig, value: string | number | boolean | undefined): EnergyConfig {
  const next = { ...prev } as Record<string, unknown>;
  if (value === "" || value === undefined) delete next[field];
  else next[field] = value;
  if ((field === "battery_power" || field === "grid_power") && next[field] === undefined && prev.invert) {
    const invert = { ...prev.invert };
    delete invert[field];
    if (Object.keys(invert).length === 0) delete next.invert;
    else next.invert = invert;
  }
  if (field === "home_consumption" && next.home_consumption === undefined) delete next.home_includes_wallbox;
  return next as EnergyConfig;
}


/** "Invert" under a combined sensor whose integration counts the other way round. */
function InvertSwitch({
  id,
  label,
  description,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange(on: boolean): void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-border/60 p-3">
      <div className="min-w-0">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} aria-label={`${label}: ${description}`} />
    </div>
  );
}

function EnergyConfigForm() {
  const t = useTranslations("settings.homeassistantEnergy");
  const settingsQuery = useHomeAssistantStatus();
  const { data: settings } = settingsQuery;
  const existingConfig = useEnergyConfig();
  const saveConfig = useSaveEnergyConfig();
  const { data: entities = [], isLoading: loadingEntities } = useHomeAssistantEntities(
    undefined,
    !!settings?.url
  );
  void loadingEntities;
  const intlLocale = useIntlLocale();
  const { currency: householdCurrency } = useCurrency();

  const [config, setConfig] = useState<EnergyConfig>({});
  // What is typed in the price fields, so "0," and an emptied field stay as typed.
  const [priceText, setPriceText] = useState<{ import: string; export: string }>({ import: "", export: "" });

  const [priceInvalid, setPriceInvalid] = useState<{ import: boolean; export: boolean }>({ import: false, export: false });

  // The form takes the saved configuration as it loads or changes, during
  // render (query data keeps its identity while unchanged).
  const [configSeen, setConfigSeen] = useState<EnergyConfig | undefined>(undefined);
  if (existingConfig !== configSeen) {
    setConfigSeen(existingConfig);
    if (existingConfig) {
      setConfig(existingConfig);
      setPriceInvalid({ import: false, export: false });
      setPriceText({
        import: existingConfig.cost_per_kwh_import === undefined ? "" : String(existingConfig.cost_per_kwh_import),
        export: existingConfig.cost_per_kwh_export === undefined ? "" : String(existingConfig.cost_per_kwh_export),
      });
    }
  }

  const isConnected = !!settings?.url && !!settings?.access_token;

  const updateField = (field: keyof EnergyConfig, value: string | number | boolean | undefined) => {
    setConfig((prev) => withField(prev, field, value));
  };

  // Flip a combined sensor that counts the other way; off removes the key.
  const setInvert = (slot: InvertSlot, on: boolean) => {
    setConfig((prev) => {
      const invert = { ...prev.invert };
      if (on) invert[slot] = true;
      else delete invert[slot];
      const next: EnergyConfig = { ...prev, invert };
      if (Object.keys(invert).length === 0) delete next.invert;
      return next;
    });
  };

  // Empty removes the price; a number (0 included) is the price; anything
  // else keeps the stored price and says why, instead of quietly deleting it.
  const setPrice = (kind: "import" | "export", text: string) => {
    setPriceText((prev) => ({ ...prev, [kind]: text }));
    const field = kind === "import" ? "cost_per_kwh_import" : "cost_per_kwh_export";
    const trimmed = text.trim();
    if (trimmed === "") {
      setPriceInvalid((prev) => ({ ...prev, [kind]: false }));
      updateField(field, undefined);
      return;
    }
    const value = /^\d+([.,]\d*)?$/.test(trimmed) ? parsePrice(trimmed.replace(",", ".")) : undefined;
    setPriceInvalid((prev) => ({ ...prev, [kind]: value === undefined }));
    if (value !== undefined) updateField(field, value);
  };

  const currency = config.currency?.trim() || householdCurrency;
  const priceUnit = t("costUnit", { currency: currencySymbol(currency, intlLocale) });

  const handleSave = async () => {
    try {
      await saveConfig.mutateAsync(config);
      toast.success(t("saved"));
    } catch {
      toast.error(t("saveFailed"));
    }
  };

  if (isUnread(settingsQuery)) return <SettingsLoadGate queries={[settingsQuery]} />;

  if (!isConnected) {
    return (
      <Card>
        <div className="p-8 text-center">
          <Zap className="size-12 mx-auto mb-4 text-muted-foreground opacity-50" />
          <h2 className={`mb-2 ${TYPE.section}`}>{t("notConnectedTitle")}</h2>
          <p className="text-muted-foreground mb-4">
            {t("notConnectedDescription")}
          </p>
          <Link href="/settings/homeassistant">
            <Button variant="outline">
              <ArrowLeft className="size-4 mr-2" />
              {t("backLink")}
            </Button>
          </Link>
        </div>
      </Card>
    );
  }

  const powerSensors = entities.filter(
    (e) =>
      e.domain === "sensor" &&
      (e.attributes.device_class === "power" ||
        e.attributes.unit_of_measurement === "W" ||
        e.attributes.unit_of_measurement === "kW")
  );

  const energySensors = entities.filter(
    (e) =>
      e.domain === "sensor" &&
      (e.attributes.device_class === "energy" ||
        e.attributes.unit_of_measurement === "kWh" ||
        e.attributes.unit_of_measurement === "Wh")
  );

  const batterySensors = entities.filter(
    (e) =>
      e.domain === "sensor" &&
      (e.attributes.device_class === "battery" ||
        (e.attributes.unit_of_measurement === "%" &&
          (e.entity_id.includes("battery") || e.entity_id.includes("soc"))))
  );

  return (
    <div className="flex flex-col gap-6">
      {/* Solar Configuration */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
        <Card>
          <div className="p-4 sm:p-5">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 rounded-lg bg-orange-500/10">
                <Sun className="size-5 text-orange-500" />
              </div>
              <h2 className="font-semibold">{t("solarHeading")}</h2>
            </div>
            <div className="flex flex-col gap-4">
              <EntitySelector
                label={t("solarPowerLabel")}
                description={t("solarPowerDescription")}
                value={config.solar_power}
                onChange={(v) => updateField("solar_power", v)}
                entities={powerSensors}
                known={entities}
              />
              <EntitySelector
                label={t("solarTodayLabel")}
                description={t("solarTodayDescription")}
                value={config.solar_energy_today}
                onChange={(v) => updateField("solar_energy_today", v)}
                entities={energySensors}
                known={entities}
              />
            </div>
          </div>
        </Card>
      </motion.div>

      {/* Battery Configuration */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
        <Card>
          <div className="p-4 sm:p-5">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 rounded-lg bg-success/10">
                <Battery className="size-5 text-success" />
              </div>
              <h2 className="font-semibold">{t("batteryHeading")}</h2>
            </div>
            <div className="flex flex-col gap-4">
              <EntitySelector
                label={t("batteryPowerCombinedLabel")}
                description={t("batteryPowerCombinedDescription")}
                value={config.battery_power}
                onChange={(v) => updateField("battery_power", v)}
                entities={powerSensors}
                known={entities}
              />
              {config.battery_power && (
                <InvertSwitch
                  id="energy-invert-battery"
                  label={t("invertLabel")}
                  description={t("invertBatteryDescription")}
                  checked={config.invert?.battery_power === true}
                  onChange={(on) => setInvert("battery_power", on)}
                />
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <EntitySelector
                  label={t("batteryChargeLabel")}
                  description={t("batteryChargeDescription")}
                  value={config.battery_charge_power}
                  onChange={(v) => updateField("battery_charge_power", v)}
                  entities={powerSensors}
                  known={entities}
                />
                <EntitySelector
                  label={t("batteryDischargeLabel")}
                  description={t("batteryDischargeDescription")}
                  value={config.battery_discharge_power}
                  onChange={(v) => updateField("battery_discharge_power", v)}
                  entities={powerSensors}
                  known={entities}
                />
              </div>
              <EntitySelector
                label={t("batterySocLabel")}
                description={t("batterySocDescription")}
                value={config.battery_soc}
                onChange={(v) => updateField("battery_soc", v)}
                entities={batterySensors}
                known={entities}
              />
              <EntitySelector
                label={t("batteryEnergyInLabel")}
                description={t("batteryEnergyInDescription")}
                value={config.battery_energy_in}
                onChange={(v) => updateField("battery_energy_in", v)}
                entities={energySensors}
                known={entities}
              />
              <EntitySelector
                label={t("batteryEnergyOutLabel")}
                description={t("batteryEnergyOutDescription")}
                value={config.battery_energy_out}
                onChange={(v) => updateField("battery_energy_out", v)}
                entities={energySensors}
                known={entities}
              />
              <div className="pt-4 border-t border-border/50">
                <h3 className={`mb-3 text-muted-foreground ${TYPE.subheading}`}>
                  {t("gridChargeHeading")}
                </h3>
                <div className="flex flex-col gap-4">
                  <EntitySelector
                    label={t("gridToBatteryPowerLabel")}
                    description={t("gridToBatteryPowerDescription")}
                    value={config.grid_to_battery_power}
                    onChange={(v) => updateField("grid_to_battery_power", v)}
                    entities={powerSensors}
                    known={entities}
                  />
                  <EntitySelector
                    label={t("gridToBatteryEnergyLabel")}
                    description={t("gridToBatteryEnergyDescription")}
                    value={config.grid_to_battery_energy}
                    onChange={(v) => updateField("grid_to_battery_energy", v)}
                    entities={energySensors}
                    known={entities}
                  />
                </div>
              </div>
            </div>
          </div>
        </Card>
      </motion.div>

      {/* Grid Configuration */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
        <Card>
          <div className="p-4 sm:p-5">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 rounded-lg bg-destructive/10">
                <Zap className="size-5 text-destructive" />
              </div>
              <h2 className="font-semibold">{t("gridHeading")}</h2>
            </div>
            <div className="flex flex-col gap-4">
              <EntitySelector
                label={t("gridPowerCombinedLabel")}
                description={t("gridPowerCombinedDescription")}
                value={config.grid_power}
                onChange={(v) => updateField("grid_power", v)}
                entities={powerSensors}
                known={entities}
              />
              {config.grid_power && (
                <InvertSwitch
                  id="energy-invert-grid"
                  label={t("invertLabel")}
                  description={t("invertGridDescription")}
                  checked={config.invert?.grid_power === true}
                  onChange={(on) => setInvert("grid_power", on)}
                />
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <EntitySelector
                  label={t("gridImportPowerLabel")}
                  description={t("gridImportPowerDescription")}
                  value={config.grid_import_power}
                  onChange={(v) => updateField("grid_import_power", v)}
                  entities={powerSensors}
                  known={entities}
                />
                <EntitySelector
                  label={t("gridExportPowerLabel")}
                  description={t("gridExportPowerDescription")}
                  value={config.grid_export_power}
                  onChange={(v) => updateField("grid_export_power", v)}
                  entities={powerSensors}
                  known={entities}
                />
              </div>
              <EntitySelector
                label={t("gridImportLabel")}
                description={t("gridImportDescription")}
                value={config.grid_import}
                onChange={(v) => updateField("grid_import", v)}
                entities={energySensors}
                known={entities}
              />
              <EntitySelector
                label={t("gridExportLabel")}
                description={t("gridExportDescription")}
                value={config.grid_export}
                onChange={(v) => updateField("grid_export", v)}
                entities={energySensors}
                known={entities}
              />
            </div>
          </div>
        </Card>
      </motion.div>

      {/* Home Consumption Configuration */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
        <Card>
          <div className="p-4 sm:p-5">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 rounded-lg bg-info/10">
                <Home className="size-5 text-info" />
              </div>
              <div>
                <h2 className="font-semibold">{t("homeHeading")}</h2>
                <p className="text-xs text-muted-foreground">{t("homeOptional")}</p>
              </div>
            </div>
            <div className="flex flex-col gap-4">
              <EntitySelector
                label={t("homeConsumptionLabel")}
                description={t("homeConsumptionDescription")}
                value={config.home_consumption}
                onChange={(v) => updateField("home_consumption", v)}
                entities={powerSensors}
                known={entities}
              />
              {config.home_consumption && (
                <InvertSwitch
                  id="energy-home-includes-wallbox"
                  label={t("homeIncludesWallboxLabel")}
                  description={t("homeIncludesWallboxDescription")}
                  checked={config.home_includes_wallbox !== false}
                  onChange={(on) => setConfig((prev) => withField(prev, "home_includes_wallbox", on ? undefined : false))}
                />
              )}
            </div>
          </div>
        </Card>
      </motion.div>

      {/* Cost Configuration */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }}>
        <Card>
          <div className="p-4 sm:p-5">
            <h2 className="font-medium mb-1">{t("costsHeading")}</h2>
            <p className="text-xs text-muted-foreground mb-4">{t("costsDescription")}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="energy-price-import">{t("costImportLabel")}</Label>
                <div className="relative">
                  <Input
                    id="energy-price-import"
                    type="text"
                    inputMode="decimal"
                    placeholder={t("costImportPlaceholder")}
                    value={priceText.import}
                    onChange={(e) => setPrice("import", e.target.value)}
                    aria-invalid={priceInvalid.import || undefined}
                    aria-describedby={priceInvalid.import ? "energy-price-import-error" : undefined}
                    className="pr-24"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">{priceUnit}</span>
                </div>
                {priceInvalid.import && (
                  <p id="energy-price-import-error" role="alert" className="text-xs text-destructive">
                    {t("costInvalid")}
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="energy-price-export">{t("costExportLabel")}</Label>
                <div className="relative">
                  <Input
                    id="energy-price-export"
                    type="text"
                    inputMode="decimal"
                    placeholder={t("costExportPlaceholder")}
                    value={priceText.export}
                    onChange={(e) => setPrice("export", e.target.value)}
                    aria-invalid={priceInvalid.export || undefined}
                    aria-describedby={priceInvalid.export ? "energy-price-export-error" : undefined}
                    className="pr-24"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">{priceUnit}</span>
                </div>
                {priceInvalid.export && (
                  <p id="energy-price-export-error" role="alert" className="text-xs text-destructive">
                    {t("costInvalid")}
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="energy-currency">{t("currencyLabel")}</Label>
                <Input
                  id="energy-currency"
                  type="text"
                  autoCapitalize="characters"
                  placeholder={householdCurrency}
                  value={config.currency ?? ""}
                  onChange={(e) => updateField("currency", e.target.value.trim())}
                />
                <p className="text-xs text-muted-foreground">{t("currencyDescription", { currency: householdCurrency })}</p>
              </div>
            </div>
          </div>
        </Card>
      </motion.div>

      {/* Screensaver Display */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 }}>
        <Card>
          <div className="p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-purple-500/10">
                  <Monitor className="size-5 text-purple-500" />
                </div>
                <div>
                  <Label className="font-semibold">{t("screensaverLabel")}</Label>
                  <p className="text-xs text-muted-foreground">
                    {t("screensaverDescription")}
                  </p>
                </div>
              </div>
              <Switch
                aria-label={t("screensaverDescription")}
                checked={config.show_on_screensaver ?? false}
                onCheckedChange={(v) => updateField("show_on_screensaver", v)}
              />
            </div>
          </div>
        </Card>
      </motion.div>

      {/* Chart Configuration */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.6 }}>
        <Card>
          <div className="p-4 sm:p-5">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 rounded-lg bg-cyan-500/10">
                <LineChart className="size-5 text-cyan-500" />
              </div>
              <div>
                <h2 className="font-semibold">{t("chartHeading")}</h2>
                <p className="text-xs text-muted-foreground">
                  {t("chartHeadingDescription")}
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-6">
              <ChartEntityEditor
                label={t("powerChartLabel")}
                description={t("powerChartDescription")}
                entities={config.power_chart_entities || []}
                availableEntities={powerSensors}
                onChange={(ents) => setConfig(prev => ({ ...prev, power_chart_entities: ents.length > 0 ? ents : undefined }))}
              />
              <ChartEntityEditor
                label={t("energyChartLabel")}
                description={t("energyChartDescription")}
                entities={config.energy_chart_entities || []}
                availableEntities={energySensors}
                onChange={(ents) => setConfig(prev => ({ ...prev, energy_chart_entities: ents.length > 0 ? ents : undefined }))}
              />
            </div>
          </div>
        </Card>
      </motion.div>

      {/* Save Button */}
      <div className="flex justify-end">
        <Button className="h-auto min-h-11 w-full whitespace-normal sm:w-auto" onClick={handleSave} disabled={saveConfig.isPending || priceInvalid.import || priceInvalid.export}>
          {saveConfig.isPending ? (
            <>
              <Loader2 className="size-4 mr-2 animate-spin" />
              {t("savingLabel")}
            </>
          ) : (
            <>
              <Check className="size-4 mr-2" />
              {t("saveButton")}
            </>
          )}
        </Button>
      </div>
    </div>
  );
}

// ============================================================================
// Driver manifest
// ============================================================================

export const genericHaEnergyDriver: EnergyDriver<EnergyConfig> = {
  id: "generic-ha-energy",
  displayNameKey: "displayName",
  icon: Zap,
  Card: EnergyPage,
  ConfigForm: EnergyConfigForm,
  isConfigured: isEnergyConfigured,
};
