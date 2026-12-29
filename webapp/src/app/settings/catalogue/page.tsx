"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  Boxes,
  Plus,
  Pencil,
  Trash2,
  Search,
  Upload,
  Link as LinkIcon,
  X,
  Check,
  Loader2,
  ImageIcon,
  WifiOff,
  Download,
  Star,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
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
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ImportRoomsDialog } from "@/components/settings/import-rooms-dialog";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { useKeyboardShortcuts, useSwipeNavigation } from "@/hooks";
import {
  useCatalogue,
  useAddCatalogueItem,
  useUpdateCatalogueItem,
  useDeleteCatalogueItem,
  useReorderCatalogue,
  CatalogueDuplicateError,
  type CatalogueList,
} from "@/hooks/use-catalogue";
import { useQueryClient } from "@tanstack/react-query";
import { useRooms } from "@/hooks/use-rooms-table";
import {
  useHomeAssistantEntities,
  useHomeAssistantEntityStates,
  useHomeAssistantStatus,
} from "@/hooks/use-home-assistant";
import { useFamilyStore } from "@/stores/family-store";
import type { CatalogueItem } from "@/types/database";
import type { HAEntity } from "@/types/home-assistant";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { SortableList } from "@/components/catalogue/sortable-list";
import { favouritesOf } from "@/lib/ha/room-rows";
import { cn } from "@/lib/utils";
import { isUnread, readFailed, SettingsLoadGate } from "@/components/settings/settings-load-gate";

/**
 * Names a device the same way `migrations/010_catalogue_items.sql` names one:
 * the entity's own friendly name if it has one, otherwise its entity-id
 * suffix in sentence case ("light.under_cupboard" -> "Under cupboard"),
 * otherwise the raw entity id. Keeping this in step with the SQL is the
 * point — a device added by hand here and one carried over by the migration
 * must not be nameable two different ways.
 */
function deriveCatalogueName(entity: HAEntity): string {
  const friendly = entity.attributes?.friendly_name?.trim();
  if (friendly) return friendly.slice(0, 120);

  const suffix = entity.entity_id.split(".")[1]?.replace(/_/g, " ") ?? "";
  if (suffix) {
    return (suffix.charAt(0).toUpperCase() + suffix.slice(1)).slice(0, 120);
  }
  return entity.entity_id.slice(0, 120);
}

interface ImageSearchResult {
  url: string;
  thumbnail: string;
  title: string;
  source: string;
}

/**
 * Search first, upload and paste always available beside it — RFC-006 §4.
 * Never hides the escape hatches behind the search tab: the scrapers this
 * used to lean on rotted once already, and a confident wrong photo of
 * someone's washing machine is worse than none.
 */
