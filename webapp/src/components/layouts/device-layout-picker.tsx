"use client";

import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { AlertTriangle } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LayoutRequestError, useAssignLayout } from "@/hooks/use-layouts";
import { aspectDiffers, orientationOf } from "@/lib/layouts/grid";
import { leftOut, runningLayout } from "@/lib/layouts/usage";
import { useHomeItemNames } from "@/hooks/use-home-item-names";
import { useNameList } from "@/hooks/use-name-list";
import type { Layout, LayoutDefaults } from "@/lib/layouts/types";
import type { Device } from "@/types/database";

const BUILT_IN = "builtin";

/**
 * What a screen draws at the size it last reported: the running layout (its
 * own, or for a wall screen the default for the way it is turned) and the
 * widgets of either face that do not fit when it is rescaled to that size.
 */
function applied(device: Device, layouts: Layout[], defaults: LayoutDefaults) {
  const layout = runningLayout(device, layouts, defaults);
  if (!layout || !device.screen) return null;
  const dropped = leftOut(layout, {
    width: Math.round(device.screen.viewportWidth),
    height: Math.round(device.screen.viewportHeight),
  });
  return dropped && { layout, dropped };
}

/**
 * A device's layout in Settings → Devices: built-in or one of the family's
 * layouts. Below it, about the layout the screen actually draws at its
 * reported size: when its own layout is for the other orientation, what it
 * shows instead; when that is a default, which; a warning when the screen's
 * shape is far from the running layout's; the widgets that will not be shown
 * on it; and, for a screen that is no wall screen and has no layout, that the
 * defaults do not reach it.
 */
export function DeviceLayoutPicker({
  device,
  layouts,
  defaults,
}: {
  device: Device;
  layouts: Layout[];
  defaults: LayoutDefaults;
}) {
  const t = useTranslations("settings.devices");
  const widgetNames = useTranslations("settings.layouts.editor.widgets");
  const assign = useAssignLayout();
  const own = layouts.find((l) => l.id === device.layout_id) ?? null;
  const screen = device.screen
    ? { width: Math.round(device.screen.viewportWidth), height: Math.round(device.screen.viewportHeight) }
    : null;
  const result = applied(device, layouts, defaults);
  const names = useNameList();
  const homeNames = useHomeItemNames();
  // Its own layout is drawn for the other orientation, so the screen shows something else while turned this way.
  const ownIdle = !!own && !!screen && orientationOf(own.width, own.height) !== orientationOf(screen.width, screen.height);

  const change = async (value: string) => {
    try {
      await assign.mutateAsync({ deviceId: device.id, layoutId: value === BUILT_IN ? null : value });
    } catch (err) {
      if (err instanceof LayoutRequestError && err.code === "pin_required") return;
      toast.error(t("layoutFailed"));
    }
  };

  return (
    <div className="flex flex-col gap-1 sm:mt-1">
      <Select value={own?.id ?? BUILT_IN} onValueChange={(v) => void change(v)} disabled={assign.isPending}>
        <SelectTrigger
          className="h-auto min-h-11 w-full min-w-0 max-w-[min(100%,18rem)] gap-1.5 text-sm"
          aria-label={t("layoutAria", { name: device.name })}
          data-testid="device-layout"
        >
          <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{t("layoutLabel")}</span>
          <span className="min-w-0 truncate">
            <SelectValue>{own?.name ?? t("layoutBuiltIn")}</SelectValue>
          </span>
        </SelectTrigger>
        <SelectContent>
          <SelectItem className="min-h-11" value={BUILT_IN}>{t("layoutBuiltIn")}</SelectItem>
          {layouts.map((l) => (
            <SelectItem
              key={l.id}
              value={l.id}
              textValue={l.name}
              aria-labelledby={`layout-name-${device.id}-${l.id}`}
              aria-describedby={`layout-size-${device.id}-${l.id}`}
              className="min-h-11"
            >
              <span id={`layout-name-${device.id}-${l.id}`} className="block truncate">{l.name}</span>
              <span id={`layout-size-${device.id}-${l.id}`} className="block text-xs text-muted-foreground">
                {l.width} × {l.height} · {t(orientationOf(l.width, l.height) === "portrait" ? "screenPortrait" : "screenLandscape")}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {ownIdle && own && (
        <p className="text-xs text-muted-foreground" data-testid="device-layout-other-orientation">
          {result
            ? t("layoutOtherOrientationDefault", { name: own.name, orientation: orientationOf(own.width, own.height), fallback: result.layout.name })
            : t("layoutOtherOrientationBuiltIn", { name: own.name, orientation: orientationOf(own.width, own.height) })}
        </p>
      )}
      {!ownIdle && result && result.layout.id !== own?.id && (
        <p className="text-xs text-muted-foreground" data-testid="device-layout-default">
          {t("layoutUsesDefault", { name: result.layout.name })}
        </p>
      )}
      {result && screen && aspectDiffers(result.layout, screen) && (
        <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400" data-testid="device-layout-aspect">
          <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
          {t("layoutAspect", { layoutWidth: result.layout.width, layoutHeight: result.layout.height, width: screen.width, height: screen.height })}
        </p>
      )}
      {result && result.dropped.screensaver.length > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="device-layout-dropped">
          {t("layoutDropped", { names: names(result.dropped.screensaver.map((i) => widgetNames(i.widget))) })}
        </p>
      )}
      {result && result.dropped.home.length > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="device-layout-dropped-home">
          {t("layoutDroppedHome", { names: names(homeNames(result.dropped.home)) })}
        </p>
      )}
      {!own && !device.is_kiosk && (defaults.portrait || defaults.landscape) && (
        <p className="text-xs text-muted-foreground" data-testid="device-layout-no-defaults">
          {t("layoutNoDefaults")}
        </p>
      )}
    </div>
  );
}
