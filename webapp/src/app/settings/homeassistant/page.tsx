"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import {
  Home,
  Check,
  AlertCircle,
  Server,
  Key,
  Loader2,
  LayoutGrid,
  Zap,
  RefreshCw,
  LayoutDashboard,
  Play,
  Siren,
} from "lucide-react";
import { useSetting, useUpdateSetting } from "@/hooks/use-queries";
import { invalidateHaStates } from "@/hooks/use-ha-states";
import { useFamilyStore } from "@/stores/family-store";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { safetyAlertsOn } from "@/lib/ha/domains";
import { Card } from "@/components/ui/card";
import { BusyIcon } from "@/components/busy-icon";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { HomeAssistantUrlHint } from "@/components/settings/home-assistant-url-hint";
import { PinToOpenCard } from "@/components/settings/pin-to-open-card";
import { SecretField } from "@/components/settings/secret-field";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useHomeAssistantStatus,
  useHomeAssistantConfig,
  useHomeAssistantConnectionCheck,
  isHaUnreachable,
  useHaLastReached,
  useTestHomeAssistantConnection,
  useSaveHomeAssistantSettings,
  useDisconnectHomeAssistant,
} from "@/hooks";
import { PageHeader } from "@/components/page-header";
import { IntegrationConfigHint } from "@/components/integration-config-hint";
import { IntegrationStatusBanner } from "@/components/integration-status-banner";
import Link from "next/link";
import { errorMessageKey } from "@/lib/user-error";
import { relockSettings } from "@/lib/pin-session";
import { useMomentText } from "@/hooks/use-moment-text";
import { isPinRequiredError } from "@/components/settings/settings-pin-retry";

