"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { motion } from "framer-motion";
import { Lock, ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useFamilyStore } from "@/stores/family-store";
import { useRouter } from "next/navigation";
import { isPinRequired, isUnlocked, grantUnlock, relockSettings, renewUnlock, RELOCK_EVENT, UNLOCK_EVENT } from "@/lib/pin-session";
import { useReturnFocus } from "@/lib/return-focus";
import { usePageTitle } from "@/hooks/use-page-title";
import { pinWaitMinutes, readPinCheck } from "@/lib/sign-in-failures";

const PIN_LENGTH = 4;

/** How often use of Settings renews the server's unlock (15 minutes, lib/settings-pin.ts). */
const SERVER_RENEW_MS = 60_000;
/** The wait before the next try after a renewal that got no answer. */
const SERVER_RENEW_RETRY_MS = 10_000;

/** What the prompt says under the digits: a wrong PIN, too many tries, or no answer to check against. */
type PinEntryError = "wrong" | "rateLimited" | "unavailable" | null;


interface PinGuardProps {
  children: React.ReactNode;
  /** Where to navigate when cancel is pressed. Defaults to "/" */
  cancelHref?: string;
}

/**
 * Shown when the PIN status request fails. Deliberately NOT the settings:
 * an unreachable backend is not permission to enter. Offers only the way out.
 */
function PinStatusUnavailable({ cancelHref }: { cancelHref: string }) {
  const t = useTranslations("components.pin");
  usePageTitle(t("statusUnavailableTitle"));
  const router = useRouter();
  return (
    <div className="flex min-h-page items-center justify-center p-6">
      <Card className="flex max-w-sm flex-col items-center gap-4 p-8 text-center">
        <span className="icon-badge" style={{ background: "hsl(var(--destructive) / 0.12)", color: "hsl(var(--destructive))" }}>
          <Lock className="size-6" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <p className="font-display text-lg font-semibold">{t("statusUnavailableTitle")}</p>
        <p className="text-sm text-muted-foreground">{t("statusUnavailableBody")}</p>
        <Button variant="outline" className="mt-1 gap-2" onClick={() => router.push(cancelHref)}>
          <ArrowLeft className="size-4" />
          {t("cancel")}
        </Button>
      </Card>
    </div>
  );
}

/**
 * Wraps content behind a 4-digit PIN entry screen.
 *
 * If no PIN is configured, children render immediately. An unlock lasts for the
 * settings visit and lapses when you leave or go idle — see lib/pin-session.ts
 * for why, and for what it used to do instead. When it lapses over an open
 * page, the PIN screen covers that page and the page stays mounted behind it,
 * so what was being typed is still there after the PIN.
 * Not on a wall screen: useReturnToDashboard leaves the page first, after the
 * same ten minutes.
 */
