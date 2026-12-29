"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Car, Plus, Pencil, Trash2 } from "lucide-react";
import { useVehicles, useDeleteVehicle } from "@/hooks/use-vehicles";
import { getDriver } from "@/plugins/vehicles/drivers/registry";
import { isVehicleConfigured, normaliseVehicleConfig } from "@/plugins/vehicles/config";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/empty-state";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { PinNotEnteredError, useSettingsPinRetry } from "@/components/settings/settings-pin-retry";
import { isUnread, SettingsLoadGate } from "@/components/settings/settings-load-gate";

export default function VehiclesSettingsPage() {
  const t = useTranslations("settings.vehicles");
  const router = useRouter();
  const vehiclesQuery = useVehicles();
  const { data: vehicles = [] } = vehiclesQuery;
  const { mutateAsync: deleteVehicle, isPending: deleting } = useDeleteVehicle();
  // Deleting a car that guards its lock or its device needs the settings PIN.
  const { withSettingsPin, pinPrompt } = useSettingsPinRetry();

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
      <div className="relative z-10 max-w-3xl mx-auto flex flex-col gap-5 [overflow-wrap:anywhere] [&_h1]:whitespace-normal [&_h1+div]:whitespace-normal max-[400px]:[&_h1]:text-lg">
        <PageHeader
          icon={Car}
          title={t("title")}
          subtitle={t("subtitle")}
          actions={
            <Button asChild className="h-auto min-h-11 whitespace-normal">
              <Link href="/settings/vehicles/new">
                <Plus className="size-4 mr-2" />
                {t("addVehicle")}
              </Link>
            </Button>
          }
        />

        <Card>
          <div className="p-3 sm:p-5">
            {isUnread(vehiclesQuery) ? (
              <SettingsLoadGate queries={[vehiclesQuery]} />
            ) : vehicles.length === 0 ? (
              <EmptyState
                icon={Car}
                title={t("emptyTitle")}
                description={t("emptyDescription")}
                action={{ label: t("addVehicle"), onClick: () => router.push("/settings/vehicles/new") }}
              />
            ) : (
              <div className="flex flex-col gap-3">
                {vehicles.map((v) => {
                  const driver = getDriver(v.vendor);
                  const configured = isVehicleConfigured(normaliseVehicleConfig(v.config));
                  const Icon = driver?.icon;
                  return (
                    <div
                      key={v.id}
                      className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-xl border border-border/70 bg-muted/30 p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
                    >
                      <span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary" aria-hidden="true">
                        {Icon ? <Icon className="size-5" /> : <Car className="size-5" />}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span id={`vehicle-name-${v.id}`} className="font-semibold">{v.nickname}</span>
                          {!configured && (
                            <Badge variant="outline" className="text-xs">
                              {t("needsConfig")}
                            </Badge>
                          )}
                        </div>
                        <p className="text-sm text-muted-foreground">
                          {driver ? t(`driver.${driver.id as "tesla" | "generic-ev"}`) : v.vendor}
                        </p>
                      </div>
                      <div className="col-span-full flex justify-end gap-3 border-t border-border/60 pt-2 sm:col-span-1 sm:border-0 sm:pt-0">
                        <Button asChild variant="ghost" size="icon" className="size-11" aria-describedby={`vehicle-name-${v.id}`} aria-label={t("editAria")}>
                          <Link href={`/settings/vehicles/${v.id}`}>
                            <Pencil className="size-4" />
                          </Link>
                        </Button>
                        <ConfirmDestructive
                          title={t("deleteDialogTitle")}
                          description={t("confirmDelete", { name: v.nickname })}
                          pending={deleting}
                          onConfirm={async () => {
                            try {
                              await withSettingsPin(() => deleteVehicle(v.id));
                            } catch (err) {
                              // The dialog closes either way, so without
                              // this a failed DELETE looked exactly like
                              // a successful one.
                              toast.error(err instanceof PinNotEnteredError ? t("notDeletedNoPin") : t("deleteFailed"));
                            }
                          }}
                        >
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-describedby={`vehicle-name-${v.id}`}
                            className="size-11 text-destructive hover:text-destructive"
                            aria-label={t("deleteAria")}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </ConfirmDestructive>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>
      </div>
      {pinPrompt}
    </main>
  );
}
