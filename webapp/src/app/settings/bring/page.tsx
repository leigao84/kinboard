"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { useTranslations } from "next-intl";
import {
  ShoppingCart,
  RefreshCw,
  AlertCircle,
  Clock,
  Mail,
  Lock,
  Loader2,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { IntegrationStatusBanner } from "@/components/integration-status-banner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/page-header";
import { SecretField } from "@/components/settings/secret-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  TooltipProvider,
} from "@/components/ui/tooltip";
import {
  useBringSettings,
  useBringLogin,
  useBringLogout,
  useBringLists,
  useBringItems,
  useUpdateBringSettings,
  useBringSync,
} from "@/hooks";
import { toast } from "sonner";
import { isUnread, SettingsLoadGate } from "@/components/settings/settings-load-gate";

export default function BringSettingsPage() {
  const t = useTranslations("settings.bring");
  const settingsQuery = useBringSettings();
  const { data: settings } = settingsQuery;
  const { data: lists, isLoading: loadingLists, refetch: refetchLists } = useBringLists();
  const { data: itemsData, refetch: refetchItems, isRefetching } = useBringItems();
  const loginMutation = useBringLogin();
  const logoutMutation = useBringLogout();
  const updateSettings = useUpdateBringSettings();
  const bringSync = useBringSync();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginDialogOpen, setLoginDialogOpen] = useState(false);
  const [loginError, setLoginError] = useState("");

  const isConnected = !!settings?.credentials;
  const selectedListId = settings?.selectedListId;

  const handleLogin = async () => {
    if (!email || !password) return;

    setLoginError("");
    try {
      await loginMutation.mutateAsync({ email, password });
      setLoginDialogOpen(false);
      setEmail("");
      setPassword("");
    } catch (err) {
      if (err instanceof Error && err.message === "pin_required") return;
      setLoginError(t("loginFailed"));
    }
  };

  const handleDisconnect = async () => {
    try {
      await logoutMutation.mutateAsync();
    } catch (err) {
      console.error("Bring disconnect failed", err);
      toast.error(t("disconnectFailed"));
    }
  };

  const handleSync = async () => {
    try {
      await refetchLists();
      // Reads the list into the shopping page, then the count here.
      await bringSync.mutateAsync();
      await refetchItems();
    } catch {
      toast.error(t("syncFailed"));
    }
  };

  const handleListChange = async (listId: string) => {
    try {
      await updateSettings.mutateAsync({ selectedListId: listId });
    } catch {
      toast.error(t("listChangeFailed"));
    }
  };

  const handleSettingChange = async (key: "autoSync" | "twoWaySync" | "syncCategories", value: boolean) => {
    try {
      await updateSettings.mutateAsync({ [key]: value });
    } catch {
      toast.error(t("settingSaveFailed"));
    }
  };

  const selectedList = lists?.find((l) => l.id === selectedListId);

  if (isUnread(settingsQuery)) {
    return (
      <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
        <div className="relative z-10 max-w-2xl mx-auto">
          <PageHeader
            icon={ShoppingCart}
            title={t("title")}
            subtitle={t("subtitle")}
            className="mb-6"
          />
          <SettingsLoadGate queries={[settingsQuery]} />
        </div>
      </main>
    );
  }

  return (
    <TooltipProvider>
      <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
        <div className="relative z-10 max-w-2xl mx-auto">
          <PageHeader
            icon={ShoppingCart}
            title={t("title")}
            subtitle={t("subtitle")}
            className="mb-6"
          />

          <IntegrationStatusBanner
            connected={isConnected && !settings?.needs_reauth}
            needsReauth={isConnected && !!settings?.needs_reauth}
            icon={<ShoppingCart className="size-6" strokeWidth={1.75} />}
            serviceName={t("accountTitle")}
            connectedLabel={t("connectedBadge")}
            connectedSubtitle={settings?.credentials?.email ?? undefined}
            onConnect={() => setLoginDialogOpen(true)}
            onDisconnect={isConnected ? handleDisconnect : undefined}
            connectLabel={t("loginButton")}
            disconnectLabel={t("disconnectButton")}
            disconnectDialogTitle={t("disconnectDialogTitle")}
            disconnectDialogDescription={t("disconnectDialogDescription")}
            reauthLabel={t("reauthButton")}
            reauthTitle={t("reauthTitle")}
            reauthBody={t("reauthBody")}
            disconnectedTitle={t("notConnectedTitle")}
            disconnectedBody={t("notConnectedDescription")}
            className="mb-6"
          />

          {/* Login dialog — opened by banner connect CTA */}
          <Dialog open={loginDialogOpen} onOpenChange={setLoginDialogOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("loginDialogTitle")}</DialogTitle>
              </DialogHeader>
              <div className="flex flex-col gap-4 pt-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="bring-email">{t("emailLabel")}</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                    <Input
                      type="email"
                      id="bring-email"
                      autoComplete="email"
                      placeholder={t("emailPlaceholder")}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="h-11 pl-10"
                    />
                  </div>
                </div>
                <SecretField
                  id="bring-password"
                  label={t("passwordLabel")}
                  icon={Lock}
                  value={password}
                  onChange={setPassword}
                  placeholder="••••••••"
                  showLabel={t("showPassword")}
                  hideLabel={t("hidePassword")}
                />

                {loginError && (
                  <div className="flex items-center gap-2 text-destructive text-sm">
                    <AlertCircle className="size-4" />
                    {loginError}
                  </div>
                )}

                <Button
                  className="min-h-11 w-full"
                  onClick={handleLogin}
                  disabled={!email || !password || loginMutation.isPending}
                >
                  {loginMutation.isPending ? (
                    <>
                      <Loader2 className="size-4 mr-2 animate-spin" />
                      {t("loginSubmitting")}
                    </>
                  ) : (
                    t("loginSubmit")
                  )}
                </Button>
                <p className="text-xs text-muted-foreground text-center">
                  {t("loginSecurityHint")}
                </p>
              </div>
            </DialogContent>
          </Dialog>

          {isConnected && (
            <>
              {/* List Selection */}
              <motion.div id="active-list" data-setting="active-list"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2 }}
                className="mb-6"
              >
                <h2 className="text-sm font-medium text-muted-foreground mb-3 px-1">
                  {t("activeListHeading")}
                </h2>
                <Card className="p-4">
                  <div className="flex items-center gap-4">
                    <Select
                      value={selectedListId || ""}
                      onValueChange={handleListChange}
                      disabled={loadingLists}
                    >
                      <SelectTrigger aria-label={t("activeListHeading")} className="h-auto min-h-11 min-w-0 flex-1 whitespace-normal text-left [&>span]:line-clamp-none [&>span]:[overflow-wrap:anywhere]">
                        <SelectValue placeholder={loadingLists ? t("listSelectLoading") : t("listSelectPlaceholder")} />
                      </SelectTrigger>
                      <SelectContent className="max-w-[calc(100vw-2rem)] [overflow-wrap:anywhere]">
                        {(lists || []).map((list) => (
                          <SelectItem key={list.id} value={list.id}>
                            {list.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {selectedList && itemsData && (
                    <p className="text-sm text-muted-foreground mt-2">
                      {t("itemCount", { count: itemsData.items?.length || 0 })}
                    </p>
                  )}
                </Card>
              </motion.div>

              {/* Sync Status */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.3 }}
                className="mb-6"
              >
                <Card className="p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Clock className="size-5 shrink-0 text-muted-foreground" />
                      <div>
                        <p className="text-sm font-medium">{t("syncTitle")}</p>
                        <p className="text-xs text-muted-foreground">
                          {t("lastSyncTapHint")}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="min-h-11 w-full sm:w-auto"
                      onClick={handleSync}
                      disabled={isRefetching || bringSync.isPending}
                    >
                      <RefreshCw
                        className={`size-4 mr-2 ${isRefetching || bringSync.isPending ? "animate-spin" : ""}`}
                      />
                      {isRefetching || bringSync.isPending ? t("syncing") : t("syncNow")}
                    </Button>
                  </div>
                </Card>
              </motion.div>

              {/* Sync Settings */}
              <motion.div id="sync-settings" data-setting="sync-settings"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.4 }}
              >
                <h2 className="text-sm font-medium text-muted-foreground mb-3 px-1">
                  {t("settingsHeading")}
                </h2>
                <Card className="gap-0 divide-y divide-border/50 py-0">
                  <div className="flex items-start justify-between gap-4 p-4">
                    <div>
                      <Label htmlFor="bring-autoSync" className="cursor-pointer font-medium">{t("autoSyncLabel")}</Label>
                      <p id="bring-autoSync-hint" className="mt-1 text-sm text-muted-foreground">
                        {t("autoSyncDescription")}
                      </p>
                    </div>
                    <Switch
                      id="bring-autoSync"
                      className="hit-44 mt-1"
                      aria-describedby="bring-autoSync-hint"
                      checked={settings?.autoSync ?? true}
                      onCheckedChange={(checked) => handleSettingChange("autoSync", checked)}
                    />
                  </div>
                  <div className="flex items-start justify-between gap-4 p-4">
                    <div>
                      <Label htmlFor="bring-twoWay" className="cursor-pointer font-medium">{t("twoWayLabel")}</Label>
                      <p id="bring-twoWay-hint" className="mt-1 text-sm text-muted-foreground">
                        {t("twoWayDescription")}
                      </p>
                    </div>
                    <Switch
                      id="bring-twoWay"
                      className="hit-44 mt-1"
                      aria-describedby="bring-twoWay-hint"
                      checked={settings?.twoWaySync ?? true}
                      onCheckedChange={(checked) => handleSettingChange("twoWaySync", checked)}
                    />
                  </div>
                  <div className="flex items-start justify-between gap-4 p-4">
                    <div>
                      <Label htmlFor="bring-categories" className="cursor-pointer font-medium">{t("categoriesLabel")}</Label>
                      <p id="bring-categories-hint" className="mt-1 text-sm text-muted-foreground">
                        {t("categoriesDescription")}
                      </p>
                    </div>
                    <Switch
                      id="bring-categories"
                      className="hit-44 mt-1"
                      aria-describedby="bring-categories-hint"
                      checked={settings?.syncCategories ?? true}
                      onCheckedChange={(checked) => handleSettingChange("syncCategories", checked)}
                    />
                  </div>
                </Card>
              </motion.div>
            </>
          )}

          {/* Info */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.5 }}
            className="mt-6 p-4 rounded-xl bg-warning/5 border border-warning/10"
          >
            <div className="flex gap-3">
              <AlertCircle className="size-5 text-warning shrink-0" />
              <div className="text-sm">
                <p className="font-medium text-warning-strong mb-1">{t("infoHeading")}</p>
                <p className="text-muted-foreground">
                  {t("infoDescription")}
                </p>
              </div>
            </div>
          </motion.div>
        </div>
      </main>
    </TooltipProvider>
  );
}