export function PinGuard({ children, cancelHref = "/" }: PinGuardProps) {
  const { family } = useFamilyStore();
  const t = useTranslations("components.pin");
  const queryClient = useQueryClient();
  const { data: status, isError } = useQuery({
    queryKey: ["pin-status", family?.id],
    queryFn: async (): Promise<{ set: boolean }> => {
      const res = await fetch(`/api/pin?family_id=${family!.id}`);
      if (!res.ok) throw new Error("Failed to load PIN status");
      return res.json();
    },
    enabled: !!family?.id,
  });
  // Whether a PIN exists is only KNOWN once the request has answered. Treating
  // "not known yet" as "no PIN" opens the settings: with `enabled: !!family?.id`
  // a disabled query reports isLoading === false in TanStack v5 (isLoading =
  // isPending && isFetching), so before the family store hydrates — and on any
  // request error — the old `!isLoading && !pinIsSet` test passed straight
  // through and rendered Settings with no prompt at all. This guard now fails
  // closed: it opens only on a positive answer that no PIN is set.
  const statusKnown = status !== undefined;
  const pinIsSet = !!status?.set;

  // Optimistic initial state from the stored unlock; reconciled against actual
  // PIN status once it loads (a PIN that was removed elsewhere clears it).
  const [unlocked, setUnlocked] = useState<boolean>(() => isUnlocked(family?.id));
  const [digits, setDigits] = useState<string[]>(Array(PIN_LENGTH).fill(""));
  const [error, setError] = useState<PinEntryError>(null);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const router = useRouter();

  // Reconciled during render, once per answer and family: a lapsed unlock
  // never shows the settings for the one frame an effect would have.
  const statusKey = statusKnown ? `${pinIsSet}:${family?.id ?? ""}` : null;
  const [reconciledFor, setReconciledFor] = useState<string | null>(null);
  if (statusKey !== null && statusKey !== reconciledFor) {
    setReconciledFor(statusKey);
    // Also the way in for a PIN just chosen on this page: saveSettingsPin
    // has recorded the unlock by the time the status says there is one.
    setUnlocked(pinIsSet && isUnlocked(family?.id));
  }

  /*
    The unlock lapses on its own while the screen is open.

    Leaving Settings is handled by `SettingsUnlockReaper` in providers.tsx,
    but a board can be left
    *on* a settings page just as easily as away from one — which is the case a
    navigation hook never sees. Re-checking on a timer closes it, and the check
    is cheap because it only reads one sessionStorage key.
  */
  useEffect(() => {
    if (!unlocked) return;
    const id = setInterval(() => {
      if (!isUnlocked(family?.id)) setUnlocked(false);
    }, 30_000);
    return () => clearInterval(id);
  }, [unlocked, family?.id]);

  /*
    Using Settings keeps it open. A tap, a key or the wheel starts the idle
    window again, here at once and on the server at most once a minute; the
    server's window is five minutes longer, so it is never the first to run
    out. Listening on the window, because dialogs render outside this tree.
  */
  const familyId = family?.id;
  useEffect(() => {
    if (!unlocked || !pinIsSet || !familyId) return;
    let nextRenewal = 0;
    const onUse = (event: Event) => {
      // Only a person's input counts, and only while the unlock still runs.
      if (!event.isTrusted || !renewUnlock(familyId)) return;
      const now = Date.now();
      if (now < nextRenewal) return;
      nextRenewal = now + SERVER_RENEW_MS;
      fetch("/api/pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ family_id: familyId, action: "renew" }),
      })
        .then(async (res) => {
          // Ended on the server, by a PIN change on another device.
          if (await isPinRequired(res)) relockSettings();
          else if (!res.ok) nextRenewal = Date.now() + SERVER_RENEW_RETRY_MS;
        })
        .catch(() => {
          nextRenewal = Date.now() + SERVER_RENEW_RETRY_MS;
        });
    };
    const events = ["pointerdown", "keydown", "wheel"] as const;
    const options = { capture: true, passive: true };
    for (const name of events) window.addEventListener(name, onUse, options);
    return () => {
      for (const name of events) window.removeEventListener(name, onUse, options);
    };
  }, [unlocked, pinIsSet, familyId]);

  /*
    The server refused a settings change for want of the PIN (a 403
    `pin_required`, see relockSettings in lib/pin-session.ts). Its unlock is
    the one that counts, so the screen follows it: back to the PIN entry,
    with the reason, and the PIN status refetched — the refusal may mean a
    PIN was set on another device while this one believed there was none.
  */
  useEffect(() => {
    const relock = () => {
      setUnlocked(false);
      setDigits(Array(PIN_LENGTH).fill(""));
      void queryClient.invalidateQueries({ queryKey: ["pin-status", family?.id] });
      toast.info(t("pinRequiredAgain"));
    };
    window.addEventListener(RELOCK_EVENT, relock);
    return () => window.removeEventListener(RELOCK_EVENT, relock);
  }, [queryClient, family?.id, t]);

  /*
    The PIN was accepted: here, or in the dialog a refused save opens over the
    page (settings-pin-retry.tsx). Both can be up at once when the PIN was
    changed on another device, and one entry answers both.
  */
  const letIn = useCallback(() => {
    setError(null);
    setDigits(Array(PIN_LENGTH).fill(""));
    setUnlocked(true);
    // What the page behind failed to load for want of the PIN.
    void queryClient.refetchQueries({ type: "active", predicate: (q) => q.state.status === "error" });
  }, [queryClient]);
  useEffect(() => {
    const unlock = () => {
      if (isUnlocked(family?.id)) letIn();
    };
    window.addEventListener(UNLOCK_EVENT, unlock);
    return () => window.removeEventListener(UNLOCK_EVENT, unlock);
  }, [letIn, family?.id]);

  /*
    The same refusal, arriving as a page load: signing in at Google comes back
    to /settings/google?error=pin_required. It is handled here and not on the
    page, because the page mounts only once the PIN has been entered, and would
    then throw away the unlock just given. After the listener above, so that
    it hears this.
  */
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("error") !== "pin_required") return;
    url.searchParams.delete("error");
    window.history.replaceState({}, "", url);
    relockSettings();
  }, []);

  // Open only on a positive answer that no PIN is configured, or an unlock.
  const open = (statusKnown && !pinIsSet) || unlocked;
  // The family whose settings this screen has shown: from then on a lock
  // covers the page instead of taking it away with everything typed on it.
  const [shownFor, setShownFor] = useState<string | null>(null);
  if (open && familyId && shownFor !== familyId) setShownFor(familyId);
  const covered = !open && !!familyId && shownFor === familyId;

  // Not known yet, or the status request failed: show nothing rather than the
  // settings. An error is not permission.
  if (!open && !covered && !statusKnown) {
    return isError ? <PinStatusUnavailable cancelHref={cancelHref} /> : null;
  }

  const entry = {
    digits,
    setDigits,
    error,
    setError,
    inputRefs,
    familyId: familyId ?? "",
    onSuccess: () => {
      // Heard above, except where the browser has no storage to keep it in.
      if (familyId) grantUnlock(familyId);
      if (!isUnlocked(familyId)) letIn();
    },
    onCancel: () => router.push(cancelHref),
  };

  if (!open && !covered) return <PinEntryScreen {...entry} />;

  return (
    <>
      <div className={covered ? "invisible contents" : "contents"} inert={covered}>
        {children}
      </div>
      {covered && (
        <DialogPrimitive.Root open>
          <DialogPrimitive.Portal>
            <PinCover>
              <PinEntryScreen {...entry} cover />
            </PinCover>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      )}
    </>
  );
}

