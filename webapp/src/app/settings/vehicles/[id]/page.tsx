"use client";

import { use, useState, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { Car, Save } from "lucide-react";
import { toast } from "sonner";
import { SaveButton, useSavedFlash } from "@/components/save-button";
import { goBackTo } from "@/lib/page-memory";
import { useVehicle, useSaveVehicle, useDeleteVehicle } from "@/hooks/use-vehicles";
import { useVehicleImageUpload } from "@/hooks/use-vehicle-image-upload";
import { getDriver } from "@/plugins/vehicles/drivers/registry";
import { VehicleConfigForm } from "@/plugins/vehicles/components/vehicle-config-form";
import { PinNotEnteredError, useSettingsPinRetry } from "@/components/settings/settings-pin-retry";
import type { Json, Vehicle } from "@/types/database";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import { useFamilyStore } from "@/stores/family-store";
import { ConfirmDestructive } from "@/components/confirm-destructive";

export default function EditVehiclePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const t = useTranslations("settings.vehicles");
  const [justSaved, flashSaved] = useSavedFlash();
  const tSettings = useTranslations("settings");
  const tComponents = useTranslations("components");
  const router = useRouter();
  const { data: vehicle, isPending } = useVehicle(id);
  const { mutateAsync: save, isPending: isSaving } = useSaveVehicle();
  const { mutateAsync: del } = useDeleteVehicle();
  // Turning control on, repointing the lock, deleting a car that guards
  // anything: the server wants the settings PIN for those, asked here in
  // place so what was typed survives (components/settings/settings-pin-retry.tsx).
  const { withSettingsPin, pinPrompt } = useSettingsPinRetry();

  const [nickname, setNickname] = useState("");
  const [color, setColor] = useState<string>("");
  const [config, setConfig] = useState<Record<string, unknown>>({});
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  const { family } = useFamilyStore();
  const upload = useVehicleImageUpload();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // The form is filled once per vehicle, during render, and again from what a
  // save stored: a refetch (a window focus) leaves what is being typed alone.
  const fill = (v: Vehicle) => {
    setNickname(v.nickname);
    setColor(v.color ?? "");
    setConfig(v.config as Record<string, unknown>);
    setImageUrl(v.image_url ?? null);
  };
  const [loadedId, setLoadedId] = useState<string | null>(null);
  if (vehicle && vehicle.id !== loadedId) {
    setLoadedId(vehicle.id);
    fill(vehicle);
  }

  async function handleImageChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !family?.id) return;
    try {
      const result = await upload.mutateAsync({ file, familyId: family.id });
      setImageUrl(result.url);
    } catch {
      toast.error(t("imageUploadError"));
    }
  }

  const driver = useMemo(
    () => (vehicle ? getDriver(vehicle.vendor) : undefined),
    [vehicle],
  );

  if (isPending || !vehicle) {
    return (
      <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
        <div className="relative z-10 max-w-3xl mx-auto">
          <p className="text-muted-foreground">{t("loading")}</p>
        </div>
      </main>
    );
  }

  if (!driver) {
    return (
      <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
        <div className="relative z-10 max-w-3xl mx-auto">
          <p className="text-destructive">
            {t("unknownVendor", { vendor: vehicle.vendor })}
          </p>
        </div>
      </main>
    );
  }

  async function handleSave() {
    if (!vehicle) return;
    // A rejected save used to throw out of here unhandled: the success toast
    // never fired and nothing else did either, so a failed save was silent and
    // looked identical to no interaction at all.
    const input = { id: vehicle.id, nickname, color: color || undefined, config: config as Json, image_url: imageUrl };
    try {
      fill(await withSettingsPin(() => save(input)));
      flashSaved();
    } catch (err) {
      // Cancelled at the PIN: the form keeps what was typed.
      toast.error(err instanceof PinNotEnteredError ? t("notSavedNoPin") : t("saveError"));
    }
  }

  async function handleDelete() {
    if (!vehicle) return;
    const carId = vehicle.id;
    try {
      await withSettingsPin(() => del(carId));
      goBackTo("/settings/vehicles");
      router.replace("/settings/vehicles");
    } catch (err) {
      toast.error(err instanceof PinNotEnteredError ? t("notDeletedNoPin") : t("deleteFailed"));
    }
  }

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
      <div className="relative z-10 max-w-3xl mx-auto flex flex-col gap-6">
        <PageHeader
          icon={Car}
          title={vehicle.nickname}
          backHref="/settings/vehicles"
          backLabel={tComponents("backTo", { target: tSettings("itemVehiclesLabel") })}
          actions={
            <>
              <ConfirmDestructive
                title={t("deleteDialogTitle")}
                description={t("confirmDelete", { name: vehicle.nickname })}
                onConfirm={handleDelete}
              >
                <Button variant="destructive" size="sm" className="min-h-11">
                  {t("delete")}
                </Button>
              </ConfirmDestructive>
              <SaveButton size="sm" className="min-h-[44px]" icon={Save} onClick={handleSave} saving={isSaving} saved={justSaved}>
                {t("save")}
              </SaveButton>
            </>
          }
        />

        <Card className="space-y-4 p-4 sm:p-6">
          <div className="space-y-2">
            <Label>{t("image")}</Label>
            <p className="text-sm text-muted-foreground">{t("imageHint")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            {imageUrl ? (
              <img src={imageUrl} alt={nickname} className="w-32 h-20 object-contain rounded-xl border border-border" />
            ) : (
              <div className="w-32 h-20 rounded-xl border border-dashed border-border flex items-center justify-center text-muted-foreground">
                <Car className="size-8" />
              </div>
            )}
            <div className="flex flex-col gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleImageChange}
                className="hidden"
              />
              <Button variant="outline" size="sm" className="min-h-11" onClick={() => fileInputRef.current?.click()} disabled={upload.isPending}>
                {upload.isPending ? t("uploading") : t("uploadImage")}
              </Button>
              {imageUrl && (
                <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setImageUrl(null)}>
                  {t("removeImage")}
                </Button>
              )}
            </div>
          </div>
        </Card>

        <Card>
          <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-6">
            <div className="flex flex-col gap-2">
              <Label htmlFor="vehicle-nickname">{t("nickname")}</Label>
              <Input className="h-11" id="vehicle-nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="vehicle-color">{t("color")}</Label>
              <Input
                id="vehicle-color"
                className="h-11"
                type="text"
                placeholder="#22c55e"
                value={color}
                onChange={(e) => setColor(e.target.value)}
              />
            </div>
          </div>
        </Card>

        <VehicleConfigForm
          vehicle={{ ...vehicle, config: config as typeof vehicle.config }}
          onConfigChange={(next) => setConfig(next as Record<string, unknown>)}
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link href="/settings/vehicles" data-way-back="">{t("back")}</Link>
          </Button>
          <div className="ml-auto flex flex-wrap justify-end gap-2 [&>button]:min-h-11">
            <ConfirmDestructive
              title={t("deleteDialogTitle")}
              description={t("confirmDelete", { name: vehicle.nickname })}
              onConfirm={handleDelete}
            >
              <Button variant="destructive">
                {t("delete")}
              </Button>
            </ConfirmDestructive>
            <SaveButton icon={Save} onClick={handleSave} saving={isSaving} saved={justSaved}>
              {t("save")}
            </SaveButton>
          </div>
        </div>
      </div>
      {pinPrompt}
    </main>
  );
}
