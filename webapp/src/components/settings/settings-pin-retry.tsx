"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PinDigits, pinDialog, pinDialogBody, type PinDigitsHandle } from "@/components/settings/pin-digits";
import { cn } from "@/lib/utils";
import { grantUnlock, UNLOCK_EVENT } from "@/lib/pin-session";
import { PinLimitedError, pinWaitMinutes, readPinCheck, type PinCheck } from "@/lib/sign-in-failures";
import { useFamilyStore } from "@/stores/family-store";
import { useQuery } from "@tanstack/react-query";

/** The server refused for want of the settings PIN (a 403 `pin_required`, thrown as this message by the hooks). */
export function isPinRequiredError(err: unknown): boolean {
  return err instanceof Error && err.message === "pin_required";
}

/** The person was asked for the PIN and cancelled: nothing was saved. */
export class PinNotEnteredError extends Error {
  constructor() {
    super("pin_not_entered");
    this.name = "PinNotEnteredError";
  }
}

/**
 * A settings change the server refuses for want of the settings PIN, asked
 * for in place and then made: the same request once more.
 *
 * The usual answer to a `pin_required` is `relockSettings()`, which puts
 * PinGuard's PIN screen back up over the page; the change then has to be
 * made again. On a form that is one step too many. Here the PIN is asked in a
 * dialog over the page, the server unlock is recorded by `/api/pin`'s verify
 * like PinGuard's, and the change goes through without being typed again. Cancel leaves the
 * form as it was; the caller says it was not saved.
 *
 * `withSettingsPin(action)` runs `action`; on `pin_required` it asks, and
 * after a right PIN runs `action` once more, whose answer (or error) is the
 * result. Cancelled: it rejects with `PinNotEnteredError`. Render `pinPrompt`.
 */
export function useSettingsPinRetry(): {
  withSettingsPin: <T>(action: () => Promise<T>) => Promise<T>;
  pinPrompt: ReactNode;
} {
  const [open, setOpen] = useState(false);
  // Each prompt is a fresh dialog (its key): no error or check left over from the last one.
  const [prompt, setPrompt] = useState(0);
  const answer = useRef<((entered: boolean) => void) | null>(null);

  const settle = useCallback((entered: boolean) => {
    const resolve = answer.current;
    answer.current = null;
    setOpen(false);
    resolve?.(entered);
  }, []);

  // PinGuard can ask at the same time (a tap on Save also renews the unlock,
  // which is refused too). The PIN entered there counts here.
  useEffect(() => {
    const onUnlock = () => settle(true);
    window.addEventListener(UNLOCK_EVENT, onUnlock);
    return () => window.removeEventListener(UNLOCK_EVENT, onUnlock);
  }, [settle]);

  const withSettingsPin = useCallback(async <T,>(action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (err) {
      if (!isPinRequiredError(err)) throw err;
    }
    // One prompt at a time: a second refusal while one is up answers the first "no".
    answer.current?.(false);
    const entered = await new Promise<boolean>((resolve) => {
      answer.current = resolve;
      setPrompt((n) => n + 1);
      setOpen(true);
    });
    if (!entered) throw new PinNotEnteredError();
    return action();
  }, []);

  const pinPrompt = (
    <SettingsPinDialog key={prompt} open={open} onUnlocked={() => settle(true)} onCancel={() => settle(false)} />
  );
  return { withSettingsPin, pinPrompt };
}

/**
 * The settings PIN asked FOR one action, every time: a parent's decision
 * outside Settings -- Yes / No on the Rewards page -- where the screen is a
 * shared wall panel, so an unlock left over from a Settings visit must not
 * let a child's tap through without the PIN being typed.
 *
 * `withPin(send)` opens the PIN dialog and hands the typed PIN to `send`,
 * which makes the request with the PIN in it (the decide route checks it,
 * rate limited as /api/pin, and stores nothing). The PIN unlocks nothing:
 * /api/pin is not called, so neither the browser's settings unlock
 * (grantUnlock) nor the server's is written, and "Verwalten" on the same
 * screen asks again. `send` answers "valid" (done: the dialog closes,
 * withPin resolves true), "wrong" / "unavailable" (said in the dialog, type
 * again), or throws: a PinLimitedError is said in the dialog too, with how
 * long to wait; any other closes it, and withPin rejects with that error.
 * Cancel resolves false.
 */
