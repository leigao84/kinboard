"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, Boxes, Lightbulb, Loader2, Settings, WifiOff } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { useHaRooms } from "@/hooks/use-ha-rooms";
import { useIntlLocale } from "@/hooks/use-intl-locale";
import { HaLastReachedLater } from "@/components/home-assistant/on-demand";
import { iconFor } from "@/components/home-assistant/room-icon";
import { EntityTile, RunChip } from "@/components/home-assistant/entity-tile";
import { RoomStatus } from "@/components/home-assistant/room-status";
import { FavouritesRow, ScenesRow } from "@/components/home-assistant/room-shortcuts";
import { EntityDetailSheet } from "@/components/on-demand";
import { hasEntity, type CatalogueEntityRow } from "@/lib/ha/room-rows";
import { CarsLine, useConfiguredCars } from "@/plugins/vehicles/components/cars-line";
import { EnergyLine, useEnergyConfigured } from "@/plugins/energy/components/energy-line";
import type { CatalogueItem, Room } from "@/types/database";
import type { HAEntity } from "@/types/home-assistant";

/** The tab that lists every room, and the one for devices without a room. */
const ALL = "all";
const NO_ROOM = "none";

const domainOf = (entityId: string) => entityId.split(".")[0];

/**
 * The menu's tiles: as many across as fit at 11rem each — one on a 390 px
 * phone (where two would squeeze a name beside its switch), five on the
 * 1080 px portrait panel, ten on the 1920 px landscape one — so a wall screen
 * shows a grid, not a column of rows.
 */
const TILE_GRID = "grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] items-start gap-3";

/**
 * The Home screen's device menu: the room screen in miniature.
 *
 * It reads what the room screen reads (`useHaRooms`): the same rooms, the
 * same catalogue rows in the same order, the family's one Home Assistant poll.
 * It draws them with the room screen's own pieces — the tile, the room's
 * "All off", the favourites row, the detail sheet — so a lamp looks and acts
 * the same in both places, and every tap goes through this menu's own
 * `useEntityAction` (the optimism, the one failure toast, the §6 question).
 *
 * Order: the favourites first, then a tab for all rooms, one per room with a
 * device in it, and "No room" for devices filed nowhere — which is where a
 * catalogue carried over from the old dashboard cards keeps all of them, so a
 * family with nothing but those opens there instead of on an empty list.
 *
 * Above the favourites, one line says what the house's energy is doing right
 * now and opens /energy (`EnergyLine`), and under it one says how the cars
 * are doing and opens /vehicles (`CarsLine`).
 *
 * Shown only when Home Assistant is connected and there is something to show:
 * a catalogue row with a device behind it, a car set up with the vehicles
 * plugin on, or energy sensors set up with the energy plugin on. A family
 * with cars or energy and no devices gets the menu with those lines alone —
 * no tabs, no favourites, no badge. There is no fallback to the old
 * dashboard light cards any more.
 */
