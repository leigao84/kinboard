"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Car } from "lucide-react";
import { useVehicles } from "@/hooks/use-vehicles";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { VehicleCard } from "@/plugins/vehicles/components/vehicle-card";
import { VehicleCompact } from "@/plugins/vehicles/components/vehicle-compact";

export default function VehiclesPage() {
  const t = useTranslations("vehicles");
  const router = useRouter();
  const { data: vehicles = [], isPending, error, refetch } = useVehicles();
  const [activeId, setActiveId] = useState<string | null>(null);

  if (isPending) {
    return (
      <main id="main-content" className="min-h-page p-4 md:p-8 max-w-7xl mx-auto safe-area-inset space-y-3">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
      </main>
    );
  }

  if (vehicles.length === 0) {
    return (
      <main id="main-content" className="min-h-page p-4 md:p-8 max-w-7xl mx-auto safe-area-inset">
        <PageHeader backHref="/" className="mb-6" title={t("title")} icon={Car} />
        {/* A failed fetch also lands here with an empty list — offering
            "add your first vehicle" would be the wrong thing to do. */}
        {error ? (
          <ErrorState onRetry={() => refetch()} />
        ) : (
          <EmptyState
            icon={Car}
            title={t("emptyState")}
            description={t("emptyDescription")}
            action={{ label: t("addFirstVehicle"), onClick: () => router.push("/settings/vehicles/new") }}
          />
        )}
      </main>
    );
  }

  const active = vehicles.find((v) => v.id === activeId) ?? vehicles[0];

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 max-w-7xl mx-auto space-y-6 safe-area-inset">
      <PageHeader backHref="/"
        title={t("title")}
        icon={Car}
        subtitle={active.nickname}
        actions={
          <Button asChild variant="outline" size="sm" className="min-h-11 rounded-full">
            <Link href="/settings/vehicles">{t("manage")}</Link>
          </Button>
        }
      />

      {vehicles.length > 1 && (
        <>
          {/* A phone: the cars as tabs, scrolling when there are many. */}
          <div className="sm:hidden" data-testid="vehicle-tabs">
            <SegmentedControl aria-label={t("title")} value={active.id} onValueChange={setActiveId} className="household-switch h-auto w-full justify-start overflow-x-auto">
              {vehicles.map((v) => (
                <SegmentedControlItem key={v.id} value={v.id} className="min-h-11 shrink-0">
                  {v.nickname}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          </div>
          {/* Wider: every car at a glance, the one shown below picked. */}
          <div
            className="hidden gap-3 sm:grid sm:grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]"
            role="group"
            aria-label={t("chooseVehicle")}
            data-testid="vehicle-strip"
          >
            {vehicles.map((v) => (
              <VehicleCompact key={v.id} vehicle={v} selected={v.id === active.id} onSelect={() => setActiveId(v.id)} />
            ))}
          </div>
        </>
      )}

      <div key={active.id}>
        <VehicleCard vehicle={active} />
      </div>
    </main>
  );
}