export function useSettingsPinPrompt(description?: string): {
  withPin: (send: (pin: string) => Promise<PinCheck>) => Promise<boolean>;
  /** false: the family has no PIN, there is nothing to ask. Unknown (loading, failed): ask. */
  pinSet: boolean | undefined;
  pinPrompt: ReactNode;
} {
  const familyId = useFamilyStore((s) => s.family?.id);
  const { data: status } = useQuery({
    queryKey: ["pin-status", familyId],
    queryFn: async (): Promise<{ set: boolean }> => {
      const res = await fetch(`/api/pin?family_id=${familyId}`);
      if (!res.ok) throw new Error("Failed to load PIN status");
      return res.json();
    },
    enabled: !!familyId,
  });
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState(0);
  const answer = useRef<{ resolve: (done: boolean) => void; reject: (err: unknown) => void } | null>(null);
  const sender = useRef<((pin: string) => Promise<PinCheck>) | null>(null);

  const settle = useCallback((outcome: { done: boolean } | { error: unknown }) => {
    const pending = answer.current;
    answer.current = null;
    setOpen(false);
    if (!pending) return;
    if ("error" in outcome) pending.reject(outcome.error);
    else pending.resolve(outcome.done);
  }, []);

  const withPin = useCallback((send: (pin: string) => Promise<PinCheck>): Promise<boolean> => {
    answer.current?.resolve(false);
    sender.current = send;
    return new Promise<boolean>((resolve, reject) => {
      answer.current = { resolve, reject };
      setPrompt((n) => n + 1);
      setOpen(true);
    });
  }, []);

  const pinPrompt = (
    <SettingsPinDialog
      key={prompt}
      open={open}
      description={description}
      submit={(pin) => (sender.current ? sender.current(pin) : Promise.resolve<PinCheck>("unavailable"))}
      onUnlocked={() => settle({ done: true })}
      onCancel={() => settle({ done: false })}
      onFailed={(error) => settle({ error })}
    />
  );
  return { withPin, pinSet: status?.set, pinPrompt };
}

/** The dialog itself, for a caller that keeps its own prompt state. */
export function SettingsPinDialog({
  open,
  submit,
  description,
  onUnlocked,
  onCancel,
  onFailed,
}: {
  open: boolean;
  /**
   * Left out: the PIN unlocks Settings (/api/pin verify, then the browser's
   * unlock), as PinGuard does. Given: the PIN goes to `submit` instead and
   * unlocks nothing (useSettingsPinPrompt).
   */
  submit?: (pin: string) => Promise<PinCheck>;
  /** What the PIN is for; the settings change's own wording when left out. */
  description?: string;
  onUnlocked: () => void;
  onCancel: () => void;
  /** `submit` threw: not a PIN problem, the caller says what happened. */
  onFailed?: (error: unknown) => void;
}) {
  const t = useTranslations("components.pin");
  const familyId = useFamilyStore((s) => s.family?.id);
  const digits = useRef<PinDigitsHandle>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<Exclude<PinCheck, "valid"> | null>(null);
  const [waitMinutes, setWaitMinutes] = useState(1);
  // Whether this prompt is still the one asking. A check that answers after
  // Cancel (or after the next prompt replaced this one) neither unlocks nor
  // settles anything.
  const asking = useRef(open);
  useEffect(() => {
    asking.current = open;
    return () => {
      asking.current = false;
    };
  }, [open]);

  const cancel = () => {
    asking.current = false;
    onCancel();
  };

  const check = async (pin: string) => {
    if (checking) return;
    if (!familyId) {
      // No family on this screen to check the PIN for: say so, rather than nothing.
      setError("unavailable");
      digits.current?.reset();
      return;
    }
    setChecking(true);
    setError(null);
    let outcome: PinCheck;
    if (submit) {
      try {
        outcome = await submit(pin);
      } catch (err) {
        if (!asking.current) return;
        if (!(err instanceof PinLimitedError)) {
          setChecking(false);
          onFailed?.(err);
          return;
        }
        outcome = "rateLimited";
        setWaitMinutes(err.minutes);
      }
    } else {
      try {
        const res = await fetch("/api/pin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ family_id: familyId, action: "verify", pin }),
        });
        outcome = await readPinCheck(res);
        if (outcome === "rateLimited") setWaitMinutes(pinWaitMinutes(res));
      } catch {
        outcome = "unavailable";
      }
    }
    if (!asking.current) return;
    setChecking(false);
    if (outcome === "valid") {
      if (!submit) grantUnlock(familyId);
      onUnlocked();
      return;
    }
    setError(outcome);
    digits.current?.reset();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) cancel();
      }}
    >
      <DialogContent className={cn(pinDialog, "sm:max-w-sm")}>
        <div className={pinDialogBody}>
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>{description ?? t("retryDescription")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-3 pt-2">
            <PinDigits ref={digits} onComplete={check} disabled={checking} idPrefix="settings-pin-retry" />
            <p className="min-h-5 text-sm text-destructive" role="status">
              {checking ? (
                <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
              ) : error === "rateLimited" ? (
                t("pinRateLimited", { minutes: waitMinutes })
              ) : error === "unavailable" ? (
                t("pinUnavailable")
              ) : error === "wrong" ? (
                t("incorrect")
              ) : null}
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={cancel}>
            {t("cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
