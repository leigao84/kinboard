"use client";

import { useRef, useState, type KeyboardEventHandler } from "react";
import { toast } from "sonner";
import { AnimatePresence, Reorder, useDragControls } from "framer-motion";
import { useTranslations } from "next-intl";
import {
  ArrowRight,
  Plus,
  Trash2,
  Edit,
  Home,
  Boxes,
  X,
  GripVertical,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { reorderWithKeys } from "@/components/settings/reorder-keys";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useRooms,
  useCreateRoomRow,
  useUpdateRoomRow,
  useDeleteRoomRow,
  RoomDuplicateError,
} from "@/hooks/use-rooms-table";
import type { Room } from "@/types/database";
import type { RoomIcon } from "@/types/home-assistant";
import { ICON_MAP, iconFor } from "@/components/home-assistant/room-icon";
import { ConfirmDestructive } from "@/components/confirm-destructive";
import { isUnread, SettingsLoadGate } from "@/components/settings/settings-load-gate";

// Room icon options for picker — labels come from translations via ICON_LABEL_KEYS
const ROOM_ICONS: readonly RoomIcon[] = [
  "home",
  "bed-double",
  "sofa",
  "utensils",
  "bath",
  "car",
  "tree",
  "briefcase",
  "baby",
  "tv",
  "door-open",
  "warehouse",
  "lamp",
  "armchair",
  "washing-machine",
  "coffee",
  "book",
] as const;

// Map RoomIcon (kebab-case) → camelCase for translation keys.
const ICON_LABEL_KEYS: Record<RoomIcon, string> = {
  home: "iconLabel_home",
  "bed-double": "iconLabel_bedDouble",
  sofa: "iconLabel_sofa",
  utensils: "iconLabel_utensils",
  bath: "iconLabel_bath",
  car: "iconLabel_car",
  tree: "iconLabel_tree",
  briefcase: "iconLabel_briefcase",
  baby: "iconLabel_baby",
  tv: "iconLabel_tv",
  "door-open": "iconLabel_doorOpen",
  warehouse: "iconLabel_warehouse",
  lamp: "iconLabel_lamp",
  armchair: "iconLabel_armchair",
  "washing-machine": "iconLabel_washingMachine",
  coffee: "iconLabel_coffee",
  book: "iconLabel_book",
};