/**
 * The PIN screen over a page that stays mounted. A modal dialog of its own,
 * so it also takes over from a dialog that was open on that page: the last
 * one opened holds the focus and hides the rest from assistive technology.
 * Opaque, and below the safety banner like every sheet.
 */
function PinCover({ children }: { children: React.ReactNode }) {
  const returnFocus = useReturnFocus();
  return (
    <DialogPrimitive.Content
      aria-describedby={undefined}
      data-testid="pin-cover"
      className="fixed inset-x-0 bottom-0 top-[var(--safety-banner-offset,0px)] z-50 overflow-y-auto bg-background outline-none"
      onEscapeKeyDown={(e) => e.preventDefault()}
      onInteractOutside={(e) => e.preventDefault()}
      onCloseAutoFocus={returnFocus}
    >
      {children}
    </DialogPrimitive.Content>
  );
}

function PinEntryScreen({
  digits,
  setDigits,
  error,
  setError,
  inputRefs,
  familyId,
  onSuccess,
  onCancel,
  cover = false,
}: {
  digits: string[];
  setDigits: (d: string[]) => void;
  error: PinEntryError;
  setError: (e: PinEntryError) => void;
  inputRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  familyId: string;
  onSuccess: () => void;
  onCancel: () => void;
  /** Over a mounted page (PinCover), which has the main landmark already. */
  cover?: boolean;
}) {
  const t = useTranslations("components.pin");
  usePageTitle(t("title"));
  const Screen = cover ? "div" : "main";
  const Title = cover ? DialogPrimitive.Title : "h2";
  const [verifying, setVerifying] = useState(false);
  const [waitMinutes, setWaitMinutes] = useState(1);
  // Focus first input on mount
  useEffect(() => {
    inputRefs.current[0]?.focus();
  }, [inputRefs]);

  // Back to the first digit once the boxes are enabled again: they are
  // disabled while the PIN is checked, and a disabled box takes no focus.
  useEffect(() => {
    if (!verifying && (error === "rateLimited" || error === "unavailable")) inputRefs.current[0]?.focus();
  }, [verifying, error, inputRefs]);

  // A plain function: it is only called from the input handlers, and the
  // memo it used to have was rebuilt on every render anyway, because
  // onSuccess is a new function from the parent each time.
  const checkPin = async (newDigits: string[]) => {
    const entered = newDigits.join("");
    if (entered.length !== PIN_LENGTH || verifying) return;
    setVerifying(true);
    setError(null);
    try {
      const res = await fetch("/api/pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ family_id: familyId, action: "verify", pin: entered }),
      });
      // Only `valid: false` is a wrong PIN. Any other failure (a server
      // error, no session) used to read as "Wrong PIN" too, and sent people
      // trying digits that were right all along.
      const outcome = await readPinCheck(res);
      if (outcome === "valid") {
        onSuccess();
        return;
      }
      if (outcome === "rateLimited" || outcome === "unavailable") {
        if (outcome === "rateLimited") setWaitMinutes(pinWaitMinutes(res));
        setError(outcome);
        setDigits(Array(PIN_LENGTH).fill(""));
        return;
      }
      setError("wrong");
      setTimeout(() => {
        setDigits(Array(PIN_LENGTH).fill(""));
        setError(null);
        inputRefs.current[0]?.focus();
      }, 600);
    } catch (err) {
      // The request never got an answer: the network, not the PIN.
      console.error("pin-guard: verify failed:", err);
      setError("unavailable");
      setDigits(Array(PIN_LENGTH).fill(""));
    } finally {
      setVerifying(false);
    }
  };

  const handleChange = (index: number, value: string) => {
    // Only accept digits
    const digit = value.replace(/\D/g, "").slice(-1);
    const newDigits = [...digits];
    newDigits[index] = digit;
    setDigits(newDigits);

    if (digit && index < PIN_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }

    checkPin(newDigits);
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent) => {
    if (e.key === "Backspace" && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, PIN_LENGTH);
    if (!pasted) return;
    const newDigits = Array(PIN_LENGTH).fill("");
    for (let i = 0; i < pasted.length; i++) {
      newDigits[i] = pasted[i];
    }
    setDigits(newDigits);
    const nextFocus = Math.min(pasted.length, PIN_LENGTH - 1);
    inputRefs.current[nextFocus]?.focus();
    checkPin(newDigits);
  };

  return (
    <Screen className="min-h-screen flex items-center justify-center p-4 relative safe-area-inset">
      <div className="fixed inset-0 bg-gradient-to-b from-background via-background to-month-primary/5 pointer-events-none" />
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="relative z-10 w-full max-w-sm"
      >
        <Card className="p-8">
          <div className="flex flex-col items-center gap-6">
            <div className="p-3 rounded-xl bg-month-primary/10">
              <Lock className="size-8 text-month-primary" strokeWidth={1.5} />
            </div>
            <div className="text-center">
              <Title className="text-xl font-display font-light mb-1">{t("title")}</Title>
              <p className="text-sm text-muted-foreground">
                {t("description")}
              </p>
            </div>

            <div className="flex gap-3" onPaste={handlePaste}>
              {digits.map((digit, i) => (
                <input
                  key={i}
                  ref={(el) => { inputRefs.current[i] = el; }}
                  type="password"
                  inputMode="numeric"
                  maxLength={1}
                  // CodeInput labels each of its cells; these had no accessible
                  // name at all, so a screen-reader user met four unlabelled
                  // password fields (audit KB-62).
                  aria-label={t("digitAria", { position: i + 1 })}
                  value={digit}
                  onChange={(e) => handleChange(i, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(i, e)}
                  className={`w-14 h-16 text-center text-2xl font-mono rounded-xl border-2 bg-background/50 outline-none transition-all duration-200 ${
                    error === "wrong"
                      ? "border-destructive animate-shake"
                      : digit
                      ? "border-month-primary"
                      : "border-border focus:border-month-primary/60"
                  }`}
                  autoComplete="off"
                  disabled={verifying}
                />
              ))}
            </div>

            {error && (
              <motion.p
                role="alert"
                initial={{ opacity: 0, y: -5 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-sm text-destructive"
              >
                {error === "rateLimited"
                  ? t("pinRateLimited", { minutes: waitMinutes })
                  : error === "unavailable"
                    ? t("pinUnavailable")
                    : t("incorrect")}
              </motion.p>
            )}

            <Button
              variant="ghost"
              className="text-muted-foreground hover:text-foreground gap-2"
              onClick={onCancel}
            >
              <ArrowLeft className="size-4" />
              {t("cancel")}
            </Button>
          </div>
        </Card>
      </motion.div>
    </Screen>
  );
}
