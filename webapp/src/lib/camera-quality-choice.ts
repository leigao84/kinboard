import type { QualityChoice } from "@/lib/camera-quality";

/**
 * Automatic, High or Low for the cameras on this device. Per device, not per
 * family or camera: a phone may stay on Low while the kitchen wall is on
 * Automatic, and what decides is the device's connection.
 */
const KEY = "tiedenwerk.camera-quality";
const CHANGED = "tiedenwerk:camera-quality-change";

export function readQualityChoice(): QualityChoice {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === "high" || value === "low" ? value : "auto";
  } catch {
    return "auto";
  }
}

export function setQualityChoice(choice: QualityChoice): void {
  try {
    if (choice === "auto") window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, choice);
  } catch {
    /* a full or blocked storage: the choice does not stick */
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** Also hears a choice made in another tab. */
export function subscribeQualityChoice(changed: () => void): () => void {
  window.addEventListener(CHANGED, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(CHANGED, changed);
    window.removeEventListener("storage", changed);
  };
}
