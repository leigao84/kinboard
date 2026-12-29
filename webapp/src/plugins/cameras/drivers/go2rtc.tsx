"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Video,
  Plus,
  Pencil,
  Trash2,
  Check,
  AlertCircle,
  Eye,
  EyeOff,
  Power,
  PowerOff,
  Bell,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { BusyIcon } from "@/components/busy-icon";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { SettingsLoadGate } from "@/components/settings/settings-load-gate";
import { SettingNotReadError } from "@/lib/setting-read";
import { CameraGrid } from "@/components/camera-viewer";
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
  useCameras,
  useCameraSettings,
  useAddCamera,
  useUpdateCamera,
  useDeleteCamera,
} from "@/hooks";
import { useRooms } from "@/hooks/use-rooms-table";
import { useHomeAssistantEntities, useHomeAssistantStatus } from "@/hooks/use-home-assistant";
import { EntitySelector } from "@/components/home-assistant/entity-selector";
import { addressProblem, passwordNeededAgain } from "@/lib/camera-login";
import { DOORBELL_DOMAINS, doorbellEntityId, takenDoorbells } from "@/lib/camera-takeover";
import { normalizeStunServer } from "@/lib/camera-stun";
import { namedStream, newSmallStreamProblem, savedStreams, smallStreamOf, takesSmallStream, withoutAway } from "@/lib/camera-small-stream";
import { SmallStreamField } from "@/components/settings/small-stream-field";
import type { CameraConfig, CameraSettings, CameraStreamType, HAEntity } from "@/types/home-assistant";

/** The wiki section the doorbell field's help links to. */
const DOORBELL_DOCS_URL = "https://github.com/svenger87/tiedenwerk/wiki/Home-Assistant#doorbell--camera";
import type { CameraDriver } from "./types";
import { ConfirmDestructive } from "@/components/confirm-destructive";

// ============================================================================
// Go2rtcCard — the /cameras grid (extracted from app/cameras/page.tsx)
// ============================================================================

function CamerasSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="aspect-video rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

function Go2rtcCard() {
  const { cameras, isLoading, error, refetch } = useCameras();
  const router = useRouter();
  const t = useTranslations("cameras");
  // A show_camera push (#335) opens /cameras?live=<id>: straight into that
  // camera's full-screen view, from the one connection its tile already has.
  const [liveCameraId, setLiveCameraId] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads ?live= once and takes it out of the address (a history write), after hydration
  useEffect(() => setLiveCameraId(consumeLiveCameraParam()), []);

  if (isLoading) {
    return <CamerasSkeleton />;
  }

  if (error) {
    return (
      <ErrorState
        icon={Video}
        title={t("errorTitle")}
        message={t("errorMessage")}
        onRetry={() => refetch()}
      />
    );
  }

  if (cameras.length === 0) {
    return (
      <EmptyState
        icon={Video}
        title={t("emptyTitle")}
        description={t("emptyDescription")}
        action={{
          label: t("emptyAction"),
          onClick: () => router.push("/settings/cameras"),
        }}
      />
    );
  }

  return (
    <div>
      <CameraGrid
        cameras={cameras}
        columns={cameras.length === 1 ? 1 : cameras.length <= 4 ? 2 : 3}
        openCameraId={liveCameraId}
      />
    </div>
  );
}

/**
 * `?live=<id>`, read once and dropped from the URL, as `?message=` is, so a
 * reload or a link copied from the address bar doesn't keep reopening it.
 */
function consumeLiveCameraParam(): string | null {
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  const id = url.searchParams.get("live");
  if (id) {
    url.searchParams.delete("live");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }
  return id;
}

// ============================================================================
// Go2rtcConfigForm — the /settings/cameras form
// (extracted from app/settings/cameras/page.tsx)
// ============================================================================

