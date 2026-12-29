"use client";

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";
import { Car } from "lucide-react";
import { useTranslations } from "next-intl";
import { useVehicles } from "@/hooks/use-vehicles";
import { useScreensaverCovers } from "@/hooks/use-screensaver-covers";
import { useIsPluginEnabled } from "@/hooks/use-enabled-plugins";
import { VehicleCompact } from "@/plugins/vehicles/components/vehicle-compact";
import { PluginDiscoverCard } from "./plugin-discover-card";

const ROTATE_INTERVAL_MS = 8000;

export function VehiclesWidget() {
  const t = useTranslations("dashboard.pluginDiscover");
  const enabled = useIsPluginEnabled("vehicles");
  const { data: vehicles = [] } = useVehicles();
  const [activeIdx, setActiveIdx] = useState(0);

  const covered = useScreensaverCovers();
  useEffect(() => {
    if (covered || vehicles.length <= 1) return;
    const id = setInterval(() => {
      setActiveIdx((i) => (i + 1) % vehicles.length);
    }, ROTATE_INTERVAL_MS);
    return () => clearInterval(id);
  }, [covered, vehicles.length]);

  if (!enabled) {
    return (
      <PluginDiscoverCard
        pluginId="vehicles"
        icon={Car}
        title={t("vehiclesName")}
        description={t("vehiclesDisabled")}
        ctaLabel={t("enableCta")}
        ctaHref="/settings/plugins"
      />
    );
  }
  if (vehicles.length === 0) {
    return (
      <PluginDiscoverCard
        pluginId="vehicles"
        icon={Car}
        title={t("vehiclesName")}
        description={t("vehiclesEmpty")}
        ctaLabel={t("addCta")}
        ctaHref="/vehicles"
      />
    );
  }

  // Clamp activeIdx if vehicles list shrank
  const safeIdx = activeIdx >= vehicles.length ? 0 : activeIdx;
  const v = vehicles[safeIdx];

  return (
    <Link href="/vehicles" prefetch={false} className="block h-full">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={v.id}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.3 }}
        >
          <VehicleCompact vehicle={v} />
        </motion.div>
      </AnimatePresence>
    </Link>
  );
}
