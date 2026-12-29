import type { WeatherLocation } from "@/hooks/use-weather";

/**
 * What a location typed into the picker (settings/city-location-picker.tsx)
 * amounts to.
 *
 *  - `empty`: nothing entered.
 *  - `incomplete`: one coordinate missing, or one that is not on the globe.
 *    Said to the person instead of saved or dropped.
 *  - `ok`: can be saved.
 */
export function checkLocation(location: WeatherLocation): "empty" | "incomplete" | "ok" {
  if (location.type === "city") return location.city?.trim() ? "ok" : "empty";
  const entered = [location.lat, location.lon].filter((n) => n != null && !Number.isNaN(n)).length;
  if (entered === 0) return "empty";
  const { lat, lon } = location;
  return entered === 2 && Math.abs(lat!) <= 90 && Math.abs(lon!) <= 180 ? "ok" : "incomplete";
}
