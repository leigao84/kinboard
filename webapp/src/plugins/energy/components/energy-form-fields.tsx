"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { HAEntity } from "@/types/home-assistant";

// The energy settings form's pickers: one entity for a slot, and the list
// of chart lines.

type ColorPresetKey =
  | "colorOrange"
  | "colorBlue"
  | "colorRed"
  | "colorGreen"
  | "colorCyan"
  | "colorPurple"
  | "colorPink"
  | "colorYellow";

const COLOR_PRESETS: { labelKey: ColorPresetKey; value: string }[] = [
  { labelKey: "colorOrange", value: "#FFA500" },
  { labelKey: "colorBlue", value: "#3b82f6" },
  { labelKey: "colorRed", value: "#ef4444" },
  { labelKey: "colorGreen", value: "#22c55e" },
  { labelKey: "colorCyan", value: "#06b6d4" },
  { labelKey: "colorPurple", value: "#8b5cf6" },
  { labelKey: "colorPink", value: "#ec4899" },
  { labelKey: "colorYellow", value: "#eab308" },
];

interface EntitySelectorProps {
  label: string;
  description: string;
  value: string | undefined;
  onChange: (value: string) => void;
  /** The sensors offered for this slot. */
  entities: HAEntity[];
  /** Everything Home Assistant has, to tell a sensor of another kind from one that is gone. Empty: not read. */
  known: HAEntity[];
  filterDomain?: string;
  filterDeviceClass?: string;
}