// Room editor dialog
function RoomEditorDialog({
  room,
  isOpen,
  onClose,
  onSave,
}: {
  room?: Room;
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: { name: string; icon: RoomIcon; color?: string }) => void;
}) {
  const t = useTranslations("settings.homeassistantRooms");
  const [name, setName] = useState(room?.name || "");
  const [icon, setIcon] = useState<RoomIcon>((room?.icon as RoomIcon) || "home");
  const [color, setColor] = useState(room?.color || "");

  const handleSave = () => {
    if (!name.trim()) return;
    onSave({ name: name.trim(), icon, color: color || undefined });
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {room ? t("editorTitleEdit") : t("editorTitleNew")}
          </DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-4">
          {/* Room name */}
          <div className="flex flex-col gap-2">
            <Label htmlFor="room-name">{t("nameLabel")}</Label>
            <Input
              id="room-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("namePlaceholder")}
            />
          </div>

          {/* Icon picker */}
          <div className="flex flex-col gap-2">
            <Label id="room-icon-label">{t("iconLabel")}</Label>
            <div role="group" aria-labelledby="room-icon-label" className="grid grid-cols-4 sm:grid-cols-6 gap-2">
              {ROOM_ICONS.map((iconValue) => {
                const Icon = ICON_MAP[iconValue];
                const isSelected = icon === iconValue;
                return (
                  <button
                    key={iconValue}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setIcon(iconValue)}
                    className={`p-3 rounded-lg border-2 transition-all ${
                      isSelected
                        ? "border-primary bg-primary/20"
                        : "border-transparent bg-muted hover:bg-accent"
                    }`}
                    title={t(ICON_LABEL_KEYS[iconValue])}
                  >
                    <Icon className="size-5 mx-auto" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Color picker (optional) */}
          <div className="flex flex-col gap-2">
            <Label htmlFor="room-color">{t("colorLabel")}</Label>
            <div className="flex gap-2">
              <Input
                id="room-color"
                type="color"
                value={color || "#6366f1"}
                onChange={(e) => setColor(e.target.value)}
                className="w-14 h-10 p-1 cursor-pointer"
              />
              <Input
                aria-label={t("colorLabel")}
                value={color}
                onChange={(e) => setColor(e.target.value)}
                placeholder={t("colorPlaceholder")}
                className="flex-1"
              />
              {color && (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setColor("")}
                  aria-label={t("clearColorAria")}
                >
                  <X className="size-4" />
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose}>
            {t("editorCancel")}
          </Button>
          <Button variant="default" onClick={handleSave} disabled={!name.trim()}>
            {room ? t("editorSave") : t("editorCreate")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * One room in the list. Only the grip moves it, by drag or with the arrow
 * keys, as in settings/widgets: a drag that starts anywhere on the card
 * takes the swipe that should scroll the page, and has no keyboard way.
 */
function RoomRow({
  room,
  saving,
  onDragStart,
  onDragEnd,
  onMove,
  onEdit,
  onDelete,
}: {
  room: Room;
  /** An order is being saved: the grip waits (see isSavingOrder). */
  saving: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onMove: KeyboardEventHandler<HTMLButtonElement>;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("settings.homeassistantRooms");
  const controls = useDragControls();
  const Icon = iconFor(room.icon);

  return (
    <Reorder.Item
      value={room}
      dragListener={false}
      dragControls={controls}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={`bg-card rounded-xl border overflow-hidden ${saving ? "opacity-80" : ""}`}
    >
      <div className="flex items-center gap-3 p-4 pl-2">
        <button
          type="button"
          onPointerDown={(event) => {
            if (!saving) controls.start(event);
          }}
          onKeyDown={onMove}
          aria-disabled={saving || undefined}
          aria-keyshortcuts="ArrowUp ArrowDown"
          aria-label={t("reorderAria", { name: room.name })}
          className={`-mr-2 grid size-11 shrink-0 touch-none place-items-center rounded-xl text-muted-foreground hover:bg-muted ${
            saving ? "cursor-wait" : "cursor-grab active:cursor-grabbing"
          }`}
        >
          <GripVertical className="size-5" aria-hidden="true" />
        </button>
        <div
          className="p-2 rounded-lg"
          style={{
            backgroundColor: room.color ? `${room.color}20` : undefined,
            color: room.color ?? undefined,
          }}
        >
          {/* eslint-disable-next-line react-hooks/static-components -- iconFor() hands back one of a fixed set of module-level icons, never a new component */}
          <Icon className="size-5" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="font-semibold [overflow-wrap:anywhere]">{room.name}</h3>
        </div>
        <div className="flex gap-1">
          <Button variant="ghost" size="icon" className="size-11" onClick={onEdit} aria-label={t("editAria")}>
            <Edit className="size-4" />
          </Button>
          <ConfirmDestructive
            title={t("deleteDialogTitle")}
            description={`${room.name} — ${t("deleteKeepsDevices")}`}
            onConfirm={onDelete}
          >
            <Button
              variant="ghost"
              size="icon"
              className="size-11 text-muted-foreground hover:text-destructive"
              aria-label={t("deleteAria")}
            >
              <Trash2 className="size-4" />
            </Button>
          </ConfirmDestructive>
        </div>
      </div>
    </Reorder.Item>
  );
}

/** Whether two id lists hold the same ids, in any order. */
function sameMembers(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a);
  const setB = new Set(b);
  return setA.size === setB.size && [...setB].every((id) => setA.has(id));
}

export default function RoomsSettingsPage() {
  const t = useTranslations("settings.homeassistantRooms");
  const roomsQuery = useRooms();
  const createRoom = useCreateRoomRow();
  const updateRoom = useUpdateRoomRow();
  const deleteRoom = useDeleteRoomRow();

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<Room | undefined>();

  // Local working copy of the *order* (ids only) so dragging feels
  // immediate; resynced from the server whenever the set of rooms changes
  // (add/delete/refetch), same approach as settings/navigation — an
  // in-progress drag is otherwise preserved rather than clobbered by a
  // stray refetch. Deliberately not a copy of the Room objects themselves:
  // a rename or recolour doesn't change the id set, so a local copy of the
  // rows would never pick up the edit — the card would keep showing the
  // pre-save name after a successful PATCH. Rooms are looked up by id from
  // `roomsQuery.data` at render time instead, so every field stays live.
  const [orderIds, setOrderIds] = useState<string[]>(() =>
    roomsQuery.data.map((r) => r.id),
  );
  // Resynced during render, not in an effect: the list is never drawn in the
  // stale order first.
  const nextIds = roomsQuery.data.map((r) => r.id);
  if (!sameMembers(orderIds, nextIds)) setOrderIds(nextIds);

  const roomsById = new Map(roomsQuery.data.map((r) => [r.id, r]));
  const order = orderIds
    .map((id) => roomsById.get(id))
    .filter((r): r is Room => r !== undefined);

  const handleCreateRoom = () => {
    setEditingRoom(undefined);
    setEditorOpen(true);
  };

  const handleEditRoom = (room: Room) => {
    setEditingRoom(room);
    setEditorOpen(true);
  };

  const handleSaveRoom = async (data: {
    name: string;
    icon: RoomIcon;
    color?: string;
  }) => {
    try {
      if (editingRoom) {
        await updateRoom.mutateAsync({
          id: editingRoom.id,
          name: data.name,
          icon: data.icon,
          color: data.color ?? null,
        });
      } else {
        await createRoom.mutateAsync({
          name: data.name,
          icon: data.icon,
          color: data.color ?? null,
        });
      }
    } catch (err) {
      if (err instanceof RoomDuplicateError) {
        toast.error(t("duplicateName"));
      } else {
        toast.error(t("toastSaveFailed"));
      }
    }
  };

  const handleDeleteRoom = async (roomId: string) => {
    try {
      await deleteRoom.mutateAsync(roomId);
    } catch {
      toast.error(t("toastDeleteFailed"));
    }
  };

  // Blocks a second drag from starting while a reorder batch is still
  // saving. Chosen over "make the in-flight batch authoritative": two
  // batches racing PATCHes for overlapping rooms has no correct merge
  // (whichever response lands last wins, regardless of which drag the
  // household actually meant last), and a wall panel losing the ability to
  // grab a card for the ~200-500ms a batch takes is a far smaller cost than
  // that. RoomRow's grip, which starts no drag and ignores the arrow keys
  // while `saving`, is what actually enforces it — this flag also gates the revert logic in persistOrder.
  const [isSavingOrder, setIsSavingOrder] = useState(false);

  // Snapshot of orderIds from just before the current drag gesture, so a
  // failed save can restore exactly that — not whatever `roomsQuery.data`
  // happens to contain, which the id-set-only resync effect above won't
  // have refreshed for a pure reorder anyway. Set on every drag start;
  // consumed and cleared in persistOrder.
  const dragStartIdsRef = useRef<string[] | null>(null);
  const handleDragStart = () => {
    dragStartIdsRef.current = orderIds;
  };

  // Persist the final drop order, not every intermediate swap — one PATCH
  // per room whose position actually moved, sent as a batch.
  //
  // What failure looked like before this existed: `updateRoom.mutate(...)`
  // fired per room with only an `onError` toast — nothing reverted
  // `orderIds`, and the id-set-only resync effect above never runs for a
  // pure reorder (the set of ids is unchanged), so a card that failed to
  // save its new position just sat there showing an order the server never
  // agreed to, until some unrelated add or delete happened to resync it.
  // On a wall panel nobody is watching for a toast, that's a silent lie
  // about the plan's real order. So: if any PATCH in the batch fails, the
  // whole local order snaps back to its pre-drag snapshot immediately, and
  // then an explicit refetch pulls in the query's real truth — which may
  // differ from the snapshot if part of the batch actually landed before
  // the failure. Do not "simplify" this back to a bare per-item toast.
  const persistOrder = async (next: Room[]) => {
    const previousIds = dragStartIdsRef.current;
    dragStartIdsRef.current = null;
    if (!previousIds) return;

    const moves = next
      .map((room, index) => ({ id: room.id, position: index, moved: room.position !== index }))
      .filter((m) => m.moved);
    if (moves.length === 0) return;

    setIsSavingOrder(true);
    try {
      await Promise.all(
        moves.map((m) => updateRoom.mutateAsync({ id: m.id, position: m.position })),
      );
    } catch {
      toast.error(t("toastReorderFailed"));
      setOrderIds(previousIds);
      const fresh = await roomsQuery.refetch();
      if (fresh.data) setOrderIds(fresh.data.map((r) => r.id));
    } finally {
      setIsSavingOrder(false);
    }
  };

  const handleReorder = (next: Room[]) => {
    setOrderIds(next.map((r) => r.id));
  };

  // The arrow keys on a grip: one step, saved the way a drop is.
  const moveWithKeys = (room: Room): KeyboardEventHandler<HTMLButtonElement> => (event) =>
    reorderWithKeys(event, order, room, (next) => {
      if (isSavingOrder) return;
      dragStartIdsRef.current = orderIds;
      handleReorder(next);
      void persistOrder(next);
    });

  return (
    <main id="main-content" className="min-h-page p-4 md:p-8 md:pt-20 relative safe-area-inset">
      <div className="relative z-10 mx-auto flex max-w-2xl flex-col gap-6">
        <PageHeader
          icon={Home}
          title={t("headerTitle")}
          subtitle={t("headerSubtitle")}
          backHref="/settings/homeassistant"
          backLabel={t("backAria")}
          actions={
            <Button className="min-h-11" onClick={handleCreateRoom}>
              <Plus className="size-4" />
              {t("addRoomButton")}
            </Button>
          }
        />
        {/* Devices moved to the catalogue — the entire mitigation for a
            household that used to assign devices from this page, so it
            leads the page rather than trailing at the bottom. */}
        <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
              <Boxes className="size-5" />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="font-semibold">{t("devicesMovedTitle")}</h2>
              <p className="text-sm text-muted-foreground">
                {t("devicesMovedBody")}
              </p>
            </div>
          </div>
          <Button asChild variant="default" className="w-full sm:w-auto sm:self-end">
            <Link href="/settings/catalogue">
              {t("devicesMovedLink")}
              <ArrowRight className="size-4" />
            </Link>
          </Button>
        </div>

        {/* Room list */}
        {isUnread(roomsQuery) ? (
          <SettingsLoadGate queries={[roomsQuery]} />
        ) : order.length === 0 ? (
          <div className="text-center py-12">
            <Home className="size-12 mx-auto mb-4 text-muted-foreground/30" />
            <p className="text-muted-foreground mb-4">
              {t("emptyTitle")}
            </p>
            <Button variant="default" onClick={handleCreateRoom}>
              <Plus className="size-4 mr-2" />
              {t("emptyButton")}
            </Button>
          </div>
        ) : (
          <Reorder.Group
            axis="y"
            values={order}
            onReorder={handleReorder}
            className="flex flex-col gap-4"
          >
            <AnimatePresence mode="popLayout">
              {order.map((room) => (
                <RoomRow
                  key={room.id}
                  room={room}
                  saving={isSavingOrder}
                  onDragStart={handleDragStart}
                  onDragEnd={() => void persistOrder(order)}
                  onMove={moveWithKeys(room)}
                  onEdit={() => handleEditRoom(room)}
                  onDelete={() => handleDeleteRoom(room.id)}
                />
              ))}
            </AnimatePresence>
          </Reorder.Group>
        )}
      </div>

      {/* Room editor dialog */}
      <RoomEditorDialog
        room={editingRoom}
        isOpen={editorOpen}
        onClose={() => setEditorOpen(false)}
        onSave={handleSaveRoom}
      />
    </main>
  );
}
