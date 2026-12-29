"use client";

import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useLocale, useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent } from "@/components/ui/card";
import { CodeInput } from "@/components/code-input";
import {
  ArrowRight,
  Sparkles,
  RefreshCw,
  Play,
  ArrowUpRight,
  Plus,
  KeyRound,
  Upload,
  Loader2,
  AlertCircle,
  CalendarDays,
  House,
  ShieldCheck,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { safeNextPath } from "@/components/auth-guard";
import { useJoinFamily, useCreateFamilyWithDevice, useFindRecognizedDevice, useQuickRejoin } from "@/hooks/use-queries";
import { codeFromHash } from "@/lib/join-link";
import { postLocale } from "@/lib/locale-client";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { BrandLogo } from "@/components/brand-logo";
import { joinFailureMessageKey } from "@/lib/sign-in-failures";
import { projectLinks } from "@/lib/project-links";
import { restoreLines } from "@/lib/backup/restore-report";
import { uploadArchive } from "@/lib/backup/upload-client";
import { useRestoreReport } from "@/stores/restore-report";
import { usePageTitle } from "@/hooks/use-page-title";

interface RecognizedDevice {
  device: {
    id: string;
    name: string;
    last_seen: string;
  };
  family: {
    id: string;
    name: string;
  };
}

/** A restore the server refused, carrying its reason for the person restoring. */
class RestoreError extends Error {}

export default function JoinPage() {
  const t = useTranslations("join");
  usePageTitle(t("tabJoin"));
  const locale = useLocale();
  const common = useTranslations("common");
  const [mode, setMode] = useState<"join" | "create">("join");
  // Welcome gate: until the user picks a CTA (or is recognized / fresh-install
  // forced into create), show the welcome hero instead of a form.
  const [modeChosen, setModeChosen] = useState(false);
  const [codeCells, setCodeCells] = useState<string[]>([]);
  const joinCode = codeCells.join("");
  const [familyName, setFamilyName] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [wallScreen, setWallScreen] = useState(false);
  const [error, setError] = useState("");
  const [restoring, setRestoring] = useState(false);
  // A backup archive's upload: the share sent so far (0..1), then null while
  // the server restores it.
  const [restoreSent, setRestoreSent] = useState<number | null>(null);
  const restoreInputRef = useRef<HTMLInputElement>(null);

  // Only an explicitly configured demo offers the sample household.
  const { data: demoCode, isLoading: checkingDemo } = useQuery({
    queryKey: ["demo-code"],
    queryFn: async (): Promise<string | null> => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      try {
        const r = await fetch("/api/demo", { signal: controller.signal });
        if (!r.ok) return null;
        const data = await r.json();
        return typeof data.code === "string" && data.code.trim() ? data.code.trim() : null;
      } finally {
        window.clearTimeout(timeout);
      }
    },
    staleTime: 60 * 60 * 1000,
    retry: false,
  });

  // Recognise only the device ID saved in this browser.
  const [recognizedDevices, setRecognizedDevices] = useState<RecognizedDevice[]>([]);
  const [isCheckingDevice, setIsCheckingDevice] = useState(true);

  // Fresh-install detection: when no families exist yet, default to "Create"
  // mode and surface a welcome message instead of asking for a code that
  // doesn't exist.
  const [isFreshInstall, setIsFreshInstall] = useState(false);
  const [checkingSetup, setCheckingSetup] = useState(true);
  // The server already has a family and takes no new ones
  // (TIEDENWERK_ALLOW_NEW_FAMILIES unset): only joining is offered.
  const [newFamiliesAllowed, setNewFamiliesAllowed] = useState<boolean>();
  const creationClosed = !isFreshInstall && newFamiliesAllowed === false;
  // This page came over plain http from the internet, where the server
  // refuses sign-ins (lib/transport-guard.ts): say so up front.
  const [signInRefused, setSignInRefused] = useState(false);

  const router = useRouter();
  const searchParams = useSearchParams();
  const joinFamily = useJoinFamily();
  const createFamily = useCreateFamilyWithDevice();
  const findRecognizedDevice = useFindRecognizedDevice();
  const quickRejoin = useQuickRejoin();

  const loading = joinFamily.isPending || createFamily.isPending || quickRejoin.isPending;

  const recognize = findRecognizedDevice.mutateAsync;
  useEffect(() => {
    let cancelled = false;
    const finish = (devices?: RecognizedDevice[] | null) => {
      if (cancelled) return;
      cancelled = true;
      if (devices?.length) setRecognizedDevices(devices);
      setIsCheckingDevice(false);
    };
    // A slow recognition request must not replace a code already being entered.
    const timeout = window.setTimeout(finish, 5000);
    recognize().then(finish, () => finish()).finally(() => window.clearTimeout(timeout));
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [recognize]);

  // Scanned from a QR code (lib/join-link.ts): the form, with the code filled
  // in. Joining still takes a tap, and the code leaves the address bar and
  // the history. {} rather than the old state: Next.js then takes the new
  // address over, and does not write the old one back later.
  useEffect(() => {
    const code = codeFromHash(window.location.hash);
    if (!code) return;
    window.history.replaceState({}, "", window.location.pathname + window.location.search);
    setCodeCells([...code]);
    setModeChosen(true);
  }, []);

  // Detect fresh install — flip to "create" mode if no families exist
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    fetch("/api/setup/status", { signal: controller.signal })
      .then((r) => r.json())
      .then((data: { hasFamilies?: boolean; newFamiliesAllowed?: boolean; signInRefused?: boolean }) => {
        if (cancelled) return;
        if (data.signInRefused === true) setSignInRefused(true);
        setNewFamiliesAllowed(data.newFamiliesAllowed);
        if (data.hasFamilies !== false && data.newFamiliesAllowed === false) {
          setMode("join");
        }
        if (data.hasFamilies === false) {
          setIsFreshInstall(true);
          setMode("create");
          setModeChosen(true);
        }
      })
      .catch(() => {
        // Network/API error → leave defaults; never push the user into
        // "Create" mode unless we're sure the database is empty.
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (!cancelled) setCheckingSetup(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  // The form's first field takes focus when a button opened the form, and
  // again after a failed try: the button pressed is gone or was disabled
  // meanwhile, and focus fell to the top of the page.
  const focusForm = useRef(false);
  useEffect(() => {
    if (!focusForm.current || !modeChosen || loading) return;
    focusForm.current = false;
    document.getElementById(mode === "join" ? "join-code" : "create-family-name")?.focus();
  }, [modeChosen, mode, loading, error]);
  const openForm = (next: "join" | "create") => {
    focusForm.current = true;
    setError("");
    setMode(next);
    setModeChosen(true);
  };

  // Quick rejoin handler
  const handleQuickRejoin = async (deviceId: string) => {
    setError("");
    try {
      await quickRejoin.mutateAsync({ deviceId });
    } catch {
      setMode("join");
      setModeChosen(true);
      setError(t("rejoinError"));
      setRecognizedDevices([]); // Clear recognition on error
    }
  };

  const connect = async (code: string, name: string) => {
    if (loading || signInRefused) return;
    setError("");
    try {
      await joinFamily.mutateAsync({ joinCode: code, deviceName: name, wallScreen });
      // AuthGuard owns the redirect, including the requested page and setup.
    } catch (err) {
      focusForm.current = true;
      setError(t(joinFailureMessageKey(err)));
    }
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    if (joinCode.length === 6) void connect(joinCode, deviceName.trim() || t("deviceNameDefault"));
  };

  // Restore from a Tiedenwerk export file. /api/import already creates the
  // new family server-side (fresh id + join_code); joining it here is
  // functionally the same device-registration business logic handleCreate
  // triggers after its own family insert — useJoinFamily just looks the
  // family up by join_code instead of inserting it — so we reuse that hook
  // rather than duplicating device-registration code, then back-fill the
  // locale exactly like handleCreate does for a brand-new family.
  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || restoring) return;
    setRestoring(true);
    try {
      // A backup archive (.zip, Download backup since #698) goes up as it
      // is, in parts, with its progress shown; a .json backup from before
      // goes the way it always went.
      const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
      const isArchive = head[0] === 0x50 && head[1] === 0x4b; // "PK"
      let status: number;
      let answer: string;
      if (isArchive) {
        setRestoreSent(0);
        ({ status, answer } = await uploadArchive(file, setRestoreSent));
      } else {
        const text = await file.text();
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new Error("Backup file is not valid JSON");
        }
        const res = await fetch("/api/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed),
        });
        status = res.status;
        answer = await res.text();
      }
      const body = (() => {
        try {
          return JSON.parse(answer) as Record<string, unknown>;
        } catch {
          return null;
        }
      })();
      if (status < 200 || status >= 300) {
        // The server says what was wrong (an old format, a table that
        // wouldn't insert, the size, too many attempts); without it the only
        // message was "is this a Tiedenwerk backup file?" for every failure,
        // which left a family that had just lost its data guessing (#458).
        // A refusal (no new families here, plain http from the internet)
        // carries a sentence for a person in `message`; prefer it to the code.
        // A table that would not go in also carries the correlation id of
        // the server log line that says why.
        if (body?.error === "backup_newer") {
          throw new RestoreError(t("restoreNewer", { version: String(body.version || "?") }));
        }
        const reason = [body?.message ?? body?.error, body?.table && `(${body.table})`, body?.correlationId && `[${body.correlationId}]`]
          .filter(Boolean)
          .join(" ");
        throw new RestoreError(reason || `HTTP ${status}`);
      }
      const result = body as unknown as {
        family_id: string;
        join_code: string;
        name: string;
        notices?: unknown;
      };

      await joinFamily.mutateAsync({
        joinCode: result.join_code,
        deviceName: deviceName.trim() || t("deviceNameDefault"),
        wallScreen,
      });
      // Best-effort, same as handleCreate — never blocks or fails the flow.
      postLocale(locale, result.family_id).catch(() => {});

      // Over the page that comes next: joining leaves this one at once.
      useRestoreReport.getState().show(restoreLines(result.notices));
      router.push(safeNextPath(searchParams.get("next")));
    } catch (err) {
      console.error("join: restore from backup failed:", err);
      toast.error(t("restoreFailed"), {
        description: err instanceof Error && err.message ? err.message : undefined,
        duration: 20_000,
      });
    } finally {
      setRestoring(false);
      setRestoreSent(null);
      // Reset so the same file can be re-selected after a failed attempt
      // (browsers don't re-fire onChange for an unchanged input value).
      e.target.value = "";
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    try {
      const { family } = await createFamily.mutateAsync({
        familyName: familyName.trim(),
        deviceName: deviceName.trim() || t("deviceNameDefault"),
        wallScreen,
      });
      // Best-effort: back-fill the family-level locale setting so
      // server-generated push notifications match the UI language the
      // family onboarded in. Must never block or fail the join flow.
      postLocale(locale, family.id).catch(() => {});
      router.push("/setup");
    } catch (err) {
      focusForm.current = true;
      setError(err instanceof Error && err.message === "new_families_disabled" ? t("newFamiliesClosed") : t("createError"));
    }
  };

  // Asked once, here, where the device gets its name. Without it a new
  // tablet on the wall was an ordinary device until somebody found the switch
  // under Settings → Devices.
  const wallScreenField = (
    <div className="flex items-start justify-between gap-4 rounded-xl border border-border p-3">
      <div className="min-w-0">
        <label htmlFor="wall-screen" className="text-sm font-medium">{t("wallScreenLabel")}</label>
        <p id="wall-screen-hint" className="mt-0.5 text-xs text-muted-foreground">{t("wallScreenHint")}</p>
      </div>
      <Switch
        id="wall-screen"
        aria-describedby="wall-screen-hint"
        checked={wallScreen}
        onCheckedChange={setWallScreen}
        disabled={loading || restoring}
      />
    </div>
  );

  const demo = !isFreshInstall ? demoCode : null;
  const demoReset = demo && searchParams.get("reset") === "demo";
  const canTrySetup = !!demo && newFamiliesAllowed === true;
  const showWelcome = !modeChosen && recognizedDevices.length === 0 && !isFreshInstall;
  const checking = checkingSetup || isCheckingDevice || (checkingDemo && !isFreshInstall);
  const header = (
    <header className="relative z-20 flex justify-end">
      <LocaleSwitcher />
    </header>
  );

  // Resolve the server mode before offering an action. In particular, never
  // flash the create/restore form on a closed server or a public demo.
  if (checking || signInRefused) {
    return (
      <main id="main-content" className="min-h-page flex flex-col p-4 sm:px-6 lg:px-8">
        {header}
        <div className="mx-auto my-auto w-full max-w-lg py-8">
          {signInRefused ? (
            <Card role="alert" data-testid="insecure-transport" className="border-destructive/40 bg-destructive/5 p-5">
              <AlertCircle className="size-6 text-destructive" aria-hidden="true" />
              <h1 className="text-xl font-medium">{t("insecureTransportTitle")}</h1>
              <p className="text-muted-foreground">{t("insecureTransportBody")}</p>
            </Card>
          ) : (
            <p role="status" className="flex items-center justify-center gap-2 text-muted-foreground">
              <Loader2 className="size-5 animate-spin" aria-hidden="true" />
              {common("loading")}
            </p>
          )}
        </div>
      </main>
    );
  }

  return (
    <main id="main-content" className="min-h-page flex flex-col px-4 pb-10 pt-4 sm:px-6 lg:px-8 relative [overflow-wrap:anywhere]">
      <div className="page-gradient" />
      {header}
      <div className="flex flex-1 items-center justify-center pt-6">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          // max-w-md is a phone measure. On a 1080x1920 portrait panel it left
          // roughly 70% of the first screen anyone ever sees empty (audit KB-45).
          className={`relative z-10 w-full min-w-0 ${showWelcome ? "max-w-6xl" : "max-w-lg"}`}
        >
          {/* Header / Welcome hero */}
          {showWelcome ? (
            // Landscape: 1024px at most, centred, and the card no wider than
            // 24rem. At 1280 wide (1920x1080 at 150%, a tablet) the two columns
            // ran edge to edge, 64px from each side, and the card's buttons
            // were 420px bars.
            <div className="grid grid-cols-1 gap-5 lg:mx-auto lg:max-w-5xl lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-center lg:gap-12 xl:gap-16">
              {/* grid-cols-1 above (a minmax(0,1fr) track, where the implicit
                  one is auto and grows to its content), min-w-0, and a 36px
                  heading below 370px: "Willkommen" at 48px needs 348px, so at
                  320px and 360px it widened this column past the screen and
                  main's overflow-hidden cut the end off every line.
                  break-words for 200% text. */}
              <div className="contents lg:block lg:min-w-0">
                <div className="min-w-0">
                  {/* The brand's own lock-up, light or dark (components/brand-logo.tsx),
                      in place of main's mark-plus-text logo. One image to
                      assistive technology, named Tiedenwerk. */}
                  <div role="img" aria-label="Tiedenwerk" data-testid="tiedenwerk-logo" className="mb-4 w-fit sm:mb-7">
                    <BrandLogo variant="horizontal" alt="" className="h-9 sm:h-14" />
                  </div>
                  <h1 className="max-w-2xl break-words text-4xl min-[370px]:text-5xl font-display font-medium leading-[0.98] tracking-tight sm:text-6xl lg:text-7xl [@media(orientation:landscape)_and_(max-height:800px)]:text-6xl">
                    {t(demo ? "demoTitle" : "welcomeTitle")}
                  </h1>
                  <p className="mt-3 max-w-xl leading-relaxed text-muted-foreground sm:mt-6 sm:text-xl">
                    {t(demoReset ? "demoReset" : demo ? "demoBody" : creationClosed ? "existingBody" : "welcomeBody")}
                  </p>
                </div>
                <div className="order-last grid gap-4 border-t border-border pt-5 sm:grid-cols-3 lg:mt-9 lg:max-w-2xl">
                  {[
                    { icon: CalendarDays, title: t("welcomeFeatureCalendarTitle"), body: t("welcomeFeatureCalendarBody") },
                    { icon: House, title: t("welcomeFeatureHomeTitle"), body: t("welcomeFeatureHomeBody") },
                    { icon: ShieldCheck, title: t("welcomeFeaturePrivacyTitle"), body: t("welcomeFeaturePrivacyBody") },
                  ].map(({ icon: Icon, title, body }) => (
                    <div key={title} className="grid grid-cols-[auto_1fr] items-center gap-x-3 sm:block">
                      <Icon className="size-5 text-primary sm:mb-3" strokeWidth={1.8} aria-hidden="true" />
                      <p className="text-sm font-medium">{title}</p>
                      <p className="col-start-2 mt-1 text-sm leading-snug text-muted-foreground">{body}</p>
                    </div>
                  ))}
                </div>
              </div>
              <Card className="min-w-0 border-primary/20 bg-card sm:p-2 elev-lg">
                <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
                  <div className="mb-1 flex items-center gap-3">
                    <img
                      src="/brand/character-welcome.svg"
                      alt=""
                      width="72"
                      height="72"
                      className="size-16 shrink-0 rounded-full bg-[#F7F5EF] sm:size-[72px]"
                    />
                    <div className="min-w-0">
                      <h2 className="text-lg font-medium leading-tight">
                        {t(demo ? "demoBannerTitle" : "welcomeActionTitle")}
                      </h2>
                      {!demo && !creationClosed && (
                        <p className="mt-1 text-sm text-muted-foreground">{t("welcomeActionBody")}</p>
                      )}
                    </div>
                  </div>
                  {demo ? (
                    <>
                      <p className="text-sm leading-relaxed text-muted-foreground" id="demo-notice">
                        {t("demoBannerDescription")}
                      </p>
                      <Button
                        size="kiosk"
                        className="h-auto min-h-14 w-full whitespace-normal px-3 py-3"
                        onClick={() => void connect(demo, t("demoDevice"))}
                        disabled={loading}
                        aria-describedby="demo-notice"
                      >
                        {loading ? <Loader2 className="size-5 animate-spin" /> : <Play className="size-5" />}
                        {t(loading ? "joinSubmitting" : "demoStart")}
                      </Button>
                      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                    </>
                  ) : creationClosed ? (
                    <p data-testid="new-families-closed" className="text-sm text-muted-foreground">
                      {t("newFamiliesClosed")}
                    </p>
                  ) : (
                    <Button
                      size="kiosk"
                      className="h-auto min-h-14 w-full justify-between whitespace-normal px-3 py-3 text-left"
                      onClick={() => openForm("create")}
                    >
                      <span className="flex items-center gap-2"><Plus className="size-5" strokeWidth={1.75} />{t("welcomeCreateCta")}</span>
                      <ArrowRight className="size-4" />
                    </Button>
                  )}
                  <Button
                    size="kiosk"
                    variant={demo ? "ghost" : creationClosed ? "default" : "outline"}
                    disabled={loading}
                    className={demo
                      ? "h-auto min-h-11 w-full whitespace-normal px-3 py-2 text-sm text-muted-foreground"
                      : "h-auto min-h-14 w-full justify-between whitespace-normal px-3 py-3 text-left"}
                    onClick={() => openForm("join")}
                  >
                    <span className="flex items-center gap-2"><KeyRound className="size-5" strokeWidth={1.75} />{t("welcomeJoinCta")}</span>
                    {!demo && <ArrowRight className="size-4" />}
                  </Button>
                  {canTrySetup && (
                    <Button
                      variant="ghost"
                      disabled={loading}
                      className="h-auto min-h-11 w-full whitespace-normal text-sm text-muted-foreground"
                      onClick={() => openForm("create")}
                    >
                      <Plus className="size-4 shrink-0" aria-hidden />{t("demoTrySetup")}
                    </Button>
                  )}
                  {demo && (
                    <a
                      className="flex min-h-11 items-center justify-center gap-2 border-t border-border pt-3 text-center text-sm font-medium text-primary hover:underline"
                      href={projectLinks(locale).install}
                      rel="noreferrer"
                    >
                      {t("demoInstall")} <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
                    </a>
                  )}
                </CardContent>
              </Card>
            </div>
          ) : (
            <div className="text-center mb-5 sm:mb-8">
              {/* The mark only: the h1 below already says "Tiedenwerk". */}
              <span data-testid="tiedenwerk-logo" className="inline-flex mb-4">
                <BrandLogo variant="mark" alt="" className="size-16" />
              </span>
              <h1 className="text-2xl font-display font-medium tracking-tight">{t("title")}</h1>
              <p className="text-muted-foreground mt-2">{t("tagline")}</p>
            </div>
          )}

          {/* Fresh-install welcome (only when DB is empty) */}
          <AnimatePresence>
            {isFreshInstall && recognizedDevices.length === 0 && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="mb-6"
              >
                <Card className="p-4 border-primary/30 bg-primary/5">
                  <div className="flex items-center gap-2 mb-2">
                    <Sparkles className="size-4 text-primary" />
                    <span className="text-sm font-medium">
                      {t("freshInstallTitle")}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("freshInstallDescription")}
                  </p>
                </Card>
              </motion.div>
            )}
          </AnimatePresence>

          {demo && !showWelcome && (
            <div className="mb-4 text-center">
              <p className="text-sm text-muted-foreground">
                {t(mode === "create" && canTrySetup ? "demoTestData" : "demoBannerDescription")}
              </p>
              <Button
                variant="link"
                disabled={loading}
                className="min-h-11"
                onClick={() => { setError(""); setModeChosen(false); setRecognizedDevices([]); }}
              >
                {t("demoBack")}
              </Button>
            </div>
          )}

          {/* Quick Rejoin Section (shown when device is recognized) */}
          <AnimatePresence>
            {!isCheckingDevice && recognizedDevices.length > 0 && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="mb-6"
              >
                <Card className="p-4 border-primary/30 bg-primary/5">
                  <div className="flex items-center gap-2 mb-3">
                    <RefreshCw className="size-4 text-primary" />
                    <span className="text-sm font-medium">
                      {t("rejoinTitle")}
                    </span>
                  </div>

                  {recognizedDevices.map((item) => (
                    <div
                      key={item.device.id}
                      className="flex items-center justify-between py-3 border-t border-border/50 first:border-t-0"
                    >
                      <div>
                        <p className="font-medium">{item.family.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {t("rejoinSubtitle", { deviceName: item.device.name })}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        onClick={() => handleQuickRejoin(item.device.id)}
                        disabled={loading}
                      >
                        {quickRejoin.isPending ? t("rejoinPending") : t("rejoinAction")}
                      </Button>
                    </div>
                  ))}

                  <button
                    onClick={() => { setMode("join"); setModeChosen(true); setRecognizedDevices([]); }}
                    disabled={loading}
                    className="min-h-11 text-sm text-muted-foreground hover:text-foreground mt-3 w-full text-center transition-colors"
                  >
                    {t("rejoinNotMe")}
                  </button>
                </Card>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Mode Tabs — hidden on fresh install (Create is the only valid path) */}
          {(!demo || canTrySetup) && !isFreshInstall && !creationClosed && modeChosen && recognizedDevices.length === 0 && (
            <div className="flex gap-1 mb-4 p-1 border border-border bg-secondary/50 rounded-2xl">
              <button
                aria-pressed={mode === "join"}
                disabled={loading || restoring}
                onClick={() => { setError(""); setMode("join"); }}
                className={`min-h-11 flex-1 py-2 px-2 rounded-xl text-sm font-medium transition-colors ${
                  mode === "join"
                    ? "bg-card elev-sm text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("tabJoin")}
              </button>
              <button
                aria-pressed={mode === "create"}
                disabled={loading || restoring}
                onClick={() => { setError(""); setMode("create"); }}
                className={`min-h-11 flex-1 py-2 px-2 rounded-xl text-sm font-medium transition-colors ${
                  mode === "create"
                    ? "bg-card elev-sm text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("tabCreate")}
              </button>
            </div>
          )}

          {/* Form Card — only after a mode is chosen (or fresh install forces create) */}
          {(modeChosen || isFreshInstall) && recognizedDevices.length === 0 && (
          <Card>
            <CardContent className="p-4 sm:p-6">
            {mode === "join" ? (
              <form onSubmit={handleJoin} className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <label htmlFor="join-code" className="text-sm font-medium">{t("joinCodeLabel")}</label>
                  <CodeInput
                    value={codeCells}
                    onChange={(cells) => { setCodeCells(cells); setError(""); }}
                    disabled={loading}
                    invalid={!!error}
                  />
                  {error ? (
                    <p id="join-code-error" role="alert" className="mt-1 flex items-center justify-center gap-1.5 text-sm font-medium text-destructive">
                      <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                      {error}
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground flex items-center justify-center gap-1.5 mt-1">
                      {t("joinCodeHint")}
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-2">
                  <label htmlFor="join-device-name" className="text-sm font-medium">{t("deviceNameLabel")}</label>
                  <Input
                    id="join-device-name"
                    placeholder={t("deviceNamePlaceholder")}
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                  />
                </div>

                {!demo && wallScreenField}

                <Button
                  type="submit"
                  size="kiosk"
                  className="w-full"
                  disabled={loading || joinCode.length < 6}
                >
                  {loading ? (
                    t("joinSubmitting")
                  ) : (
                    <>
                      {t("joinSubmit")}
                      <ArrowRight className="size-4 ml-2" />
                    </>
                  )}
                </Button>
              </form>
            ) : (
              <form onSubmit={handleCreate} className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <label htmlFor="create-family-name" className="text-sm font-medium">{t("familyNameLabel")}</label>
                  <Input
                    id="create-family-name"
                    placeholder={t("familyNamePlaceholder")}
                    value={familyName}
                    onChange={(e) => setFamilyName(e.target.value)}
                    required
                  />
                </div>

                <div className="flex flex-col gap-2">
                  <label htmlFor="create-device-name" className="text-sm font-medium">{t("deviceNameLabel")}</label>
                  <Input
                    id="create-device-name"
                    placeholder={t("deviceNamePlaceholder")}
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                  />
                </div>

                {!demo && wallScreenField}

                {error ? (
                  <p role="alert" className="flex items-center justify-center gap-1.5 text-sm font-medium text-destructive">
                    <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                    {error}
                  </p>
                ) : null}

                <Button
                  type="submit"
                  size="kiosk"
                  className="w-full"
                  disabled={loading || restoring || !familyName.trim()}
                >
                  {loading ? (
                    t("createSubmitting")
                  ) : (
                    <>
                      <Sparkles className="size-4 mr-2" />
                      {t("createSubmit")}
                    </>
                  )}
                </Button>
              </form>
            )}
            </CardContent>
          </Card>
          )}

          {/* Restore from backup — quiet secondary action, create-family
              screen only (a restore rebuilds a whole family, so it doesn't
              belong on the join-with-code tab). */}
          {mode === "create" && !demo && !creationClosed && (modeChosen || isFreshInstall) && recognizedDevices.length === 0 && (
            <div className="mt-4 text-center">
              <input
                ref={restoreInputRef}
                type="file"
                accept=".zip,.json,application/zip,application/json"
                className="hidden"
                onChange={handleRestoreFile}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-auto min-h-11 max-w-full whitespace-normal text-muted-foreground"
                disabled={loading || restoring}
                onClick={() => restoreInputRef.current?.click()}
              >
                {restoring ? (
                  <Loader2 className="size-4 mr-2 animate-spin" />
                ) : (
                  <Upload className="size-4 mr-2" />
                )}
                {t("restoreButton")}
              </Button>
              {restoring && (
                <p className="mt-2 text-xs text-muted-foreground" role="status" aria-live="polite">
                  {restoreSent !== null
                    ? t("restoreUploading", { percent: Math.floor(restoreSent * 100) })
                    : t("restoreWorking")}
                </p>
              )}
            </div>
          )}

          {/* After site data is cleared, the saved device ID is gone. Show where
              to find the family code needed to rejoin. */}
          {!demo && !isFreshInstall &&
            modeChosen &&
            !isCheckingDevice &&
            recognizedDevices.length === 0 &&
            mode === "join" && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.4 }}
                className="mt-6"
              >
                <Card className="p-4 bg-muted/20">
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {t("recoveryHint")}
                  </p>
                </Card>
              </motion.div>
            )}

        </motion.div>
      </div>
    </main>
  );
}
