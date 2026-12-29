"use client";

import { useEffect, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { openAfresh } from "@/lib/page-memory";
import { useTranslations } from "next-intl";

interface ShortcutConfig {
  key: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  action: () => void;
  description: string;
}

/**
 * The letter a key press stands for. With Alt held, a Mac's Option key types a
 * special character instead ("†" for T, a dead key for E), and a non-Latin
 * layout has no Latin letter to give; there the key's position decides. A
 * layout that does give a Latin letter keeps it, wherever that key sits.
 */
function pressedKey(event: KeyboardEvent): string {
  const key = event.key.toLowerCase();
  if (!event.altKey || /^[a-z0-9]$/.test(key)) return key;
  return /^Key([A-Z])$/.exec(event.code)?.[1].toLowerCase() ?? key;
}

/** Apple keyboards call the Alt key Option. */
function altKeyName(): string {
  return typeof navigator !== "undefined" && /^(Mac|iPhone|iPad)/.test(navigator.platform) ? "Option" : "Alt";
}

/**
 * Hook for global keyboard shortcuts
 * Provides navigation shortcuts and custom action bindings
 */
export function useKeyboardShortcuts(customShortcuts: ShortcutConfig[] = []) {
  const router = useRouter();

  // Default navigation shortcuts (Alt + key) - memoized to keep stable references
  // Note: descriptions below are internal matcher-only strings, never rendered to users
  const navigationShortcuts = useMemo<ShortcutConfig[]>(() => {
    const open = (path: string) => () => {
      openAfresh(path);
      router.push(path);
    };
    return [
    { key: "h", altKey: true, action: open("/"), description: "Home" },
    { key: "c", altKey: true, action: open("/calendar"), description: "Calendar" },
    { key: "t", altKey: true, action: open("/todos"), description: "Tasks" },
    { key: "e", altKey: true, action: open("/shopping"), description: "Shopping" },
    { key: "b", altKey: true, action: open("/birthdays"), description: "Birthdays" },
    { key: "s", altKey: true, action: open("/settings"), description: "Settings" },
  ];
  }, [router]);

  const allShortcuts = useMemo(() => [...navigationShortcuts, ...customShortcuts], [navigationShortcuts, customShortcuts]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      // Don't trigger shortcuts when typing in input fields
      const target = event.target as HTMLElement;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable
      ) {
        return;
      }

      // Cmd (or the Windows key) with a letter belongs to the browser or system.
      if (event.metaKey) return;

      const pressed = pressedKey(event);
      for (const shortcut of allShortcuts) {
        const keyMatch = pressed === shortcut.key.toLowerCase();
        const ctrlMatch = shortcut.ctrlKey ? event.ctrlKey : !event.ctrlKey;
        const altMatch = shortcut.altKey ? event.altKey : !event.altKey;
        const shiftMatch = shortcut.shiftKey ? event.shiftKey : !event.shiftKey;

        if (keyMatch && ctrlMatch && altMatch && shiftMatch) {
          event.preventDefault();
          shortcut.action();
          return;
        }
      }
    },
    [allShortcuts]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  return { shortcuts: allShortcuts };
}

/**
 * Hook to show keyboard shortcuts help dialog
 */
export function useShortcutsHelp() {
  const t = useTranslations("components.shortcuts");
  const alt = altKeyName();
  const shortcuts = [
    { keys: `${alt} + H`, description: t("navHome") },
    { keys: `${alt} + C`, description: t("navCalendar") },
    { keys: `${alt} + T`, description: t("navTodos") },
    { keys: `${alt} + E`, description: t("navShopping") },
    { keys: `${alt} + B`, description: t("navBirthdays") },
    { keys: `${alt} + S`, description: t("navSettings") },
    { keys: "Shift + ← ↑ ↓ →", description: t("moveEvent") },
    { keys: "Tab", description: t("nextElement") },
    { keys: "Shift + Tab", description: t("prevElement") },
    { keys: "Enter / Space", description: t("activate") },
    { keys: "Escape", description: t("close") },
  ];
  return { shortcuts };
}