function DeviceImagePicker({
  value,
  onChange,
  seedQuery,
  familyId,
}: {
  value: string | null;
  onChange: (url: string | null) => void;
  seedQuery: string;
  familyId: string | undefined;
}) {
  const t = useTranslations("catalogue");
  const tCommon = useTranslations("common");
  const [query, setQuery] = useState(seedQuery);
  const [results, setResults] = useState<ImageSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteValue, setPasteValue] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const search = async () => {
    if (!query.trim() || !familyId || searching) return;
    setSearching(true);
    try {
      const params = new URLSearchParams({
        q: query.trim(),
        family_id: familyId,
        limit: "12",
        mode: "general",
      });
      const res = await fetch(`/api/images/search?${params}`);
      const data = await res.json();
      setResults(Array.isArray(data.results) ? data.results : []);
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const upload = async (file: File) => {
    if (!familyId) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("image", file);
      formData.append("family_id", familyId);
      const res = await fetch("/api/catalogue/upload-image", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      onChange(data.url);
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      setUploading(false);
    }
  };

  if (value) {
    return (
      <div className="relative aspect-video w-full max-w-xs overflow-hidden rounded-xl bg-muted">
        <img src={value} alt="" className="size-full object-cover" />
        <Button
          type="button"
          variant="destructive"
          size="icon"
          className="absolute right-2 top-2"
          onClick={() => onChange(null)}
          aria-label={t("imageRemove")}
        >
          <X className="size-4" />
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <Input
          aria-label={t("imageSearch")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void search();
            }
          }}
          placeholder={t("imageSearch")}
        />
        <Button aria-label={t("imageSearch")} type="button" onClick={() => void search()} disabled={searching || !query.trim()}>
          {searching ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
        </Button>
      </div>

      {results.length > 0 && (
        <div className="grid grid-cols-4 gap-2 max-h-48 overflow-y-auto">
          {results.map((r, i) => (
            <button
              key={`${r.url}-${i}`}
              type="button"
              onClick={() => onChange(r.url)}
              className="relative aspect-square overflow-hidden rounded-lg bg-muted transition-all hover:ring-2 hover:ring-primary"
            >
              <img
                src={r.thumbnail || r.url}
                alt={r.title}
                className="size-full object-cover"
                loading="lazy"
              />
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
            e.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          {uploading ? (
            <Loader2 className="mr-2 size-4 animate-spin" />
          ) : (
            <Upload className="mr-2 size-4" />
          )}
          {t("imageUpload")}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setPasteOpen((v) => !v)}>
          <LinkIcon className="mr-2 size-4" />
          {t("imagePaste")}
        </Button>
      </div>

      {pasteOpen && (
        <div className="flex gap-2">
          <Input
            aria-label={t("imagePaste")}
            value={pasteValue}
            onChange={(e) => setPasteValue(e.target.value)}
            placeholder="https://…"
          />
          <Button
            type="button"
            disabled={!pasteValue.trim()}
            aria-label={tCommon("save")}
            onClick={() => {
              onChange(pasteValue.trim());
              setPasteValue("");
              setPasteOpen(false);
            }}
          >
            <Check className="size-4" />
          </Button>
        </div>
      )}
    </div>
  );
}

export default function CataloguePage() {
  useKeyboardShortcuts();
  useSwipeNavigation();
  const t = useTranslations("catalogue");
  const tCommon = useTranslations("common");
  const { family } = useFamilyStore();
  const queryClient = useQueryClient();

  const catalogueQuery = useCatalogue();
  const { data: catalogue } = catalogueQuery;
  const { data: rooms, isLoading: roomsLoading, isError: roomsError } = useRooms();
  // "Not yet known" and "known to have failed" both have to be kept apart
  // from "known to be empty" — collapsing either into empty is how a
  // household gets told to go make rooms it already has, or how a device
  // gets filed under "No room" (or has its real room silently cleared)
  // before/without the answer actually being known.
  const roomsUnknown = roomsLoading || roomsError;
  const haStatusQuery = useHomeAssistantStatus();
  const { data: haStatus } = haStatusQuery;
  const isConnected = Boolean(haStatus?.url && haStatus?.access_token);

  const { data: haEntities = [] } = useHomeAssistantEntities(undefined, isConnected);
  const entityIds = useMemo(
    () =>
      catalogue
        .filter((item): item is CatalogueItem & { entity_id: string } => item.kind === "ha_entity" && !!item.entity_id)
        .map((item) => item.entity_id),
    [catalogue],
  );
  const { data: liveStates = [] } = useHomeAssistantEntityStates(entityIds, isConnected);
  const stateByEntityId = useMemo(() => {
    const map = new Map<string, HAEntity>();
    for (const e of liveStates) map.set(e.entity_id, e);
    return map;
  }, [liveStates]);

  const addItem = useAddCatalogueItem();
  const updateItem = useUpdateCatalogueItem();
  const deleteItem = useDeleteCatalogueItem();
  const [importOpen, setImportOpen] = useState(false);

  // Add-device picker: tick any number, choose one room for all of them,
  // add them in one go.
  const [addOpen, setAddOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const [addRoomId, setAddRoomId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const catalogueEntityIds = useMemo(
    () => new Set(entityIds),
    [entityIds],
  );
  const availableEntities = useMemo(
    () => haEntities.filter((e) => !catalogueEntityIds.has(e.entity_id)),
    [haEntities, catalogueEntityIds],
  );
  const filteredEntities = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return availableEntities;
    return availableEntities.filter(
      (e) => deriveCatalogueName(e).toLowerCase().includes(q) || e.entity_id.toLowerCase().includes(q),
    );
  }, [availableEntities, filter]);
  // Counted from what can still be added, so a ticked entity that has since
  // landed in the catalogue (another screen, or a duplicate) is not counted.
  // A ticked one the filter hides still is: it is still going to be added.
  const tickedEntities = useMemo(
    () => availableEntities.filter((e) => ticked.has(e.entity_id)),
    [availableEntities, ticked],
  );

  function resetAdd() {
    setAddOpen(false);
    setFilter("");
    setTicked(new Set());
    setAddRoomId(null);
  }

  // Not while adding: the loop below writes the ticks back when it ends, and
  // a dialog closed under it would reopen with them.
  function onAddOpenChange(open: boolean) {
    if (open) setAddOpen(true);
    else if (!adding) resetAdd();
  }

  function toggleTicked(entityId: string, on: boolean) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(entityId);
      else next.delete(entityId);
      return next;
    });
  }

  async function handleAddSelected() {
    if (tickedEntities.length === 0 || adding) return;
    // The chosen room only counts against a known room list, the same rule as
    // the edit dialog's: while rooms are unknown nothing is sent, and a device
    // lands under "No room" because nobody picked one, not because of a guess.
    const roomId =
      !roomsUnknown && addRoomId !== null && rooms.some((r) => r.id === addRoomId) ? addRoomId : null;
    setAdding(true);
    const failed = new Set<string>();
    let duplicates = 0;
    // One at a time: the API takes one row per request, and in order means the
    // devices land in the room in the order they were listed.
    for (const entity of tickedEntities) {
      try {
        await addItem.mutateAsync({
          kind: "ha_entity",
          entity_id: entity.entity_id,
          name: deriveCatalogueName(entity),
          ...(roomId ? { room_id: roomId } : {}),
        });
      } catch (err) {
        // Already on the list (another screen got there first): that one is
        // done, not failed. Only a real failure stays ticked for a retry.
        if (err instanceof CatalogueDuplicateError) duplicates += 1;
        else failed.add(entity.entity_id);
      }
    }
    setAdding(false);
    // The hook refreshes the list only after a success; a duplicate means the
    // list we hold is behind the server, so ask again either way.
    if (duplicates > 0 || failed.size > 0) {
      void queryClient.invalidateQueries({ queryKey: ["catalogue", family?.id] });
    }
    if (duplicates > 0) toast.info(t("duplicate"));
    if (failed.size === 0) {
      resetAdd();
      return;
    }
    // What failed stays ticked and the dialog stays open, so trying again is
    // one press; what went in has left the list on its own.
    setTicked(failed);
    toast.error(t("addSomeFailed", { count: failed.size }));
  }

  const favouriteItem = useUpdateCatalogueItem();
  // Rows whose star is waiting for its answer: a second tap meanwhile would
  // send the same value again (the row has not changed yet), not undo it.
  const [favouritePending, setFavouritePending] = useState<ReadonlySet<string>>(() => new Set());
  async function handleToggleFavourite(item: CatalogueItem) {
    if (favouritePending.has(item.id)) return;
    setFavouritePending((prev) => new Set(prev).add(item.id));
    try {
      await favouriteItem.mutateAsync({ id: item.id, favourite: !item.favourite });
    } catch {
      toast.error(t("saveFailed"));
    } finally {
      setFavouritePending((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  }

  // Dragged into a new order: the hook moves the cache at once and puts it
  // back if the server refuses; the promise lets the list hold the dropped
  // order until then. Each call names one whole list — a room's devices, the
  // room-less ones, or every favourite — as the reorder route requires.
  const reorder = useReorderCatalogue();
  function handleReorder(list: CatalogueList, ids: string[]) {
    return reorder.mutateAsync({ list, ids }).catch(() => {
      toast.error(t("reorder.failed"));
    });
  }

  // Edit dialog
  const [editing, setEditing] = useState<CatalogueItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editRoomId, setEditRoomId] = useState<string | null>(null);
  const [editImage, setEditImage] = useState<string | null>(null);
  const [editAllOff, setEditAllOff] = useState(false);
  // Lights are always in a room's "All off"; a switch is only when ticked,
  // and the API refuses the tick on anything else.
  const editingIsSwitch = editing?.kind === "ha_entity" && !!editing.entity_id?.startsWith("switch.");

  function openEdit(item: CatalogueItem) {
    setEditing(item);
    setEditName(item.name);
    setEditRoomId(item.room_id);
    setEditImage(item.image_url);
    setEditAllOff(item.all_off);
  }

  // A `room_id` the currently loaded rooms no longer contain — the FK is
  // `ON DELETE SET NULL` so a live edit shouldn't produce one, but resolving
  // it once here keeps what the picker displays and what Save actually
  // sends in agreement, rather than showing "No room" while quietly still
  // holding the stale id.
  //
  // The membership check only runs once `rooms` is a real, known answer.
  // While it's loading or errored, `rooms` is the same empty array a truly
  // room-less family would have — checking membership against it then
  // would read every real room_id as dangling and silently null it out.
  // Passing `editRoomId` straight through here means a Save fired during
  // that window (the button is also disabled for it, belt and braces per
  // the incident this fixes) resends the item's own unmodified id instead
  // of clearing it.
  const resolvedEditRoomId = roomsUnknown
    ? editRoomId
    : editRoomId !== null && rooms.some((r) => r.id === editRoomId)
      ? editRoomId
      : null;

  async function saveEdit() {
    if (!editing || !editName.trim()) return;
    try {
      await updateItem.mutateAsync({
        id: editing.id,
        name: editName.trim(),
        // The legacy free-text `room` is deliberately not sent here —
        // RFC-007 §3 keeps it exactly as the migration left it, unread,
        // as what a household recovers from if the migration guessed
        // wrong. Only `room_id` is written by this screen now.
        room_id: resolvedEditRoomId,
        // Empty string, not undefined: the update route only touches a
        // field when the key is present, and an empty string clears it the
        // same way `null` would (see route.ts's trim-then-null fallback).
        // The hook's own type is `string`, not `string | null`.
        image_url: editImage ?? "",
        ...(editingIsSwitch ? { all_off: editAllOff } : {}),
      });
      setEditing(null);
    } catch {
      toast.error(t("saveFailed"));
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteItem.mutateAsync(id);
    } catch {
      toast.error(t("saveFailed"));
    }
  }

  /**
   * Grouped by `room_id`, never by the legacy free-text `room` — that field
   * stays in the database unread, which only means something if this screen
   * actually doesn't read it. `rooms` is already ordered by position then
   * name (`useRooms()`), so iterating it directly gives the right heading
   * order for free.
   *
   * A `room_id` pointing at a room that no longer exists (shouldn't happen —
   * the FK is `ON DELETE SET NULL` — but asserted defensively) falls into
   * the same "no room" bucket as a null one, rather than vanishing.
   */
  const grouped = useMemo(() => {
    const byRoom = new Map<string, CatalogueItem[]>();
    for (const room of rooms) byRoom.set(room.id, []);
    const unroomed: CatalogueItem[] = [];
    for (const item of catalogue) {
      if (item.room_id && byRoom.has(item.room_id)) {
        byRoom.get(item.room_id)!.push(item);
      } else {
        unroomed.push(item);
      }
    }
    return { byRoom, unroomed };
  }, [catalogue, rooms]);

  /** Every favourite, in the family's chosen order (a missing place last) — the room screen's own rule. */
  const favourites = useMemo(() => favouritesOf(catalogue), [catalogue]);
  const roomNameById = useMemo(() => new Map(rooms.map((r) => [r.id, r.name])), [rooms]);

  /** One row, with or without a grip; the same everywhere it is listed. */
  const deviceRow = (item: CatalogueItem, roomLabel: ReactNode, handle?: ReactNode) => (
    <DeviceRow
      key={item.id}
      item={item}
      handle={handle}
      roomLabel={roomLabel}
      state={item.entity_id ? stateByEntityId.get(item.entity_id) : undefined}
      t={t}
      tCommon={tCommon}
      favouritePending={favouritePending.has(item.id)}
      onToggleFavourite={() => void handleToggleFavourite(item)}
      onEdit={() => openEdit(item)}
      onDelete={() => handleDelete(item.id)}
    />
  );

  /** A room's devices (or the room-less ones), in their own draggable order. */
  const roomList = (label: string, items: CatalogueItem[]) => (
    <SortableList
      label={label}
      items={items}
      itemName={(item) => item.name}
      onReorder={(ids) => handleReorder("devices", ids)}
      // The heading above names the room; the row does not say it again.
      renderItem={(item, handle) => deviceRow(item, null, handle)}
    />
  );

  /** The room a favourite lives in, said the same way its room's list says it. */
  const favouriteRoomLabel = (item: CatalogueItem): ReactNode =>
    roomsLoading ? (
      <Skeleton className="h-3 w-20" />
    ) : roomsError ? (
      t("roomsUnavailable")
    ) : (
      (item.room_id && roomNameById.get(item.room_id)) || t("roomNone")
    );

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
      <div className="relative z-10 max-w-2xl mx-auto flex flex-col gap-6">
        <PageHeader
          icon={Boxes}
          title={t("title")}
          subtitle={t("description")}
          actions={
            <>
              {isConnected && (
                <Button variant="outline" className="min-h-11 max-w-full whitespace-normal" onClick={() => setImportOpen(true)}>
                  <Download className="size-4 shrink-0" />
                  {t("importRooms")}
                </Button>
              )}
              <Button className="min-h-11 max-w-full whitespace-normal" onClick={() => setAddOpen(true)}>
                <Plus className="mr-2 size-4" />
                {t("addDevice")}
              </Button>
            </>
          }
        />

        {!isUnread(haStatusQuery) && !isConnected && (
          <Card className="flex items-center gap-3 border-dashed p-4 text-sm text-muted-foreground">
            <WifiOff className="size-4 shrink-0" />
            <span>{t("notConnected")}</span>
          </Card>
        )}

        {isUnread(catalogueQuery) || readFailed(haStatusQuery) ? (
          <SettingsLoadGate queries={[catalogueQuery, haStatusQuery]} />
        ) : catalogue.length === 0 ? (
          <EmptyState
            icon={Boxes}
            title={t("empty")}
            description={isConnected ? t("emptyHint") : t("notConnected")}
            action={
              isConnected
                ? { label: t("addDevice"), onClick: () => setAddOpen(true), variant: "default" }
                : undefined
            }
          />
        ) : (
          <div className="flex flex-col gap-6">
            {favourites.length > 0 && (
              <section aria-labelledby="catalogue-favourites" className="flex flex-col gap-2">
                <div className="flex flex-col gap-0.5 px-1">
                  <h2 id="catalogue-favourites" className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
                    <Star className="size-3.5 fill-current text-amber-500" aria-hidden="true" />
                    {t("favouritesTitle")}
                  </h2>
                  <p className="text-xs text-muted-foreground">{t("favouritesHint")}</p>
                </div>
                <SortableList
                  label={t("favouritesTitle")}
                  items={favourites}
                  itemName={(item) => item.name}
                  onReorder={(ids) => handleReorder("favourites", ids)}
                  renderItem={(item, handle) => deviceRow(item, favouriteRoomLabel(item), handle)}
                />
              </section>
            )}
            {roomsUnknown ? (
              // The catalogue is known and non-empty, but which room each item
              // belongs to is not (still loading, or the rooms query failed) —
              // grouping now would file every roomed device under "No room"
              // until it is, the same wrong-while-loading (or wrong-while-
              // errored) state as the picker claiming there are no rooms.
              // Devices still render (nothing about them is unknown), just flat
              // and without committing to a heading; each row's own room text
              // says exactly what's true — "still finding out" while loading,
              // "couldn't find out" on error — rather than guessing "No room".
              <div className="flex flex-col gap-2">
                {/* No grips here: which list a device belongs to is not known yet. */}
                {catalogue.map((item) =>
                  deviceRow(item, roomsLoading ? <Skeleton className="h-3 w-20" /> : t("roomsUnavailable")),
                )}
              </div>
            ) : (
              <>
                {rooms.map((room) => {
                  const items = grouped.byRoom.get(room.id) ?? [];
                  if (items.length === 0) return null;
                  return (
                    <div key={room.id} className="flex flex-col gap-2">
                      <h2 className="px-1 text-sm font-medium text-muted-foreground">{room.name}</h2>
                      {roomList(room.name, items)}
                    </div>
                  );
                })}
                {grouped.unroomed.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <h2 className="px-1 text-sm font-medium text-muted-foreground">{t("roomNone")}</h2>
                    {roomList(t("roomNone"), grouped.unroomed)}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Add device */}
      <ImportRoomsDialog open={importOpen} onOpenChange={setImportOpen} />

      <Dialog open={addOpen} onOpenChange={onAddOpenChange}>
        <DialogContent className="flex max-h-[min(80vh,calc(100dvh-2rem-var(--safety-banner-offset,0px)))] flex-col">
          <DialogHeader>
            <DialogTitle>{t("addDevice")}</DialogTitle>
            <DialogDescription>{t("search")}</DialogDescription>
          </DialogHeader>
          {!isConnected ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("notConnected")}</p>
          ) : (
            <>
              <Input
                aria-label={t("search")}
                className="h-11 shrink-0"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={t("search")}
                autoFocus
              />
              <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
                {filteredEntities.map((entity) => {
                  const name = deriveCatalogueName(entity);
                  const isTicked = ticked.has(entity.entity_id);
                  return (
                    // The whole row is the checkbox's label: a large target
                    // on a wall screen, and the device's name is its name.
                    <label
                      key={entity.entity_id}
                      className={`flex min-h-11 shrink-0 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-muted/60 ${
                        isTicked ? "border-primary bg-primary/[0.06]" : "border-border/60"
                      } ${adding ? "pointer-events-none opacity-50" : ""}`}
                    >
                      <input
                        type="checkbox"
                        className="size-5 shrink-0 accent-[hsl(var(--primary))]"
                        checked={isTicked}
                        disabled={adding}
                        onChange={(e) => toggleTicked(entity.entity_id, e.target.checked)}
                      />
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <span className="block font-medium">{name}</span>
                        <span className="block text-xs text-muted-foreground">{entity.entity_id}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="catalogue-add-room">{t("roomPicker")}</Label>
                {roomsLoading ? (
                  // Same as the edit dialog: not "No room" before it's known.
                  <Skeleton className="h-9 w-full rounded-md" />
                ) : roomsError ? (
                  // Nothing is sent for the room then: the devices are added
                  // without one, which is true — nobody chose one.
                  <p className="text-sm text-muted-foreground">{t("roomsUnavailable")}</p>
                ) : rooms.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("noRoomsYet")}{" "}
                    <Link href="/settings/homeassistant/rooms" className="underline underline-offset-2">
                      {t("noRoomsLink")}
                    </Link>
                  </p>
                ) : (
                  <Select
                    value={addRoomId ?? "none"}
                    onValueChange={(value) => setAddRoomId(value === "none" ? null : value)}
                    disabled={adding}
                  >
                    <SelectTrigger id="catalogue-add-room">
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
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" disabled={adding} onClick={resetAdd}>
                  {tCommon("cancel")}
                </Button>
                <Button
                  disabled={tickedEntities.length === 0 || adding || roomsLoading}
                  onClick={() => void handleAddSelected()}
                >
                  {adding && <Loader2 className="mr-2 size-4 animate-spin" />}
                  {t("addSelected", { count: tickedEntities.length })}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit device */}
      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing?.name}</DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="catalogue-name">{t("name")}</Label>
              <Input
                id="catalogue-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                maxLength={120}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="catalogue-room">{t("roomPicker")}</Label>
              {roomsLoading ? (
                // "No rooms yet" is a claim about the household's data, not
                // about the query's state — rendering it before the query
                // has resolved would tell a household with rooms that it
                // has none, for exactly as long as the request takes.
                <Skeleton className="h-9 w-full rounded-md" />
              ) : roomsError ? (
                // A failed request is not evidence the household has no
                // rooms — it's evidence we don't know. Say that, rather
                // than "no rooms yet" (which invites leaving to go create
                // ones that already exist) or silently falling back to an
                // empty picker.
                <p className="text-sm text-muted-foreground">{t("roomsUnavailable")}</p>
              ) : rooms.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("noRoomsYet")}{" "}
                  <Link href="/settings/homeassistant/rooms" className="underline underline-offset-2">
                    {t("noRoomsLink")}
                  </Link>
                </p>
              ) : (
                <Select
                  value={resolvedEditRoomId ?? "none"}
                  onValueChange={(value) => setEditRoomId(value === "none" ? null : value)}
                >
                  <SelectTrigger id="catalogue-room">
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
              )}
            </div>
            {editingIsSwitch && (
              <div className="flex items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="catalogue-all-off">{t("allOffLabel")}</Label>
                  <p id="catalogue-all-off-hint" className="text-xs text-muted-foreground">
                    {t("allOffHint")}
                  </p>
                </div>
                <Switch
                  id="catalogue-all-off"
                  checked={editAllOff}
                  onCheckedChange={setEditAllOff}
                  aria-label={t("allOffLabel")}
                  aria-describedby="catalogue-all-off-hint"
                />
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label>{t("image")}</Label>
              <DeviceImagePicker
                value={editImage}
                onChange={setEditImage}
                seedQuery={editName}
                familyId={family?.id}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              {tCommon("cancel")}
            </Button>
            {/* Also disabled while the room list is unknown (loading or
                errored) — not because Save writes the wrong thing in that
                window (resolvedEditRoomId already guards that), but so the
                window where it even could isn't reachable at all. */}
            <Button
              disabled={!editName.trim() || updateItem.isPending || roomsUnknown}
              onClick={() => void saveEdit()}
            >
              {updateItem.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}
              {tCommon("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}

function DeviceRow({
  item,
  handle,
  roomLabel,
  state,
  t,
  tCommon,
  favouritePending,
  onToggleFavourite,
  onEdit,
  onDelete,
}: {
  item: CatalogueItem;
  /** The drag grip, first in the row, where a list can be put in order. */
  handle?: ReactNode;
  /**
   * The heading of the group this row is rendered under — resolved from
   * `room_id` by the caller, never from the legacy `room` text. Passed in
   * rather than looked up again here so there is exactly one place on this
   * page that decides a device's room. A skeleton, not text, while the
   * caller doesn't know the answer yet (rooms still loading) — showing
   * "No room" before that is known is the same lie as the picker's, just
   * one row lower. `null` under a room's own heading, which already says it.
   */
  roomLabel: ReactNode;
  state: HAEntity | undefined;
  t: ReturnType<typeof useTranslations>;
  tCommon: ReturnType<typeof useTranslations>;
  /** The star's answer is still on its way; the star waits for it. */
  favouritePending: boolean;
  onToggleFavourite: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 sm:flex-nowrap",
        handle && "gap-1.5 py-2 pl-1 pr-2 sm:gap-3 sm:p-3 sm:pl-1.5",
      )}
    >
      {handle}

      <div
        className="relative size-12 shrink-0 overflow-hidden rounded-lg bg-muted"
      >
        {item.image_url ? (
          <img src={item.image_url} alt="" className="size-full object-cover" />
        ) : (
          <div className="flex size-full items-center justify-center" title={t("imageNone")}>
            <ImageIcon className="size-5 text-muted-foreground/50" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-medium [overflow-wrap:anywhere]">{item.name}</p>
        {/* A `<div>`, not `<p>`: `roomLabel` is a skeleton (a `<div>`) while
            rooms are still loading, and a block element can't nest inside
            a paragraph without an invalid-HTML console error. */}
        {/* Wraps rather than cuts: under Favourites a room's name is read
            whole, and the badge drops to a line below it on a phone. */}
        {(roomLabel != null || item.kind === "ha_entity") && (
          <div
            data-room-line
            className={cn(
              "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground",
              roomLabel == null && "sm:hidden",
            )}
          >
            {roomLabel != null && <div className="min-w-0 break-words">{roomLabel}</div>}
            {/* On a phone the state rides under the name: three 44 px buttons
                beside a badge would leave the name a few letters wide. */}
            {item.kind === "ha_entity" && (
              <Badge variant={state ? "secondary" : "neutral"} className="max-w-full whitespace-normal [overflow-wrap:anywhere] sm:hidden">
                {state ? state.state : t("unavailable")}
              </Badge>
            )}
          </div>
        )}
      </div>
      {item.kind === "ha_entity" && (
        <Badge variant={state ? "secondary" : "neutral"} className="hidden max-w-32 whitespace-normal [overflow-wrap:anywhere] sm:inline-flex">
          {state ? state.state : t("unavailable")}
        </Badge>
      )}
      <div className="flex w-full shrink-0 items-center justify-end gap-1 border-t border-border/50 pt-1 sm:w-auto sm:border-0 sm:pt-0 [&_button]:size-11">
        <Button
          variant="ghost"
          size="icon"
          onClick={onToggleFavourite}
          disabled={favouritePending}
          aria-pressed={item.favourite}
          aria-label={t("favourite", { name: item.name })}
        >
          <Star className={item.favourite ? "size-4 fill-current text-amber-500" : "size-4"} />
        </Button>
        <Button variant="ghost" size="icon" onClick={onEdit} aria-label={`${tCommon("edit")} ${item.name}`}>
          <Pencil className="size-4" />
        </Button>
        <ConfirmDestructive
          title={t("remove")}
          description={<><span className="font-medium [overflow-wrap:anywhere]">{item.name}</span>{t("removeConfirm")}</>}
          onConfirm={onDelete}
        >
          <Button
            variant="ghost"
            size="icon"
            className="text-destructive hover:text-destructive"
            aria-label={`${t("remove")} ${item.name}`}
          >
            <Trash2 className="size-4" />
          </Button>
        </ConfirmDestructive>
      </div>
    </div>
  );
}