export function FloatingLightsFab() {
  const t = useTranslations("homeAutomation.fab");
  const tHA = useTranslations("homeAutomation");
  const [isOpen, setIsOpen] = useState(false);
  const ha = useHaRooms();
  const { rooms, byRoom, unroomed, catalogue, favourites, scenes, allOffSwitches, stateByEntity, isConnected, statesError } = ha;
  const { run, runMany, displayState, unconfirmed, dialog: confirmDialog } = ha.action;
  const intlLocale = useIntlLocale();
  const cars = useConfiguredCars();
  const energy = useEnergyConfigured();

  /** Each device once, as the catalogue names it: the badge counts entities, not rows. */
  const entityIds = useMemo(
    () => Array.from(new Set(catalogue.filter(hasEntity).map((item) => item.entity_id))),
    [catalogue],
  );

  /** The rooms with a device in them, in the family's order; an empty room gets no tab. */
  const roomsWithDevices = useMemo(
    () => rooms.filter((room) => (byRoom.get(room.id)?.length ?? 0) > 0),
    [rooms, byRoom],
  );

  /*
    "All" is there when a room has something; "No room" when a device has no
    room. A family with only room-less devices therefore has the one tab, and
    opens on it.
  */
  const tabIds = useMemo(() => {
    const ids: string[] = [];
    if (roomsWithDevices.length > 0) ids.push(ALL, ...roomsWithDevices.map((r) => r.id));
    if (unroomed.length > 0) ids.push(NO_ROOM);
    return ids;
  }, [roomsWithDevices, unroomed]);
  const [pickedTab, setPickedTab] = useState<string | null>(null);
  // A room that has since lost its last device (or been deleted) falls back to the first tab.
  const activeTab = pickedTab && tabIds.includes(pickedTab) ? pickedTab : (tabIds[0] ?? ALL);

  const [detailFor, setDetailFor] = useState<CatalogueEntityRow | null>(null);

  const ready = ha.status === "ready";
  const disabled = !isConnected || statesError;
  const runTapTwice = ha.queries.settings.data?.tile_run_tap_twice !== false;

  /** The entity as the tiles show it: this menu's guess in front of the poll. */
  const shown = (entityId: string): HAEntity | undefined => {
    const polled = stateByEntity.get(entityId);
    if (!polled) return undefined;
    const guess = displayState(entityId);
    return guess === undefined || guess === polled.state ? polled : { ...polled, state: guess };
  };

  // Lights on across the catalogue, guesses included, so the badge follows "All off" at once.
  const lightsOn = entityIds.filter((id) => domainOf(id) === "light" && shown(id)?.state === "on").length;

  const hasDevices = entityIds.length > 0;
  if (!isConnected || (!hasDevices && cars.length === 0 && !energy)) return null;

  /** A room's entities as its tiles show them, each once, for its "All off" and its facts. */
  const shownEntities = (items: readonly CatalogueEntityRow[]): HAEntity[] => {
    const out: HAEntity[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.entity_id)) continue;
      seen.add(item.entity_id);
      const entity = shown(item.entity_id);
      if (entity) out.push(entity);
    }
    return out;
  };

  const renderTile = (item: CatalogueItem) =>
    hasEntity(item) ? (
      <EntityTile
        key={item.id}
        entityId={item.entity_id}
        entity={stateByEntity.get(item.entity_id)}
        displayState={displayState(item.entity_id)}
        unconfirmed={unconfirmed(item.entity_id)}
        name={item.name}
        imageUrl={item.image_url}
        size="compact"
        loading={false}
        disabled={disabled}
        runTapTwice={runTapTwice}
        onOpen={() => setDetailFor(item)}
        run={run}
      />
    ) : null;

  const section = (key: string, room: Room | null, items: readonly CatalogueEntityRow[]) => (
    <MenuRoom
      key={key}
      id={key}
      room={room}
      unroomedLabel={tHA("unroomed")}
      status={
        <RoomStatus
          entities={shownEntities(items)}
          intlLocale={intlLocale}
          roomName={room ? room.name : tHA("unroomed")}
          runMany={runMany}
          allOffSwitches={allOffSwitches}
          disabled={disabled}
        />
      }
    >
      {items.map(renderTile)}
    </MenuRoom>
  );

  const tabLabel = (id: string) =>
    id === ALL ? t("allRoomsTab") : id === NO_ROOM ? tHA("unroomed") : (rooms.find((r) => r.id === id)?.name ?? "");

  const body = (() => {
    if (activeTab === NO_ROOM) return section(NO_ROOM, null, unroomed);
    if (activeTab !== ALL) {
      const room = roomsWithDevices.find((r) => r.id === activeTab);
      return room ? section(room.id, room, byRoom.get(room.id) ?? []) : null;
    }
    return (
      <>
        {roomsWithDevices.map((room) => section(room.id, room, byRoom.get(room.id) ?? []))}
        {unroomed.length > 0 && section(NO_ROOM, null, unroomed)}
      </>
    );
  })();

  const detailEntity: HAEntity | null = detailFor
    ? (shown(detailFor.entity_id) ?? {
        // Never reported: it still opens, as `unavailable`, and offers no controls (as on the room screen).
        entity_id: detailFor.entity_id,
        domain: domainOf(detailFor.entity_id),
        name: detailFor.name,
        state: "unavailable",
        attributes: {},
        last_changed: "",
      })
    : null;

  return (
    <>
      {/* A fixed button floats over whatever happens to be beneath it, and on a
          390px phone that is the weather widget's wind speed and humidity —
          60% and 40% of those readings covered at the top of the dashboard
          (audit KB-72). No layout change can fix that while the button is
          fixed: the content underneath changes as you scroll. So on phones it
          stops floating and takes a tile in the widget grid, where it occupies
          real space and can cover nothing. From `sm` up there is room for it
          to float without landing on anything — the occlusion sweep found no
          overlap at any wall or desktop viewport — so it stays a FAB there.
          One component, two triggers, one sheet. */}
      <button
        onClick={() => setIsOpen(true)}
        className="hidden sm:block fixed right-4 z-50 p-4 rounded-full bg-primary text-primary-foreground elev-md shadow-[0_0_20px_hsl(var(--primary)/0.3)] hover:elev-lg transition-all hover:scale-105 fab-above-nav"
        aria-label={t("fabAria")}
        aria-expanded={isOpen}
        aria-controls="lights-control-panel"
      >
        <div className="relative">
          <Lightbulb className="size-6" />
          {lightsOn > 0 && (
            <span className="absolute -top-1 -right-1 size-3 bg-state-light rounded-full border-2 border-primary" />
          )}
        </div>
      </button>

      <button
        onClick={() => setIsOpen(true)}
        className="sm:hidden flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-border bg-card p-4 text-left elev-sm transition-colors hover:bg-accent"
        aria-label={t("fabAria")}
        aria-expanded={isOpen}
        aria-controls="lights-control-panel"
      >
        <span className="relative flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
          <Lightbulb className="size-5" />
          {lightsOn > 0 && (
            <span className="absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-primary bg-state-light" />
          )}
        </span>
        <span className="min-w-0 font-medium">{t("fabAria")}</span>
      </button>

      <Sheet open={isOpen} onOpenChange={setIsOpen}>
        {/*
          A bottom sheet on a phone, where a thumb is; from `sm` up a centred
          dialog like every other sheet (owner, 2026-12-10), wide enough for
          five tiles across on the 1080×1920 kitchen panel and six on the
          1920×1080 wall.
        */}
        <SheetContent side="center" className="h-[min(80vh,var(--bottom-sheet-ceiling))] overflow-hidden p-0 sm:h-[min(80vh,var(--bottom-sheet-ceiling))] sm:w-[min(76rem,calc(100vw-4rem))] sm:max-w-none" id="lights-control-panel">
          <div className="flex h-full flex-col">
            <SheetHeader className="flex shrink-0 flex-row flex-wrap items-center gap-x-3 gap-y-2 space-y-0 border-b p-4 pr-14">
              <SheetTitle className="flex items-center gap-2">
                <Lightbulb className="size-5" aria-hidden="true" />
                {t("sheetTitle")}
              </SheetTitle>
              {lightsOn > 0 && <Badge variant="outline">{t("lightsOnBadge", { count: lightsOn })}</Badge>}
              <div className="ml-auto flex items-center gap-1">
                {/* With only cars or energy there is no room screen to open; the cog stays, to add devices. */}
                {hasDevices && (
                  <Button variant="ghost" className="min-h-11" asChild>
                    <Link href="/home-automation" onClick={() => setIsOpen(false)}>
                      {t("openRoomScreen")}
                    </Link>
                  </Button>
                )}
                <Button variant="ghost" size="icon" className="size-11" asChild>
                  <Link href="/settings/catalogue" aria-label={t("settingsAria")} onClick={() => setIsOpen(false)}>
                    <Settings className="size-5" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </SheetHeader>

            <div data-menu-scroll className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {ha.status === "error" ? (
                /*
                  Which failure, worded as the room screen words it: a refused
                  token is only fixed by reconnecting in Settings, so it gets
                  the way there and no Retry; rooms that could not be read are
                  not Home Assistant being down.
                */
                <div role="alert" className="m-4 flex flex-wrap items-center gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3">
                  <AlertTriangle className="size-5 shrink-0 text-destructive" strokeWidth={1.75} aria-hidden="true" />
                  {ha.tokenRejected ? (
                    <>
                      <div className="min-w-0 flex-1">
                        <p className="font-display text-base font-semibold">{tHA("tokenRejectedTitle")}</p>
                        <p className="text-sm text-muted-foreground">
                          {tHA("tokenRejectedBody")}
                          <HaLastReachedLater />
                        </p>
                      </div>
                      <Button variant="outline" className="min-h-11" asChild>
                        <Link href="/settings/homeassistant" onClick={() => setIsOpen(false)}>
                          {tHA("tokenRejectedAction")}
                        </Link>
                      </Button>
                    </>
                  ) : (
                    <>
                      <div className="min-w-0 flex-1">
                        <p className="font-display text-base font-semibold">
                          {ha.queries.rooms.isLoadingError ? tHA("roomsUnavailable") : tHA("unreachableTitle")}
                        </p>
                        {!ha.queries.rooms.isLoadingError && (
                          <p className="text-sm text-muted-foreground">
                            <HaLastReachedLater />
                          </p>
                        )}
                      </div>
                      <Button variant="outline" className="min-h-11" onClick={ha.refetch}>
                        {tHA("unreachableRetry")}
                      </Button>
                    </>
                  )}
                </div>
              ) : !ready ? (
                <div className="flex items-center justify-center py-8 text-muted-foreground">
                  <Loader2 className="size-6 animate-spin" aria-hidden="true" />
                  <span className="ml-2">{t("loading")}</span>
                </div>
              ) : (
                <div className="flex flex-col gap-5 p-4">
                  {/* The last reading stays; the tiles go still until the poll answers again. */}
                  {statesError && (
                    <div role="alert" className="flex items-center gap-3 rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3">
                      <WifiOff className="size-5 shrink-0 text-warning" strokeWidth={1.75} aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <p className="font-display text-base font-semibold">
                          {ha.tokenRejected ? tHA("tokenRejectedTitle") : tHA("unreachableTitle")}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {ha.tokenRejected ? tHA("tokenRejectedBody") : tHA("unreachableBody")}
                          <HaLastReachedLater />
                        </p>
                      </div>
                    </div>
                  )}

                  <EnergyLine onNavigate={() => setIsOpen(false)} />
                  <CarsLine onNavigate={() => setIsOpen(false)} />

                  {hasDevices && (
                    <>
                      {/* h3, as the rooms' headings below: the menu's title is the h2. */}
                      <FavouritesRow items={favourites} renderTile={renderTile} gridClassName={TILE_GRID} headingLevel={3} />
                      <ScenesRow
                        headingLevel={3}
                        items={scenes}
                        renderChip={(item) => (
                          <RunChip
                            key={item.id}
                            entityId={item.entity_id}
                            entity={stateByEntity.get(item.entity_id)}
                            displayState={displayState(item.entity_id)}
                            name={item.name}
                            loading={false}
                            disabled={disabled}
                            run={run}
                            runTapTwice={runTapTwice}
                          />
                        )}
                      />

                      {/* Sticky, so the rooms stay a tap away under a long favourites row. */}
                      <div
                        role="tablist"
                        aria-label={t("sheetTitle")}
                        className="sticky -top-4 z-10 -mx-4 flex gap-2 overflow-x-auto bg-background px-4 py-2"
                      >
                        {tabIds.map((id) => {
                          const active = id === activeTab;
                          return (
                            <button
                              key={id}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              onClick={() => setPickedTab(id)}
                              className={`min-h-11 shrink-0 rounded-xl px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                active ? "bg-primary text-primary-foreground" : "bg-muted/60 text-muted-foreground hover:bg-muted"
                              }`}
                            >
                              {tabLabel(id)}
                            </button>
                          );
                        })}
                      </div>

                      <div data-menu-content role="tabpanel" aria-label={tabLabel(activeTab)} className="flex flex-col gap-6">
                        {body}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* The §6 question, for whichever control in this menu raised it. */}
      {confirmDialog}

      {detailFor && detailEntity && (
        <EntityDetailSheet
          open
          onOpenChange={(open) => {
            if (!open) setDetailFor(null);
          }}
          entity={detailEntity}
          displayName={detailFor.name}
          imageUrl={detailFor.image_url ?? undefined}
          roomName={rooms.find((r) => r.id === detailFor.room_id)?.name}
          // This surface's runner: the tile behind the sheet shares its guess, question and toast.
          action={ha.action}
        />
      )}
    </>
  );
}

/** A room's heading (its icon, its name, what is on and "All off") over its tiles. */
function MenuRoom({
  id,
  room,
  unroomedLabel,
  status,
  children,
}: {
  id: string;
  room: Room | null;
  unroomedLabel: string;
  status: ReactNode;
  children: ReactNode;
}) {
  const Icon = room ? iconFor(room.icon) : Boxes;
  return (
    <section data-menu-room={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10"
            style={room?.color ? { backgroundColor: `${room.color}20`, color: room.color } : undefined}
          >
            {/* eslint-disable-next-line react-hooks/static-components -- iconFor() hands back one of a fixed set of module-level icons, never a new component */}
            <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </span>
          <h3 className="font-display text-base font-medium">{room ? room.name : unroomedLabel}</h3>
        </div>
        {status}
      </div>
      <div className={TILE_GRID}>{children}</div>
    </section>
  );
}
