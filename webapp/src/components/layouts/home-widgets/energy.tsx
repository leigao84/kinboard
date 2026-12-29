"use client";

import { useRef } from "react";
import Link from "next/link";
import { Zap } from "lucide-react";
import { useTranslations } from "next-intl";
import { EnergyNowLine } from "@/plugins/energy/components/energy-now-line";
import { EnergyHomeFigures } from "@/plugins/energy/components/energy-home-figures";
import { energyNowParts } from "@/plugins/energy/model";
import { useEnergyAtHome } from "@/plugins/energy/use-live-energy";
import type { HomeWidgetProps } from "./shared";
import { HomeCard, HomeSetUp, HOME_CARD_CORNER } from "./frame";
import { CapFit, Grown, useEm, useShrinkStep } from "./rest-shared";

/**
 * Richest first: large figures (drawn up to twice the box's text size while the box has room for
 * them) with their names and the line; the figures at the value size; without their names; without the line; without their icons.
 */
const STEPS = [
  // A box with room to spare draws everything larger: the figures and the line grow with it
  // (a 12x12 box in landscape held a small line of figures at its foot and was empty above).
  { grow: 2, large: true, line: true, labels: true, icons: true },
  { grow: 1.7, large: true, line: true, labels: true, icons: true },
  { grow: 1.4, large: true, line: true, labels: true, icons: true },
  { grow: 1.2, large: true, line: true, labels: true, icons: true },
  { grow: 1, large: true, line: true, labels: true, icons: true },
  { grow: 1, large: false, line: true, labels: true, icons: true },
  { grow: 1, large: false, line: true, labels: false, icons: true },
  { grow: 1, large: false, line: false, labels: false, icons: true },
  { grow: 1, large: false, line: false, labels: false, icons: false },
] as const;

/**
 * The house's energy in a box (RFC step 7, §6.9; fixed, its minimum the car's but for the title):
 * the shared title row, today's solar and the battery's charge as its
 * figures, and the energy page's "right now" line under them while the box
 * has room. The battery's charge is a figure, so the line leaves it out
 * rather than say it twice; whether the battery charges stays in the line.
 * The whole box opens /energy, so it is one target of any size.
 *
 * A figure whose sensor is not configured is not drawn; one without a
 * reading is "—", never 0. Not set up, it is the set-up prompt that leads to
 * what is missing: the plugin, Home Assistant, or the energy sensors.
 */
export function EnergyHomeWidget({ box, editing }: HomeWidgetProps) {
  const t = useTranslations("energy");
  const tDiscover = useTranslations("dashboard.pluginDiscover");
  const { state, live, solarTodayKWh, socPct } = useEnergyAtHome();
  const ref = useRef<HTMLDivElement>(null);
  const lineLive = socPct !== undefined ? { ...live, socPct: null } : live;
  const parts = energyNowParts(lineLive);
  const hasLine = parts.length > 0;
  const hasFigures = solarTodayKWh !== undefined || socPct !== undefined;
  // What changes the layout, not every reading: which parts there are and how many digits each figure
  // has. The line keeps the room of its widest text (`steady`), so the grid turning from import to
  // export, or 950 W becoming 1.1 kW, does not fit the box anew at another size.
  const digits = (v: number | null | undefined) => (typeof v === "number" ? String(Math.round(Math.abs(v))).length : String(v));
  const beyond = (w: number | undefined) => (w === undefined ? "?" : Math.abs(w) >= 100_000 ? digits(w) : "");
  const shape = [parts.map((p) => `${p.key}${beyond(p.valueW)}`).join(), digits(solarTodayKWh), digits(socPct)].join("|");
  const step = useShrinkStep(ref, STEPS.length, [box.width, box.height, state, shape]);
  const s = STEPS[step];
  const em = useEm(ref);

  if (state === "disabled") {
    return <HomeSetUp icon={Zap} title={tDiscover("energyName")} description={tDiscover("energyDisabled")} href="/settings/plugins" testId="home-energy" />;
  }
  if (state === "disconnected") {
    return <HomeSetUp icon={Zap} title={t("title")} description={t("notConnectedDescription")} href="/settings/homeassistant" testId="home-energy" />;
  }
  if (state === "unconfigured") {
    return <HomeSetUp icon={Zap} title={t("title")} description={t("notConfiguredDescription")} href="/settings/energy" testId="home-energy" />;
  }

  // Without figures the line is all the box says, so it stays at every step.
  const showLine = state === "ready" && hasLine && (s.line || !hasFigures);
  return (
    <Link href="/energy" className={`block size-full ${HOME_CARD_CORNER} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50`} data-testid="home-energy">
      <HomeCard ref={ref} step={step} icon={Zap} title={t("title")} chevron editing={editing} bodyClassName="gap-[0.4em]">
        {/* Pushes the figures to the foot of a tall box. A spacer, not justify-end: content too big for the
            box then overflows downwards, where useShrinkStep sees it, not upwards under the title row. */}
        <div aria-hidden="true" className="min-h-0 flex-1" />
        {state === "ready" && (
          <CapFit box={box} active={step === STEPS.length - 1} deps={[shape]}>
            <Grown em={em} factor={s.grow}>
              <EnergyHomeFigures
                solarTodayKWh={solarTodayKWh}
                socPct={socPct}
                labels={s.labels}
                icons={s.icons}
                valueClassName={s.large ? "home-display" : "home-value"}
                unitClassName="home-meta font-normal text-muted-foreground"
                labelClassName="home-meta"
                iconClassName="size-[1.1em] shrink-0"
              />
              {showLine && <EnergyNowLine live={lineLive} size="box" steady className={hasFigures ? "mt-[0.5em] text-muted-foreground" : undefined} />}
              {!hasLine && !hasFigures && <p className="home-body text-muted-foreground">—</p>}
            </Grown>
          </CapFit>
        )}
      </HomeCard>
    </Link>
  );
}
