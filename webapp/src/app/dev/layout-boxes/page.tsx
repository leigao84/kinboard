"use client";

import { notFound } from "next/navigation";
import { useRef } from "react";
import { ListBox } from "@/components/layouts/list-box";
import { useFitToBox } from "@/hooks/use-fit-to-box";
import { FittedCard } from "@/components/layouts/saver-widgets/shared";
import { EnergyRows, VehicleRows } from "@/components/screensaver-rows";

/** Fixtures for the box primitives, looked at by e2e/layouts-boxes-ui.spec.ts. Not served in production. */

const ROWS = Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, label: `Entry number ${i + 1}` }));

function Fitted({ testId, width, height }: { testId: string; width: number; height: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const size = useFitToBox(ref, { width, height }, []);
  return (
    <div data-testid={testId} style={{ width, height, overflow: "hidden", outline: "1px solid gray" }}>
      <span ref={ref} data-testid="fit-text" style={{ display: "block", width: "fit-content", whiteSpace: "nowrap", lineHeight: 1, fontSize: size ?? 20 }}>
        12.5 kWh
      </span>
    </div>
  );
}

/** The same with the text some elements down, as the clock's digits and the weather's figure have it. */
function Nested({ testId, width, height }: { testId: string; width: number; height: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const size = useFitToBox(ref, { width, height }, []);
  return (
    <div data-testid={testId} style={{ width, height, overflow: "hidden", outline: "1px solid gray" }}>
      <div ref={ref} data-testid="fit-text" style={{ display: "block", width: "fit-content", whiteSpace: "nowrap", lineHeight: 1, fontSize: size ?? 20 }}>
        <div style={{ display: "flex", padding: "0.2em 0.5em" }}>
          <span>
            <span style={{ fontSize: "1.5em" }}>12:34</span>
          </span>
        </div>
      </div>
    </div>
  );
}

/** The energy card's figures in a box of this size, at a 16px text size. */
function Card({ testId, width, height, solar = 4200, grid = -350 }: { testId: string; width: number; height: number; solar?: number; grid?: number }) {
  return (
    <div data-testid={testId} style={{ width, height, fontSize: 16, color: "white" }}>
      <FittedCard box={{ width, height }} deps={[]}>
        <EnergyRows solarPower={solar} batterySoc={87} gridPower={grid} scale="box" />
      </FittedCard>
    </div>
  );
}

/** One car's figures, as Card draws the energy ones. */
function CarCard({ testId, width, height, charging }: { testId: string; width: number; height: number; charging: boolean }) {
  const car = {
    id: "car",
    nickname: "Tesla",
    battery: { value: charging ? 100 : 93, unit: "%" },
    range: { value: 479, unit: "km" },
    power: charging ? { value: 11, unit: "kW" } : null,
    charging,
  };
  return (
    <div data-testid={testId} style={{ width, height, fontSize: 16, color: "white" }}>
      <FittedCard box={{ width, height }} deps={[]}>
        <VehicleRows screensaverVehicles={[car]} scale="box" />
      </FittedCard>
    </div>
  );
}

export default function LayoutBoxesPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <div style={{ padding: 16, display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-start" }}>
      <div data-testid="list-full" style={{ width: 300, height: 300, outline: "1px solid gray" }}>
        <ListBox
          items={ROWS}
          keyOf={(r) => r.id}
          renderItem={(r) => <div data-testid="list-row" style={{ lineHeight: "36px" }}>{r.label}</div>}
          empty={<div>Nothing</div>}
          moreLabel={(n) => `+${n}`}
        />
      </div>
      <div data-testid="list-empty" style={{ width: 300, height: 300, outline: "1px solid gray" }}>
        <ListBox
          items={[] as typeof ROWS}
          keyOf={(r) => r.id}
          renderItem={(r) => <div>{r.label}</div>}
          empty={<div data-testid="list-empty-node">Nothing to show</div>}
          moreLabel={(n) => `+${n}`}
        />
      </div>
      <Fitted testId="fit-wide" width={400} height={120} />
      <Fitted testId="fit-tall" width={120} height={400} />
      <Nested testId="fit-nested-wide" width={400} height={90} />
      <Nested testId="fit-nested-flat" width={300} height={60} />
      <Nested testId="fit-nested-tall" width={150} height={200} />
      <Card testId="card-flat" width={300} height={60} />
      <Card testId="card-small" width={144} height={144} />
      <Card testId="card-large" width={600} height={400} />
      <Card testId="card-importing" width={144} height={144} solar={0} grid={12345} />
      <Card testId="card-flat-importing" width={300} height={60} solar={0} grid={12345} />
      <CarCard testId="car-flat" width={150} height={60} charging={false} />
      <CarCard testId="car-flat-charging" width={150} height={60} charging />
      <CarCard testId="car-tall" width={144} height={90} charging={false} />
      <CarCard testId="car-tall-charging" width={144} height={90} charging />
    </div>
  );
}
