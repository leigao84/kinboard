"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "sonner";
import { CloudSun } from "lucide-react";
import { WizardHeading } from "@/components/setup/wizard-heading";
import { WizardProgress } from "@/components/setup/wizard-progress";
import { WizardStepFooter } from "@/components/setup/wizard-step-footer";
import { useUpdateSetting } from "@/hooks/use-queries";
import { useWeather, useWeatherLocation, type WeatherLocation } from "@/hooks/use-weather";
import { WeatherKeyCard } from "@/components/settings/install-key-cards";
import { CityLocationPicker } from "@/components/settings/city-location-picker";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { checkLocation } from "@/lib/weather-location";

const NOTHING: WeatherLocation = { type: "city", city: "" };

export default function SetupWeatherPage() {
  const t = useTranslations("setup.weather");
  const { data: savedLocation } = useWeatherLocation();
  // Null until something is entered here: the step shows what is saved.
  const [entered, setEntered] = useState<WeatherLocation | null>(null);
  const [incomplete, setIncomplete] = useState(false);
  const locationValue = entered ?? savedLocation ?? NOTHING;
  const update = useUpdateSetting<WeatherLocation>();
  const { data: weather } = useWeather();
  const apiKeyMissing = weather === null;

  const handleNext = async () => {
    if (!entered) return;
    const state = checkLocation(locationValue);
    if (state === "empty") return;
    if (state === "incomplete") {
      setIncomplete(true);
      throw new Error("Incomplete weather location");
    }

    const value: WeatherLocation =
      locationValue.type === "city"
        ? { type: "city", city: locationValue.city!.trim() }
        : locationValue;

    try {
      await update.mutateAsync({
        key: SETTINGS_KEYS.weatherLocation,
        value,
      });
    } catch (err) {
      console.error("setup/weather: save failed:", err);
      toast.error(t("saveError"));
      throw err;
    }
  };

  return (
    <>
      <WizardProgress current="weather" />
      <Card><CardContent className="p-4 sm:p-6 md:p-8">
        <WizardHeading icon={CloudSun} title={t("title")} description={t("description")} />

        {/* Set here, for this family, when the server has no key (RFC-023 §4.4). */}
        {apiKeyMissing && <WeatherKeyCard />}

        <div className="mt-5 [overflow-wrap:anywhere] [&_button]:whitespace-normal">
          <CityLocationPicker
            value={locationValue}
            onChange={(next) => {
              setEntered(next);
              setIncomplete(false);
            }}
            incomplete={incomplete}
          />
        </div>
      </CardContent></Card>

      <WizardStepFooter
        step="weather"
        onNextClick={handleNext}
        disabled={update.isPending}
      />
    </>
  );
}