export default function HomeAssistantSettingsPage() {
  const t = useTranslations("settings.homeassistant");
  const common = useTranslations("common");
  const queryClient = useQueryClient();

  const status = useHomeAssistantStatus();
  const { data: settings, isLoading: loadingSettings } = status;
  const saveSettings = useSaveHomeAssistantSettings();
  const testConnection = useTestHomeAssistantConnection();
  const disconnectMutation = useDisconnectHomeAssistant();
  // The live banner on every screen, for the detectors and for the burglar alarm: on unless saved as off.
  const { data: safetySetting } = useSetting<unknown>(SETTINGS_KEYS.haSafetyAlerts, null);
  const { data: burglarSetting } = useSetting<unknown>(SETTINGS_KEYS.haBurglarAlerts, null);
  const updateSetting = useUpdateSetting();
  const familyId = useFamilyStore((s) => s.family?.id);

  const [url, setUrl] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [connectDialogOpen, setConnectDialogOpen] = useState(false);
  const [connectError, setConnectError] = useState("");
  const [testSuccess, setTestSuccess] = useState(false);
  const connectionAttempt = useRef(0);
  const [resyncing, setResyncing] = useState(false);

  const isConnected = !!settings?.url && !!settings?.access_token;

  // Get config to verify connection is working
  const { data: config } = useHomeAssistantConfig(isConnected);

  // Live probe: a saved token that HA rejects (401) means the user must
  // reconnect — distinct from HA being unreachable.
  const connectionCheck = useHomeAssistantConnectionCheck(isConnected);
  const { refetch: checkConnection } = connectionCheck;
  const needsReauth = isConnected && connectionCheck.data === "unauthorized";
  // Saved is not the same as answering: a Home Assistant that is off or moved
  // to another address must not show as connected.
  const unreachable = isConnected && isHaUnreachable(connectionCheck);

  const lastReached = useHaLastReached(isConnected).data;
  const moment = useMomentText();
  const lastReachedText = lastReached ? `${t("lastReachedLabel")} ${moment(lastReached)}` : null;

  /** One switch for the banner on every screen, with what it is for beside it. */
  const alertSwitch = (key: string, saved: unknown, heading: string, hint: string) => (
    <div className="p-4 sm:p-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg bg-destructive/10">
          <Siren className="size-5 text-destructive" />
        </div>
        <div>
          <h2 className="font-medium">{heading}</h2>
          <p className="text-sm text-muted-foreground">{hint}</p>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Label htmlFor={key} className="text-sm">
          {t("safetyAlertsLabel")}
        </Label>
        <Switch
          id={key}
          aria-label={`${heading}: ${t("safetyAlertsLabel")}`}
          checked={safetyAlertsOn(saved)}
          disabled={updateSetting.isPending}
          onCheckedChange={(on) =>
            void updateSetting
              .mutateAsync({ key, value: on })
              // The family's poll answers them, or stops answering them, at once.
              .then(() => invalidateHaStates(queryClient, familyId))
              // pin_required puts the PIN screen back up on its own (useUpdateSetting).
              .catch((err: unknown) => {
                if (err instanceof Error && err.message === "pin_required") return;
                toast.error(t("safetyAlertsSaveFailed"));
              })
          }
        />
      </div>
    </div>
  );

  // Show loading state
  if (loadingSettings || (status.isError && !settings)) {
    return (
      <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
        <div className="relative z-10 max-w-3xl mx-auto [overflow-wrap:anywhere] [&_h1]:whitespace-normal max-[400px]:[&_h1]:text-lg flex flex-col gap-6">
          <PageHeader
            icon={Home}
            title={t("title")}
            subtitle={t(loadingSettings ? "subtitleLoading" : "subtitle")}
          />
          <Card>
            <div className="p-4 sm:p-6">
              {loadingSettings ? (
                <div role="status" className="flex items-center gap-3">
                  <Loader2 className="size-5 animate-spin text-muted-foreground" />
                  <span className="text-muted-foreground">{t("loadingHint")}</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p role="alert">{t("settingsFailed")}</p>
                  <Button onClick={() => void status.refetch()} disabled={status.isFetching}>
                    {common("serverUnreachableRetry")}
                  </Button>
                </div>
              )}
            </div>
          </Card>
        </div>
      </main>
    );
  }

  const closeConnect = () => {
    connectionAttempt.current += 1;
    setConnectDialogOpen(false);
    setUrl("");
    setAccessToken("");
    setConnectError("");
    setTestSuccess(false);
  };

  const handleConnect = async () => {
    if (!url.trim() || !accessToken.trim()) return;

    setConnectError("");
    setTestSuccess(false);

    const attempt = ++connectionAttempt.current;
    // Clean up URL (remove trailing slash)
    const cleanUrl = url.trim().replace(/\/+$/, "");

    try {
      // Test connection first
      await testConnection.mutateAsync({ url: cleanUrl, access_token: accessToken.trim() });
      if (attempt !== connectionAttempt.current) return;
      setTestSuccess(true);

      // Reauthorising a household only changes its credentials.
      await saveSettings.mutateAsync({
        url: cleanUrl,
        access_token: accessToken.trim(),
      });

      if (attempt === connectionAttempt.current) closeConnect();
    } catch (error) {
      if (attempt !== connectionAttempt.current) return;
      setTestSuccess(false);
      if (isPinRequiredError(error)) return relockSettings();
      setConnectError(t(errorMessageKey(error, { statuses: { 401: "invalidToken" }, fallback: "connectionFailed" })));
    }
  };

  const handleDisconnect = async () => {
    try {
      await disconnectMutation.mutateAsync();
    } catch {
      toast.error(t("disconnectFailed"));
    }
  };

  const handleResync = async () => {
    setResyncing(true);
    try {
      const result = await checkConnection();
      if (result.isError || result.data !== "ok") {
        toast.error(t(result.data === "unauthorized" ? "invalidToken" : "connectionFailed"));
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ["ha-last-reached", familyId] });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["home-assistant-status", familyId] }, { throwOnError: true }),
        queryClient.refetchQueries({ queryKey: ["home-assistant-config", familyId] }, { throwOnError: true }),
        invalidateHaStates(queryClient, familyId),
      ]);
      toast.success(t("savedToast"));
    } catch {
      toast.error(t("connectionFailed"));
    } finally {
      setResyncing(false);
    }
  };

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
      <div className="relative z-10 max-w-3xl mx-auto [overflow-wrap:anywhere] [&_h1]:whitespace-normal max-[400px]:[&_h1]:text-lg flex flex-col gap-6">
        <PageHeader
          icon={Home}
          title={t("title")}
          subtitle={t("subtitle")}
        />

        {!isConnected && (
          <IntegrationConfigHint
            title={t("notConfiguredTitle")}
            description={t("notConfiguredDescription")}
            docsHref="https://github.com/svenger87/tiedenwerk/wiki/Home-Assistant"
            docsLabel={t("notConfiguredDocsLabel")}
          />
        )}

        {/* Connection Status */}
        <IntegrationStatusBanner
          className="settings-service"
          connected={isConnected && !needsReauth}
          needsReauth={needsReauth}
          unreachable={
            unreachable
              ? {
                  title: t("unreachableTitle"),
                  body: t("unreachableBody"),
                  retryLabel: common("serverUnreachableRetry"),
                  onRetry: () => void handleResync(),
                  retrying: resyncing,
                }
              : undefined
          }
          icon={<Home className="size-6" strokeWidth={1.75} />}
          serviceName={t("title")}
          connectedLabel={t("connectedLabel")}
          connectedSubtitle={settings?.url ?? undefined}
          meta={[
            ...(config?.config?.location_name
              ? [{ label: t("homeLabel"), value: String(config.config.location_name) }]
              : []),
            ...(config?.config?.version
              ? [{ label: t("versionLabel"), value: String(config.config.version) }]
              : []),
            ...(lastReachedText ? [{ label: "", value: lastReachedText }] : []),
          ]}
          onConnect={() => {
            // Reconnecting: the saved URL is filled in once, as the dialog
            // opens, so only the token needs pasting again. Filled in from an
            // effect, it came straight back whenever the field was emptied.
            if (needsReauth && settings?.url && !url) setUrl(settings.url);
            setConnectDialogOpen(true);
          }}
          onDisconnect={isConnected && !needsReauth ? handleDisconnect : undefined}
          connectLabel={t("connectButton")}
          disconnectLabel={t("disconnectButton")}
          disconnectDialogTitle={t("disconnectDialogTitle")}
          disconnectDialogDescription={t("disconnectDialogDescription")}
          reauthTitle={t("reauthTitle")}
          reauthBody={lastReachedText ? `${t("reauthBody")} ${lastReachedText}.` : t("reauthBody")}
          disconnectedTitle={t("statusHeading")}
          disconnectedBody={t("statusNotConnectedSubtitle")}
        />

        {isConnected && !needsReauth && (
          <Button asChild variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal">
            <Link href="/home-automation">
              <LayoutGrid className="size-4 mr-2" />
              {t("openDashboard")}
            </Link>
          </Button>
        )}

        {/* Connect form (URL + token), opened from the banner CTA */}
        <Dialog open={connectDialogOpen} onOpenChange={(open) => { if (!open) closeConnect(); }}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>{t("connectDialogTitle")}</DialogTitle>
            </DialogHeader>
            <fieldset disabled={testConnection.isPending || saveSettings.isPending} className="flex min-w-0 flex-col gap-4 mt-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="url">
                  <Server className="size-4 inline mr-2" />
                  {t("urlLabel")}
                </Label>
                <Input
                  id="url"
                  type="url"
                  aria-describedby="ha-url-hint"
                  placeholder={t("urlPlaceholder")}
                  value={url}
                  onChange={(e) => { setUrl(e.target.value); setConnectError(""); }}
                />
                <HomeAssistantUrlHint url={url} />
              </div>
              <SecretField
                id="access-token"
                label={t("tokenLabel")}
                icon={Key}
                value={accessToken}
                onChange={(value) => { setAccessToken(value); setConnectError(""); }}
                placeholder={t("tokenPlaceholder")}
                hint={t("tokenHint")}
                showLabel={t("showToken")}
                hideLabel={t("hideToken")}
              />

              {connectError && (
                <div role="alert" className="flex items-center gap-2 text-destructive text-sm">
                  <AlertCircle className="size-4" />
                  {connectError}
                </div>
              )}

              {testSuccess && (
                <div className="flex items-center gap-2 text-success-strong text-sm">
                  <Check className="size-4" />
                  {t("connectionSuccess")}
                </div>
              )}

              <Button
                onClick={handleConnect}
                disabled={!url.trim() || !accessToken.trim() || testConnection.isPending || saveSettings.isPending}
                className="h-auto min-h-11 w-full whitespace-normal"
              >
                <BusyIcon busy={testConnection.isPending || saveSettings.isPending} icon={Check} className="size-4 mr-2" />
                {testConnection.isPending || saveSettings.isPending ? t("connecting") : t("connectSubmit")}
              </Button>
            </fieldset>
          </DialogContent>
        </Dialog>

        {/* Keep the old search anchor. Home Automation reads the shared catalogue. */}
        {isConnected && (
          <Card id="dashboard-cards" data-setting="dashboard-cards">
            <div className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-6">
              <div className="flex flex-[1_1_16rem] items-center gap-3">
                <div className="rounded-lg bg-primary/10 p-2">
                  <LayoutGrid className="size-5 text-primary" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="font-medium">{t("cardsHeading")}</h2>
                  <p className="text-sm text-muted-foreground">{t("catalogueDescription")}</p>
                </div>
              </div>
              <Button asChild className="h-auto min-h-11 whitespace-normal">
                <Link href="/settings/catalogue">{t("catalogueAction")}</Link>
              </Button>
            </div>
          </Card>
        )}

        {/* Energy Dashboard Link */}
        {isConnected && (
          <Card>
            <div className="p-4 sm:p-6">
              {/* Wraps: the two buttons don't fit beside the heading on a phone. */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-[1_1_16rem] items-center gap-3">
                  <div className="p-2 rounded-lg bg-warning/10">
                    <Zap className="size-5 text-warning" />
                  </div>
                  <div>
                    <h2 className="font-medium">{t("energyHeading")}</h2>
                    <p className="text-sm text-muted-foreground">
                      {t("energyDescription")}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal">
                    <Link href="/energy">
                      {t("energyDashboardButton")}
                    </Link>
                  </Button>
                  <Button asChild variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal">
                    <Link href="/settings/homeassistant/energy">
                      {t("energyConfigureButton")}
                    </Link>
                  </Button>
                </div>
              </div>
            </div>
          </Card>
        )}

        {/* Rooms Configuration */}
        {isConnected && (
          <Card>
            <div className="p-4 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-[1_1_16rem] items-center gap-3">
                  <div className="p-2 rounded-lg bg-primary/10">
                    <Home className="size-5 text-primary" />
                  </div>
                  <div>
                    <h2 className="font-medium">{t("roomsHeading")}</h2>
                    <p className="text-sm text-muted-foreground">
                      {t("roomsDescription")}
                    </p>
                  </div>
                </div>
                <Button asChild variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal">
                  <Link href="/settings/homeassistant/rooms">
                    {t("roomsManageButton")}
                  </Link>
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* Home Assistant's own dashboards, as tabs on Home Automation */}
        {isConnected && (
          <Card>
            <div className="p-4 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-[1_1_16rem] items-center gap-3">
                  <div className="p-2 rounded-lg bg-primary/10">
                    <LayoutDashboard className="size-5 text-primary" />
                  </div>
                  <div>
                    <h2 className="font-medium">{t("embedHeading")}</h2>
                    <p className="text-sm text-muted-foreground">
                      {t("embedDescription")}
                    </p>
                  </div>
                </div>
                <Button asChild variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal">
                  <Link href="/settings/homeassistant/dashboards">
                    {t("embedManageButton")}
                  </Link>
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* Scripts and scenes on Home automation's tiles: a second tap, or one */}
        {isConnected && (
          <Card id="tile-run" data-setting="tile-run">
            <div className="p-4 sm:p-6 flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-primary/10">
                  <Play className="size-5 text-primary" />
                </div>
                <div>
                  <h2 className="font-medium">{t("tileRunHeading")}</h2>
                  <p className="text-sm text-muted-foreground">{t("tileRunHint")}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Label htmlFor="tile-run-tap-twice" className="text-sm">
                  {t("tileRunLabel")}
                </Label>
                <Switch
                  id="tile-run-tap-twice"
                  checked={settings?.tile_run_tap_twice !== false}
                  disabled={saveSettings.isPending}
                  onCheckedChange={(on) =>
                    void saveSettings
                      .mutateAsync({ tile_run_tap_twice: on })
                      .catch(() => toast.error(t("tileRunSaveFailed")))
                  }
                />
              </div>
            </div>
          </Card>
        )}

        {isConnected && <PinToOpenCard />}

        {/* The live safety banner on every screen: the detectors, and the burglar alarm, each with its own switch */}
        {isConnected && (
          <Card id="safety-alerts" data-setting="safety-alerts">
            {alertSwitch(SETTINGS_KEYS.haSafetyAlerts, safetySetting, t("safetyAlertsHeading"), t("safetyAlertsHint"))}
          </Card>
        )}
        {isConnected && (
          <Card id="burglar-alerts" data-setting="burglar-alerts">
            {alertSwitch(SETTINGS_KEYS.haBurglarAlerts, burglarSetting, t("burglarAlertsHeading"), t("burglarAlertsHint"))}
          </Card>
        )}

        {/* Info */}
        <Card>
          <div className="p-4 sm:p-6">
            <h3 className="font-medium mb-2">{t("infoHeading")}</h3>
            <ul className="text-sm text-muted-foreground flex flex-col gap-1">
              <li>• {t("info1")}</li>
              <li>• {t("info2")}</li>
              <li>• {t("info3")}</li>
              <li>• {t("info4")}</li>
              <li>• {t("info5")}</li>
              <li>• {t("info6")}</li>
            </ul>
          </div>
        </Card>

        {/*
          Resync bar, shown only when connected. Fixed above the navigation:
          `sticky` held it there only while the page was scrolled through, and
          at the end of the page, or on a page shorter than the screen, it
          came to rest after the content with the page's bottom padding
          under it, floating mid-screen. The spacer keeps the last card
          clear of it.
        */}
        {isConnected && !needsReauth && (
          <>
            <div aria-hidden="true" className="h-16" />
            <div
              data-testid="ha-resync-bar"
              className="fixed inset-x-0 bottom-[var(--nav-spacing)] z-40 border-t border-border bg-card px-4 py-3 md:px-8"
            >
              <div className="mx-auto flex max-w-3xl justify-end">
                <Button variant="outline" onClick={handleResync} disabled={resyncing}>
                  <RefreshCw className={`size-4 mr-2 ${resyncing ? "animate-spin" : ""}`} />
                  {t("resyncButton")}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
