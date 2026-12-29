import type { SetupState } from "@/hooks/use-setup-state";

/**
 * The first-run steps as a list with what is done: on Home until the wizard
 * is finished, on the wizard's last page, and on Home after it while
 * something was skipped (components/getting-started-checklist.tsx).
 */
export function setupChecklist(state: SetupState) {
  return [
    { key: "region", done: state.has_holiday_region, href: "/setup/region" },
    { key: "people", done: state.has_people, href: "/setup/people" },
    { key: "calendar", done: state.has_calendar, href: "/setup/calendar" },
    { key: "homeassistant", done: state.has_home_assistant, href: "/setup/homeassistant" },
    { key: "weather", done: state.has_weather_location, href: "/setup/weather" },
    // Unknown (the read failed): not offered rather than shown undone.
    ...(state.has_push === undefined ? [] : [{ key: "push", done: state.has_push, href: "/setup/push" } as const]),
    ...(state.has_pin === undefined ? [] : [{ key: "pin", done: state.has_pin, href: "/setup/pin" } as const]),
  ] as const;
}