function Go2rtcConfigForm() {
  const t = useTranslations("settings.cameras");
  const tCommon = useTranslations("common");
  const settingsQuery = useCameraSettings();
  const { data: settings } = settingsQuery;
  const addCamera = useAddCamera();
  const updateCamera = useUpdateCamera();
  const deleteCamera = useDeleteCamera();
  const { data: rooms, isLoading: roomsLoading, isError: roomsError } = useRooms();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCamera, setEditingCamera] = useState<CameraConfig | null>(null);
  const [error, setError] = useState("");

  // Form state
  const [name, setName] = useState("");
  const [streamType, setStreamType] = useState<CameraStreamType>("mjpeg");
  const [streamUrl, setStreamUrl] = useState("");
  const [snapshotUrl, setSnapshotUrl] = useState("");
  const [smallUrl, setSmallUrl] = useState("");
  const [showUrls, setShowUrls] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [authType, setAuthType] = useState<"basic" | "digest">("digest");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const passwordInput = useRef<HTMLInputElement>(null);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [doorbellId, setDoorbellId] = useState<string | null>(null);
  const [scanlines, setScanlines] = useState(false);
  /** Addresses whose own login (`stream_auth` and so on) goes with this save. */
  const [removedLogins, setRemovedLogins] = useState<("stream" | "small_stream" | "snapshot")[]>([]);
  const [stunServer, setStunServer] = useState("");

  const cameras = settings?.cameras || [];

  // The doorbell picker lists Home Assistant's bells, so it needs a connected
  // Home Assistant; without one it stays on screen, disabled, and says why.
  // Entities are fetched only while the dialog is open.
  const { data: haStatus, isPending: haStatusPending } = useHomeAssistantStatus();
  const haConnected = !!haStatus?.url && !!haStatus?.access_token;
  const { data: haEntities = [] } = useHomeAssistantEntities(undefined, haConnected && dialogOpen);
  const doorbellEntities = haEntities.filter((e) =>
    (DOORBELL_DOMAINS as readonly string[]).includes(e.domain),
  );
  // A saved bell Home Assistant no longer lists (renamed, removed, or HA not
  // connected) is still shown as the current choice, by its id, so opening the
  // dialog never makes it look as if there were none.
  if (doorbellId && !doorbellEntities.some((e) => e.entity_id === doorbellId)) {
    doorbellEntities.unshift(placeholderEntity(doorbellId));
  }
  // One bell shows one camera: a bell another camera has is listed, greyed
  // out, with that camera's name.
  const takenBells = takenDoorbells(cameras, editingCamera?.id);

  const resetForm = () => {
    setName("");
    setStreamType("mjpeg");
    setStreamUrl("");
    setSnapshotUrl("");
    setSmallUrl("");
    setShowUrls(false);
    setAuthEnabled(false);
    setAuthType("digest");
    setUsername("");
    setPassword("");
    setRoomId(null);
    setDoorbellId(null);
    setScanlines(false);
    setRemovedLogins([]);
    setStunServer("");
    setError("");
    setEditingCamera(null);
  };

  const openAddDialog = () => {
    resetForm();
    setDialogOpen(true);
  };

  const openEditDialog = (camera: CameraConfig) => {
    setEditingCamera(camera);
    setName(camera.name);
    setStreamType(camera.stream_type);
    // A small stream named in the address itself (`&away=`) is shown in its own field.
    setStreamUrl(withoutAway(camera.stream_url));
    setSmallUrl(camera.small_stream_url || (smallStreamOf(camera) ?? ""));
    setSnapshotUrl(camera.snapshot_url || "");
    setAuthEnabled(!!camera.auth);
    setAuthType(camera.auth?.type || "digest");
    setUsername(camera.auth?.username || "");
    setPassword(camera.auth?.password || "");
    setRoomId(camera.room_id ?? null);
    setDoorbellId(doorbellEntityId(camera.doorbell_entity_id));
    setScanlines(camera.scanlines === true);
    setRemovedLogins([]);
    setStunServer(camera.webrtc_config?.stun_server ?? "");
    setError("");
    setDialogOpen(true);
  };

  // Only for a camera that can play one; the field is not shown for the others.
  const canHaveSmall = streamType !== "mjpeg" && (!streamUrl.trim() || takesSmallStream({ stream_type: streamType, stream_url: streamUrl.trim() }));

  /** The addresses and logins as they are saved, and as a test of the small stream sends them. */
  const addressesWith = (small: string) => ({
    stream_type: streamType,
    stream_url: streamUrl.trim(),
    small_stream_url: (canHaveSmall && small.trim()) || undefined,
    snapshot_url: snapshotUrl.trim() || undefined,
    auth: authEnabled ? { username: username.trim(), password: password.trim(), type: authType } : undefined,
    ...Object.fromEntries(removedLogins.map((name) => [`${name}_auth`, undefined])),
  });

  const handleSave = async () => {
    if (!name.trim()) {
      setError(t("errorNameRequired"));
      return;
    }
    if (!streamUrl.trim()) {
      setError(t("errorStreamUrlRequired"));
      return;
    }
    if (authEnabled && (!username.trim() || !password.trim())) {
      setError(t("errorCredentialsRequired"));
      return;
    }
    // The server refuses these too; here the message is in the family's language.
    const problem =
      (streamUrl.trim() !== editingCamera?.stream_url && addressProblem(streamUrl.trim())) ||
      (canHaveSmall && smallUrl.trim() !== (editingCamera?.small_stream_url ?? "") && addressProblem(smallUrl.trim())) ||
      (snapshotUrl.trim() !== (editingCamera?.snapshot_url ?? "") && addressProblem(snapshotUrl.trim()));
    if (problem) {
      setError(t(({ ambiguous: "errorAddressAmbiguous", unreadable: "errorAddressUnreadable", option: "errorAddressOption" } as const)[problem]));
      return;
    }
    if (newSmallStreamProblem({ cameras: [{ ...editingCamera, ...addressesWith(smallUrl) }] }, { cameras: [editingCamera] }) !== null) {
      setError(t("errorSmallStream"));
      return;
    }
    if (doorbellId && takenBells.has(doorbellId)) {
      setError(t("doorbellTaken", { camera: takenBells.get(doorbellId) ?? "" }));
      return;
    }

    const stun = stunServer.trim();
    if (streamType !== "mjpeg" && stun && !normalizeStunServer(stun)) {
      setError(t("errorStunServer"));
      return;
    }
    const webrtcConfig =
      stun || editingCamera?.webrtc_config
        ? { ...editingCamera?.webrtc_config, stun_server: stun || undefined }
        : undefined;

    const updates = {
      name: name.trim(),
      ...addressesWith(smallUrl),
      ...savedStreams(editingCamera, streamUrl.trim(), canHaveSmall ? smallUrl.trim() : ""),
      webrtc_config: webrtcConfig,
      room_id: roomId,
      doorbell_entity_id: doorbellId,
      scanlines,
    };
    // What the field was opened with is the mask of the stored password, not the password.
    const masked = editingCamera?.auth?.password;
    if (masked && passwordNeededAgain({ cameras: [{ ...editingCamera, ...updates }] }, { cameras: [editingCamera] }, masked) !== null) {
      setError(t("errorPasswordAgain"));
      passwordInput.current?.select();
      return;
    }

    try {
      if (editingCamera) {
        await updateCamera.mutateAsync({ cameraId: editingCamera.id, updates });
      } else {
        await addCamera.mutateAsync({ ...updates, enabled: true });
      }
      setDialogOpen(false);
      resetForm();
    } catch (err) {
      setError(
        err instanceof SettingNotReadError
          ? tCommon("settingsNotReadToast")
          : err instanceof Error ? err.message : t("errorSaveFailed"),
      );
    }
  };

  // The PIN screen and "not read" speak for themselves (use-cameras.ts, app-query-client.ts).
  const saveFailed = (err: unknown) => {
    if (err instanceof SettingNotReadError || (err instanceof Error && err.message === "pin_required")) return;
    toast.error(t("errorSaveFailed"));
  };

  const handleToggle = async (camera: CameraConfig) => {
    try {
      await updateCamera.mutateAsync({
        cameraId: camera.id,
        updates: { enabled: !camera.enabled },
      });
    } catch (err) {
      saveFailed(err);
    }
  };

  const handleDelete = async (cameraId: string) => {
    try {
      await deleteCamera.mutateAsync(cameraId);
    } catch (err) {
      saveFailed(err);
    }
  };

  // An empty list only when there is none: not while it loads or after the
  // read failed, when "add your first camera" would be wrong.
  if (!settings) return <SettingsLoadGate queries={[settingsQuery]}>{null}</SettingsLoadGate>;

  return (
    <div className="flex flex-col gap-6">
      {/* Camera List */}
      <div>
        <Card>
          <CardContent className="p-3 sm:p-5">
            {cameras.length === 0 ? (
              <div className="text-center py-8">
                <Video className="size-12 mx-auto text-muted-foreground/50 mb-4" />
                <h2 className="font-medium mb-2">{t("emptyTitle")}</h2>
                <p className="text-sm text-muted-foreground mb-4">
                  {t("emptyDescription")}
                </p>
                <Button className="h-auto min-h-11 whitespace-normal" onClick={openAddDialog} variant="outline">
                  <Plus className="size-4 mr-2" />
                  {t("emptyAddButton")}
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {cameras
                  .sort((a, b) => a.position - b.position)
                  .map((camera) => (
                    <div
                      key={camera.id}
                      className={`grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-xl border p-3 transition-colors sm:grid-cols-[auto_minmax(0,1fr)_auto] ${
                        camera.enabled
                          ? "border-border/70 bg-muted/30"
                          : "border-dashed border-border text-muted-foreground"
                      }`}
                    >
                      <Video className="size-10 rounded-xl bg-primary/10 p-2.5 text-primary" aria-hidden="true" />

                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{camera.name}</span>
                          <Badge variant="outline" className="text-xs">
                            {camera.stream_type.toUpperCase()}
                          </Badge>
                          {doorbellEntityId(camera.doorbell_entity_id) && (
                            <span
                              role="img"
                              data-testid="camera-doorbell-indicator"
                              aria-label={t("doorbellBadge", { doorbell: camera.doorbell_entity_id! })}
                              title={t("doorbellBadge", { doorbell: camera.doorbell_entity_id! })}
                              className="shrink-0 text-muted-foreground"
                            >
                              <Bell className="size-3.5" aria-hidden="true" />
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground truncate">
                          {camera.stream_url}
                        </p>
                      </div>

                      <div className="col-span-full flex items-center justify-end gap-2 border-t border-border/60 pt-2 sm:col-span-1 sm:border-0 sm:pt-0">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleToggle(camera)}
                          className="size-11"
                          aria-label={camera.enabled ? t("disableAria", { name: camera.name }) : t("enableAria", { name: camera.name })}
                        >
                          {camera.enabled ? (
                            <Power className="size-4 text-success" />
                          ) : (
                            <PowerOff className="size-4 text-muted-foreground" />
                          )}
                        </Button>

                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => openEditDialog(camera)}
                          className="size-11"
                          aria-label={t("editCameraAria", { name: camera.name })}
                        >
                          <Pencil className="size-4" />
                        </Button>

                        <ConfirmDestructive
                          title={t("deleteDialogTitle")}
                          description={t("deleteDialogDescription", { name: camera.name })}
                          cancelLabel={t("deleteCancel")}
                          confirmLabel={t("deleteConfirm")}
                          onConfirm={() => handleDelete(camera.id)}
                        >
                          <Button
                            variant="ghost"
                            size="icon"
                            className="ml-2 size-11 text-destructive hover:text-destructive"
                            aria-label={t("deleteAria", { name: camera.name })}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </ConfirmDestructive>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Add Camera button (only shown when list is non-empty) */}
      {cameras.length > 0 && (
        <div className="flex justify-end">
          <Button className="h-auto min-h-11 whitespace-normal" onClick={openAddDialog}>
            <Plus className="size-4 mr-2" />
            {t("addButton")}
          </Button>
        </div>
      )}

      {/* Info */}
      <div>
        <Card>
          <CardContent className="p-3 sm:p-5">
            <h2 className="font-medium mb-3">{t("streamTypesHeading")}</h2>
            <div className="flex flex-col gap-3 text-sm">
              <div>
                <span className="font-medium">{t("streamTypeRtspName")}</span>
                <p className="text-muted-foreground">
                  {t("streamTypeRtspDescription")}
                </p>
              </div>
              <div>
                <span className="font-medium">{t("streamTypeWebrtcName")}</span>
                <p className="text-muted-foreground">
                  {t("streamTypeWebrtcDescription")}
                </p>
              </div>
              <div>
                <span className="font-medium">{t("streamTypeMjpegName")}</span>
                <p className="text-muted-foreground">
                  {t("streamTypeMjpegDescription")}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Add/Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={(open) => {
        if (!open) resetForm();
        setDialogOpen(open);
      }}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto [overflow-wrap:anywhere] [&_input]:h-11 md:[&_input]:h-12 [&_[role=combobox]]:h-11 md:[&_[role=combobox]]:h-12">
          <DialogHeader>
            <DialogTitle>
              {editingCamera ? t("dialogEditTitle") : t("dialogAddTitle")}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-4 mt-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="camera-name">{t("nameLabel")}</Label>
              <Input
                id="camera-name"
                placeholder={t("namePlaceholder")}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            {/*
              Offered only once the rooms are known. While they load, or if
              the request failed, `roomId` is left exactly as it was loaded,
              so saving the dialog for an unrelated edit never silently clears
              a room the picker could not show. A household with no rooms has
              nothing to choose and gets no field.
            */}
            {!roomsLoading && !roomsError && rooms.length > 0 && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="camera-room">{t("roomLabel")}</Label>
                <Select
                  value={roomId && rooms.some((r) => r.id === roomId) ? roomId : "none"}
                  onValueChange={(value) => setRoomId(value === "none" ? null : value)}
                >
                  <SelectTrigger id="camera-room">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("roomNone")}</SelectItem>
                    {rooms.map((room) => (
                      <SelectItem key={room.id} value={room.id}>
                        {room.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{t("roomHint")}</p>
              </div>
            )}

            <EntitySelector
              id="camera-doorbell"
              label={t("doorbellLabel")}
              value={doorbellId ?? undefined}
              onChange={(value) => setDoorbellId(value || null)}
              entities={doorbellEntities}
              disabled={!haConnected}
              unavailableReason={(entity) => {
                const owner = takenBells.get(entity.entity_id);
                return owner !== undefined ? t("doorbellTaken", { camera: owner }) : undefined;
              }}
              searchPlaceholder={t("doorbellSearchPlaceholder")}
              noneLabel={t("doorbellNone")}
              selectPlaceholder={t("doorbellSelectPlaceholder")}
              moreCountLabel={(count) => t("doorbellMoreCount", { count })}
              description={
                <>
                  {!haConnected && !haStatusPending && (
                    <p className="mb-1 text-foreground" data-testid="camera-doorbell-not-connected">
                      {t("doorbellNotConnected")}
                    </p>
                  )}
                  <p>
                    {t("doorbellHint")}{" "}
                    <a
                      href={DOORBELL_DOCS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary hover:underline"
                    >
                      {t("doorbellDocsLink")}
                    </a>
                  </p>
                </>
              }
            />

            <div className="flex flex-col gap-2">
              <Label htmlFor="stream-type">{t("streamTypeLabel")}</Label>
              <Select value={streamType} onValueChange={(v) => setStreamType(v as CameraStreamType)}>
                <SelectTrigger id="stream-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="rtsp">{t("streamTypeRtspName")}</SelectItem>
                  <SelectItem value="webrtc">{t("streamTypeWebrtcName")}</SelectItem>
                  <SelectItem value="mjpeg">{t("streamTypeMjpegName")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="stream-url">{t("streamUrlLabel")}</Label>
              <div className="relative">
                <Input
                  id="stream-url"
                  type={showUrls ? "text" : "password"}
                  placeholder={
                    streamType === "rtsp"
                      ? t("streamUrlPlaceholderRtsp")
                      : streamType === "webrtc"
                      ? t("streamUrlPlaceholderWebrtc")
                      : t("streamUrlPlaceholderMjpeg")
                  }
                  value={streamUrl}
                  onChange={(e) => setStreamUrl(e.target.value)}
                  className="pr-11 md:pr-12"
                />
                <button aria-label={showUrls ? t("hideUrlsAria") : t("showUrlsAria")} aria-pressed={showUrls}
                  type="button"
                  onClick={() => setShowUrls(!showUrls)}
                  className="absolute right-0 top-0 grid size-11 place-items-center text-muted-foreground hover:text-foreground md:size-12"
                >
                  {showUrls ? (
                    <EyeOff className="size-4" />
                  ) : (
                    <Eye className="size-4" />
                  )}
                </button>
              </div>
              <OwnLoginHint login={editingCamera?.stream_auth} removed={removedLogins.includes("stream")} onRemove={() => setRemovedLogins((l) => [...l, "stream"])} />
            </div>

            {canHaveSmall && (
              <SmallStreamField
                large={streamUrl}
                named={streamType === "webrtc" && (!streamUrl.trim() || namedStream(streamUrl) !== null)}
                value={smallUrl}
                onChange={setSmallUrl}
                show={showUrls}
                cameraWith={(small) => ({ ...editingCamera, ...addressesWith(small) })}
              >
                <OwnLoginHint login={editingCamera?.small_stream_auth} removed={removedLogins.includes("small_stream")} onRemove={() => setRemovedLogins((l) => [...l, "small_stream"])} />
              </SmallStreamField>
            )}

            <div className="flex flex-col gap-2">
              <Label htmlFor="snapshot-url">{t("snapshotUrlLabel")}</Label>
              <Input
                id="snapshot-url"
                type={showUrls ? "text" : "password"}
                placeholder={t("snapshotUrlPlaceholder")}
                value={snapshotUrl}
                onChange={(e) => setSnapshotUrl(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {t("snapshotUrlHint")}
              </p>
              <OwnLoginHint login={editingCamera?.snapshot_auth} removed={removedLogins.includes("snapshot")} onRemove={() => setRemovedLogins((l) => [...l, "snapshot"])} />
            </div>

            {streamType !== "mjpeg" && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="stun-server">{t("stunServerLabel")}</Label>
                <Input
                  id="stun-server"
                  placeholder={t("stunServerPlaceholder")}
                  value={stunServer}
                  onChange={(e) => setStunServer(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{t("stunServerHint")}</p>
              </div>
            )}

            {/* A look, not a feature: off unless someone wants it. */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="camera-scanlines">{t("scanlinesLabel")}</Label>
                <Switch
                  aria-label={t("scanlinesLabel")}
                  id="camera-scanlines"
                  checked={scanlines}
                  onCheckedChange={setScanlines}
                />
              </div>
              <p className="text-xs text-muted-foreground">{t("scanlinesHint")}</p>
            </div>

            {/* Authentication */}
            <div className="flex flex-col gap-3 pt-2 border-t">
              <div className="flex items-center justify-between">
                <Label htmlFor="auth-enabled">{t("authLabel")}</Label>
                <Switch
                  aria-label={t("authLabel")}
                  id="auth-enabled"
                  checked={authEnabled}
                  onCheckedChange={setAuthEnabled}
                />
              </div>

              {authEnabled && (
                <>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="auth-type">{t("authTypeLabel")}</Label>
                    <Select value={authType} onValueChange={(v) => setAuthType(v as "basic" | "digest")}>
                      <SelectTrigger id="auth-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="digest">{t("authTypeDigest")}</SelectItem>
                        <SelectItem value="basic">{t("authTypeBasic")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="username">{t("usernameLabel")}</Label>
                      <Input
                        id="username"
                        placeholder={t("usernamePlaceholder")}
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                      />
                    </div>
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="password">{t("passwordLabel")}</Label>
                      <Input
                        id="password"
                        ref={passwordInput}
                        type="password"
                        placeholder="••••••••"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}
            </div>

            {error && (
              <div className="flex items-center gap-2 text-destructive text-sm">
                <AlertCircle className="size-4 shrink-0" />
                {error}
              </div>
            )}

            <Button
              onClick={handleSave}
              disabled={addCamera.isPending || updateCamera.isPending}
              className="h-11 w-full md:h-12"
            >
              <BusyIcon busy={addCamera.isPending || updateCamera.isPending} icon={Check} className="size-4 mr-2" />
              {addCamera.isPending || updateCamera.isPending ? t("savingButton") : editingCamera ? t("saveButton") : t("addSubmitButton")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Says that an address signs in on its own, not with the fields, and takes that login away. */
function OwnLoginHint({ login, removed, onRemove }: { login?: { username: string }; removed: boolean; onRemove: () => void }) {
  const t = useTranslations("settings.cameras");
  if (!login || removed) return null;
  return (
    <div className="flex flex-col items-start gap-1">
      <p className="text-xs text-muted-foreground">{t("ownLoginHint", { username: login.username })}</p>
      <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={onRemove}>
        {t("ownLoginRemove")}
      </Button>
    </div>
  );
}

/** A saved doorbell Home Assistant does not list (any more), shown by its id. */
function placeholderEntity(entityId: string): HAEntity {
  return {
    entity_id: entityId,
    domain: entityId.split(".")[0],
    name: entityId,
    state: "unavailable",
    attributes: {},
    last_changed: "",
  };
}

// ============================================================================
// Driver manifest
// ============================================================================

export const go2rtcDriver: CameraDriver<CameraSettings> = {
  id: "go2rtc",
  displayNameKey: "displayName",
  icon: Video,
  Card: Go2rtcCard,
  ConfigForm: Go2rtcConfigForm,
  isConfigured: (config) =>
    Boolean(config?.cameras?.length && config.cameras.length > 0),
};