export function EntitySelector({
  label,
  description,
  value,
  onChange,
  entities,
  known,
  filterDomain,
  filterDeviceClass,
}: EntitySelectorProps) {
  const t = useTranslations("settings.homeassistantEnergy");
  const [search, setSearch] = useState("");

  const filteredEntities = entities.filter((entity) => {
    if (filterDomain && !entity.domain.includes(filterDomain)) return false;
    if (filterDeviceClass && entity.attributes.device_class !== filterDeviceClass) return false;
    if (search) {
      const searchLower = search.toLowerCase();
      return (
        entity.name.toLowerCase().includes(searchLower) ||
        entity.entity_id.toLowerCase().includes(searchLower)
      );
    }
    return true;
  });

  const listed = filteredEntities.filter((entity) => entity.entity_id).slice(0, 50);
  // The saved sensor is always one of the options, or the picker shows an
  // empty field for it: it may be past the fiftieth, hidden by the search or
  // the slot's filter, or gone from Home Assistant.
  const saved = value && !listed.some((entity) => entity.entity_id === value) ? value : null;
  const savedName = known.find((entity) => entity.entity_id === saved)?.name;

  const handleChange = (newValue: string) => {
    onChange(newValue === "__none__" ? "" : newValue);
  };

  return (
    <div className="flex flex-col gap-2">
      <Label>{label}</Label>
      <Select value={value || "__none__"} onValueChange={handleChange}>
        <SelectTrigger aria-label={label} className="h-auto min-h-11 min-w-0 whitespace-normal text-left [&>span]:min-w-0 [&>span]:line-clamp-none [&>span]:[overflow-wrap:anywhere]">
          <SelectValue placeholder={t("entityPlaceholder")} />
        </SelectTrigger>
        <SelectContent className="max-w-[calc(100vw-2rem)]">
          <div className="flex items-center px-2 pb-2">
            <Search className="size-4 mr-2 text-muted-foreground" />
            <Input
              aria-label={t("searchPlaceholder")}
              placeholder={t("searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-11"
            />
          </div>
          <SelectItem value="__none__">{t("noneOption")}</SelectItem>
          {saved && (
            <SelectItem value={saved}>
              <div className="flex min-w-0 flex-col [overflow-wrap:anywhere]">
                <span>{savedName ?? saved}</span>
                {(savedName || known.length > 0) && (
                  <span className="text-xs text-muted-foreground">{savedName ? saved : t("entityNotFound")}</span>
                )}
              </div>
            </SelectItem>
          )}
          {listed.map((entity) => (
            <SelectItem key={entity.entity_id} value={entity.entity_id}>
              <div className="flex min-w-0 flex-col [overflow-wrap:anywhere]">
                <span>{entity.name}</span>
                <span className="text-xs text-muted-foreground">
                  {entity.entity_id}
                </span>
              </div>
            </SelectItem>
          ))}
          {filteredEntities.length > 50 && (
            <div className="px-2 py-1 text-xs text-muted-foreground">
              {t("moreCount", { count: filteredEntities.length - 50 })}
            </div>
          )}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">{description}</p>
    </div>
  );
}

export interface ChartEntityConfig {
  entity_id: string;
  label: string;
  color: string;
}

interface ChartEntityEditorProps {
  label: string;
  description: string;
  entities: ChartEntityConfig[];
  availableEntities: HAEntity[];
  onChange: (entities: ChartEntityConfig[]) => void;
}

export function ChartEntityEditor({
  label,
  description,
  entities,
  availableEntities,
  onChange,
}: ChartEntityEditorProps) {
  const t = useTranslations("settings.homeassistantEnergy");
  const [search, setSearch] = useState("");
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [newEntity, setNewEntity] = useState<ChartEntityConfig>({
    entity_id: "",
    label: "",
    color: COLOR_PRESETS[0].value,
  });

  const filteredEntities = availableEntities.filter((entity) => {
    if (!search) return true;
    const searchLower = search.toLowerCase();
    return (
      entity.name.toLowerCase().includes(searchLower) ||
      entity.entity_id.toLowerCase().includes(searchLower)
    );
  });

  const addEntity = () => {
    if (!newEntity.entity_id) return;
    const entity = availableEntities.find(e => e.entity_id === newEntity.entity_id);
    const finalEntity = {
      ...newEntity,
      label: newEntity.label || entity?.name || newEntity.entity_id,
    };
    onChange([...entities, finalEntity]);
    setNewEntity({ entity_id: "", label: "", color: COLOR_PRESETS[(entities.length + 1) % COLOR_PRESETS.length].value });
    setShowAddDialog(false);
    setSearch("");
  };

  const removeEntity = (index: number) => {
    const updated = [...entities];
    updated.splice(index, 1);
    onChange(updated);
  };

  const updateEntity = (index: number, updates: Partial<ChartEntityConfig>) => {
    const updated = [...entities];
    updated[index] = { ...updated[index], ...updates };
    onChange(updated);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Label>{label}</Label>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        <Button variant="outline" size="sm" className="min-h-11" onClick={() => setShowAddDialog(true)}>
          <Plus className="size-4 mr-1" />
          {t("chartAddButton")}
        </Button>
      </div>

      {entities.length > 0 && (
        <div className="flex flex-col gap-2">
          {entities.map((entity, index) => (
            <div
              key={`${entity.entity_id}-${index}`}
              className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/30 p-2"
            >
              <div className="size-4 rounded-full shrink-0" style={{ backgroundColor: entity.color }} />
              <div className="min-w-0 flex-1 basis-36">
                <Input
                  value={entity.label}
                  onChange={(e) => updateEntity(index, { label: e.target.value })}
                  aria-label={t("chartLabelPlaceholder")}
                  className="h-11 text-sm"
                  placeholder={t("chartLabelPlaceholder")}
                />
              </div>
              <Select value={entity.color} onValueChange={(v) => updateEntity(index, { color: v })}>
                <SelectTrigger className="ml-auto h-11 w-20" aria-label={t("chartColor")}>
                  <div className="size-3 rounded-full" style={{ backgroundColor: entity.color }} />
                </SelectTrigger>
                <SelectContent>
                  {COLOR_PRESETS.map((color) => (
                    <SelectItem key={color.value} value={color.value}>
                      <div className="flex items-center gap-2">
                        <div className="size-3 rounded-full" style={{ backgroundColor: color.value }} />
                        <span>{t(color.labelKey)}</span>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="ghost" size="icon" className="size-11 shrink-0" onClick={() => removeEntity(index)} aria-label={t("chartRemoveAria")}>
                <X className="size-4" />
              </Button>
            </div>
          ))}
        </div>
      )}

      {entities.length === 0 && (
        <div className="text-sm text-muted-foreground text-center py-4 border rounded-lg border-dashed">
          {t("chartEmpty")}
        </div>
      )}

      {showAddDialog && (
        <div className="p-3 border rounded-lg flex flex-col gap-3 bg-background">
          <div className="flex items-center gap-2 pb-2 border-b">
            <Search className="size-4 text-muted-foreground" />
            <Input
              aria-label={t("chartEntitySearchPlaceholder")}
              placeholder={t("chartEntitySearchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-11 border-0 p-0 focus-visible:ring-0"
            />
          </div>
          <div className="max-h-40 overflow-y-auto flex flex-col gap-1">
            {filteredEntities.slice(0, 20).map((entity) => (
              <button
                key={entity.entity_id}
                onClick={() => setNewEntity(prev => ({ ...prev, entity_id: entity.entity_id, label: entity.name }))}
                className={`w-full text-left p-2 rounded text-sm hover:bg-muted transition-colors ${
                  newEntity.entity_id === entity.entity_id ? "bg-muted" : ""
                }`}
              >
                <div className="font-medium [overflow-wrap:anywhere]">{entity.name}</div>
                <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{entity.entity_id}</div>
              </button>
            ))}
          </div>
          {newEntity.entity_id && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t">
              <Input
                aria-label={t("chartLabelPlaceholder")}
                placeholder={t("chartLabelPlaceholder")}
                value={newEntity.label}
                onChange={(e) => setNewEntity(prev => ({ ...prev, label: e.target.value }))}
                className="h-11 min-w-0 flex-1 basis-36"
              />
              <Select value={newEntity.color} onValueChange={(v) => setNewEntity(prev => ({ ...prev, color: v }))}>
                <SelectTrigger className="h-11 w-20" aria-label={t("chartColor")}>
                  <div className="size-3 rounded-full" style={{ backgroundColor: newEntity.color }} />
                </SelectTrigger>
                <SelectContent>
                  {COLOR_PRESETS.map((color) => (
                    <SelectItem key={color.value} value={color.value}>
                      <div className="flex items-center gap-2">
                        <div className="size-3 rounded-full" style={{ backgroundColor: color.value }} />
                        <span>{t(color.labelKey)}</span>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setShowAddDialog(false);
                setSearch("");
                setNewEntity({ entity_id: "", label: "", color: COLOR_PRESETS[0].value });
              }}
            >
              {t("chartCancelButton")}
            </Button>
            <Button size="sm" className="min-h-11" onClick={addEntity} disabled={!newEntity.entity_id}>
              {t("chartAddInline")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
