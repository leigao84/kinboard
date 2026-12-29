"use client";

import { useEffect, useCallback, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useFamilyStore } from "@/stores/family-store";
import { useRealtimeStatusStore } from "@/stores/realtime-status-store";
import { queryKeys } from "./use-queries";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { actionChangeMatters } from "@/lib/home/action-prompt";
import { reactToTaskChange } from "@/stores/creature-reactions";
import type { TickRow } from "@/lib/pocket-money/creature-reactions";
import { useHaStream } from "./use-ha-stream";
import { listenToMedia } from "./listen-to-media";
import { invalidatePocketMoney } from "./use-pocket-money-accounts";
import { invalidationBatch } from "@/lib/realtime/invalidation-batch";
import { feedFollows, feedHeard, feedLost } from "@/lib/realtime/feed-state";
import { NAV_SUMMARY_TABLES, navSummaryKey } from "@/lib/nav-summary";
import { RECENT_WAIT_MS, changedWhileReading, readingForMs } from "@/lib/realtime/first-open";

/**
 * Live updates: the family's row changes, from the server's change feed.
 *
 * `GET /api/realtime` is a Server-Sent Events stream (app/api/realtime/route.ts)
 * fed by a Postgres NOTIFY on every change to the tables below
 * (docker/migrations/084_change_feed.sql). It replaced Supabase Realtime's
 * WebSocket. The session cookie authenticates it and decides the family, so
 * there is no token to hand over or refresh here.
 *
 * Each change arrives in the shape the handler always read — `eventType`,
 * `new`, `old` — with `new`/`old` cut down to `id` and the fields a handler
 * reads (TickRow for todos, `key` for settings, `birthday_id` for gift ideas,
 * `status` for assistant requests). Anything else a screen needs it refetches.
 */

/** A change as the stream sends it; `new`/`old` are `{}` where there is no row. */
export interface ChangePayload {
  table?: string;
  eventType: "INSERT" | "UPDATE" | "DELETE";
  new: Record<string, unknown>;
  old: Record<string, unknown>;
}

/** Reconnect delays after the stream is refused (a 401, a 502 while the server restarts). */
const RECONNECT_MIN_MS = 2_000;
const RECONNECT_MAX_MS = 60_000;
/**
 * How long a stream may stay silent before it counts as dead. The server
 * pings every 25 s (api/realtime/route.ts); three missed pings is a stream
 * whose server went away while a proxy kept this side open — it never
 * errors, so without this the page waits on it forever and stops updating.
 */
export const STREAM_SILENT_MS = 75_000;
const STREAM_CHECK_MS = 10_000;

type TableName =
  | "people"
  | "events"
  | "calendars"
  | "todos"
  | "shopping_items"
  | "subjects"
  | "schedules"
  | "schedule_changes"
  | "birthdays"
  | "notes"
  | "settings"
  | "recipes"
  | "recipe_ingredients"
  | "recipe_tags"
  | "meal_plans"
  | "meal_plan_entries"
  | "item_catalog"
  | "push_subscriptions"
  | "notification_preferences"
  | "birthday_gift_ideas"
  | "timers"
  | "camera_takeovers"
  | "messages"
  | "catalogue_items"
  | "rooms"
  | "assistant_action_requests"
  | "todo_occurrences"
  | "point_rewards"
  | "point_redemptions"
  | "point_purchases"
  | "todo_point_awards"
  | "creatures"
  | "pocket_money_accounts"
  | "pocket_money_transactions"
  | "pocket_money_goals"
  | "pocket_money_withdrawal_requests"
  | "layouts"
  | "devices"
  | "device_notifications"
  | "tickers"
  | "vehicles"
  | "media_players";

const ALL_TABLES: TableName[] = [
  "people",
  "events",
  "calendars",
  "todos",
  "shopping_items",
  "subjects",
  "schedules",
  "schedule_changes",
  "birthdays",
  "notes",
  "settings",
  "recipes",
  "recipe_ingredients",
  "recipe_tags",
  "meal_plans",
  "meal_plan_entries",
  "item_catalog",
  "push_subscriptions",
  "notification_preferences",
  "birthday_gift_ideas",
  "timers",
  "camera_takeovers",
  "messages",
  "catalogue_items",
  "rooms",
  "assistant_action_requests",
  "todo_occurrences",
  "point_rewards",
  "point_redemptions",
  "point_purchases",
  "todo_point_awards",
  "creatures",
  "pocket_money_accounts",
  "pocket_money_transactions",
  "pocket_money_goals",
  "pocket_money_withdrawal_requests",
  "layouts",
  "devices",
  "device_notifications",
  "tickers",
  "vehicles",
  "media_players",
];

/** Lists that leave out what belongs to a person in the recycle bin. */
const OF_A_PERSON = [
  "schedules",
  "schedule-changes",
  "creatures",
  "pocket-money-accounts",
  "point-redemptions",
  "point-purchases",
  "todo-point-awards",
] as const;

interface UseRealtimeOptions {
  tables?: TableName[];
  enabled?: boolean;
}

/**
 * Hook to follow the family's row changes and invalidate the affected queries
 *
 * @param options - Configuration options
 * @param options.tables - Specific tables to subscribe to (defaults to all)
 * @param options.enabled - Whether to enable subscriptions (defaults to true)
 */
export function useRealtime(options: UseRealtimeOptions = {}) {
  const { tables = ALL_TABLES, enabled = true } = options;

  const queryClient = useQueryClient();
  const { family } = useFamilyStore();
  const setStatus = useRealtimeStatusStore((s) => s.setStatus);

  // One refetch per list per burst, not one per changed row (see
  // lib/realtime/invalidation-batch.ts: a 362-row sync used to fire 1,494).
  const batch = useMemo(() => invalidationBatch(queryClient), [queryClient]);
  useEffect(() => () => batch.dispose(), [batch]);

  const handleChange = useCallback(
    (
      table: TableName,
      payload: ChangePayload
    ) => {
      // Realtime change received - invalidate query
      if (!family?.id) return;

      // Which entries the navigation shows, and the numbers on them.
      if (NAV_SUMMARY_TABLES.has(table)) batch.invalidateQueries({ queryKey: navSummaryKey(family.id) });

      // Invalidate the appropriate query based on the table
      switch (table) {
        case "devices":
          batch.invalidateQueries({ queryKey: queryKeys.devices(family.id) });
          batch.invalidateQueries({ queryKey: ["layouts", family.id, "device"] });
          break;
        case "layouts":
          // By prefix: covers the layout list and each device's assignment.
          batch.invalidateQueries({ queryKey: ["layouts", family.id] });
          break;
        case "people":
          batch.invalidateQueries({
            queryKey: queryKeys.people(family.id),
          });
          // Into the recycle bin or out of it, a person takes their rows along.
          for (const list of OF_A_PERSON) batch.invalidateQueries({ queryKey: [list, family.id] });
          break;
        case "events":
          batch.invalidateQueries({
            queryKey: ["events", family.id],
          });
          break;
        case "calendars":
          // A calendar switched off (an unticked Google calendar) leaves the
          // calendar list, and the events query embeds each calendar's
          // colour and holiday/waste flags, so both are refetched.
          batch.invalidateQueries({
            queryKey: ["calendars", family.id],
          });
          batch.invalidateQueries({
            queryKey: ["events", family.id],
          });
          break;
        case "todos": {
          // A child's task ticked off on another screen: their creature
          // cheers here. Compared with the row as this screen's cache had it,
          // so this must run before the invalidation below refetches it.
          if (payload.eventType === "UPDATE") {
            const next = payload.new as unknown as TickRow;
            const prev = queryClient
              .getQueryData<TickRow[]>(queryKeys.todos(family.id))
              ?.find((todo) => todo.id === next.id);
            reactToTaskChange(queryClient, family.id, prev, next);
          }
          batch.invalidateQueries({
            queryKey: queryKeys.todos(family.id),
          });
          // Its points are rows of their own, and announced as those.
          batch.invalidateQueries({ queryKey: ["todo-history", family.id] });
          batch.invalidateQueries({ queryKey: ["todo-events", family.id] });
          break;
        }
        case "todo_occurrences":
          // Days written down by the quarter-hourly pass, which touches no
          // task row when it only marks a day missed.
          batch.invalidateQueries({ queryKey: ["todo-history", family.id] });
          break;
        case "point_rewards":
          batch.invalidateQueries({ queryKey: ["point-rewards", family.id] });
          break;
        case "point_redemptions":
          // A child's request, or a parent's decision on another screen.
          batch.invalidateQueries({ queryKey: ["point-redemptions", family.id] });
          break;
        case "point_purchases":
          // Something bought in the shop on another screen (RFC-017 §5): the
          // balance and what the creature may wear both change.
          batch.invalidateQueries({ queryKey: ["point-purchases", family.id] });
          break;
        case "todo_point_awards":
          // A task's points, or a parent's adjustment by hand (#349), which
          // touches no task row: every total and the adjustments list move.
          batch.invalidateQueries({ queryKey: ["todo-point-awards", family.id] });
          batch.invalidateQueries({ queryKey: ["point-adjustments", family.id] });
          break;
        case "creatures":
          // A creature switched on or off, re-dressed, or its stage recorded
          // on another screen (RFC-017).
          batch.invalidateQueries({ queryKey: ["creatures", family.id] });
          break;
        case "pocket_money_accounts":
        case "pocket_money_transactions":
        case "pocket_money_goals":
        case "pocket_money_withdrawal_requests":
          // Every pocket-money write is the server's (#361), so the screen
          // that asked is often not the one that wrote: an assistant's
          // booking a parent allowed on the wall, the allowance run, a spend
          // request decided elsewhere. A booking moves the balance, the
          // ledger and a goal's progress at once, so all four are refetched.
          invalidatePocketMoney(batch);
          break;
        case "shopping_items":
          batch.invalidateQueries({
            queryKey: queryKeys.shoppingItems(family.id),
          });
          break;
        case "subjects":
          batch.invalidateQueries({
            queryKey: queryKeys.subjects(family.id),
          });
          break;
        case "schedules":
          batch.invalidateQueries({
            queryKey: queryKeys.schedules(family.id),
          });
          break;
        case "schedule_changes":
          batch.invalidateQueries({
            queryKey: queryKeys.scheduleChanges(family.id),
          });
          break;
        case "birthdays":
          batch.invalidateQueries({
            queryKey: queryKeys.birthdays(family.id),
          });
          break;
        case "notes":
          batch.invalidateQueries({
            queryKey: queryKeys.notes(family.id),
          });
          break;
        case "settings": {
          const key = ((payload.new as Record<string, unknown>)?.key ?? null) as string | null;
          // The one setting that changed; all of them when the change does not say which.
          batch.invalidateQueries({
            queryKey: key === null ? ["settings", family.id] : queryKeys.settings(family.id, key),
          });
          // school_holidays has no change feed. The rows a sync writes
          // come with an update to the school_holiday_sync setting in the same
          // transaction, and a new region with its holiday_region row: either
          // one refetches the rows, so open screens follow a sync or a region
          // change. A delete carries no key, so it refetches too.
          if (key === null || key === SETTINGS_KEYS.homeAssistant) {
            // Read under a key of its own (useHomeAssistantStatus), which the
            // states poll and the safety alerts wait for.
            batch.invalidateQueries({ queryKey: ["home-assistant-status", family.id] });
            batch.invalidateQueries({ queryKey: ["ha-states", family.id] });
          }
          // Likewise the camera list (useCameraSettings).
          if (key === null || key === SETTINGS_KEYS.cameras) {
            batch.invalidateQueries({ queryKey: ["camera-settings", family.id] });
          }
          // And the Google connection (useGoogleCalendarStatus): a sync or a
          // saved event can find that Google wants a reconnect.
          if (key === null || key === SETTINGS_KEYS.googleCalendar) {
            batch.invalidateQueries({ queryKey: ["google-calendar-status", family.id] });
          }
          if (key === null || key === SETTINGS_KEYS.schoolHolidaySync || key === SETTINGS_KEYS.holidayRegion) {
            batch.invalidateQueries({
              queryKey: queryKeys.schoolHolidays(family.id),
            });
          }
          break;
        }
        case "recipes":
          batch.invalidateQueries({
            queryKey: ["recipes", family.id],
          });
          break;
        case "recipe_ingredients":
          // Invalidate all recipes as ingredients changed
          batch.invalidateQueries({
            queryKey: ["recipes", family.id],
          });
          break;
        case "recipe_tags":
          batch.invalidateQueries({
            queryKey: ["recipe-tags", family.id],
          });
          batch.invalidateQueries({
            queryKey: ["recipes", family.id],
          });
          break;
        case "meal_plans":
        case "meal_plan_entries":
          batch.invalidateQueries({
            queryKey: ["meal-plans", family.id],
          });
          break;
        case "item_catalog":
          batch.invalidateQueries({
            queryKey: ["item-catalog", family.id],
          });
          break;
        case "device_notifications":
          // A notification sent to some device of the family (RFC-026). The
          // feed says only that a row changed; each screen refetches its own
          // rows through its own token, which reads no other device's.
          batch.invalidateQueries({ queryKey: ["device-notifications", family.id] });
          break;
        // Configured in Settings, shown by their widgets (migration 115).
        // By the bare prefix: each also has a one-row query keyed
        // [name, "one", id, familyId], and a screen holds one family.
        case "tickers":
          batch.invalidateQueries({ queryKey: ["tickers"] });
          break;
        case "vehicles":
          batch.invalidateQueries({ queryKey: ["vehicles"] });
          // Which entities the family's poll answers follows these rows (and
          // the catalogue's, and the Home Assistant setting's): a car, a
          // player or a device added on another screen is asked for now.
          batch.invalidateQueries({ queryKey: ["ha-states", family.id] });
          break;
        case "media_players":
          batch.invalidateQueries({ queryKey: ["media-players", family.id] });
          batch.invalidateQueries({ queryKey: ["ha-states", family.id] });
          break;
        case "push_subscriptions":
          batch.invalidateQueries({
            queryKey: ["push-subscriptions", family.id],
          });
          break;
        case "notification_preferences":
          batch.invalidateQueries({
            queryKey: ["notification-preferences", family.id],
          });
          break;
        case "timers":
          batch.invalidateQueries({
            queryKey: ["timers", family.id],
          });
          break;
        case "camera_takeovers":
          batch.invalidateQueries({
            queryKey: ["camera-takeover", family.id],
          });
          break;
        case "messages":
          batch.invalidateQueries({
            queryKey: ["messages", family.id],
          });
          break;
        case "catalogue_items":
          batch.invalidateQueries({
            queryKey: ["catalogue", family.id],
          });
          batch.invalidateQueries({ queryKey: ["ha-states", family.id] });
          break;
        case "rooms":
          batch.invalidateQueries({
            queryKey: ["rooms", family.id],
          });
          break;
        case "assistant_action_requests":
          // Pending requests and any one a deep link is showing — but not
          // for the audit row every non-sensitive assistant action inserts.
          if (!actionChangeMatters(payload)) break;
          batch.invalidateQueries({
            queryKey: ["assistant-actions", family.id],
          });
          break;
        case "birthday_gift_ideas": {
          const birthdayId = (payload.new as Record<string, unknown>)?.birthday_id as string | undefined
            ?? (payload.old as Record<string, unknown>)?.birthday_id as string | undefined;
          if (birthdayId) {
            batch.invalidateQueries({
              queryKey: queryKeys.giftIdeas(birthdayId),
            });
          }
          // The rows' "3 Ideen".
          batch.invalidateQueries({ queryKey: queryKeys.giftIdeaCounts(family.id) });
          break;
        }
      }
    },
    [queryClient, batch, family]
  );

  /**
   * Refetch everything this family's screens show. After a gap — the stream
   * reconnected, or the server's database connection came back — changes may
   * have been missed, and there is no replay.
   */
  const familyId = family?.id;
  const resync = useCallback(() => {
    if (!familyId) return;
    batch.invalidateQueries({
      predicate: (query) => query.queryKey.includes(familyId),
    });
    // Keyed without the family id.
    batch.invalidateQueries({ queryKey: ["giftIdeas"] });
    invalidatePocketMoney(batch);
  }, [batch, familyId]);

  /** The first open: only what changed while the page was loading (lib/realtime/first-open.ts). */
  const catchUp = useCallback((recent: unknown) => {
    if (!familyId) return;
    const tables = changedWhileReading(recent, readingForMs(queryClient, familyId));
    if (!tables) return resync();
    for (const table of tables) {
      // Not said which row, so nothing here may depend on one: an UPDATE
      // without a status counts for every table that looks.
      handleChange(table as TableName, { eventType: "UPDATE", new: {}, old: {} });
      if (table === "birthday_gift_ideas") batch.invalidateQueries({ queryKey: ["giftIdeas"] });
    }
    // A read that failed while the server was starting gets its second chance here.
    batch.invalidateQueries({
      predicate: (query) => query.state.status === "error" && query.queryKey.includes(familyId),
    });
  }, [batch, familyId, handleChange, queryClient, resync]);

  // The stream is opened once per family, not again whenever the family
  // object or a callback changes identity: the handlers are read through refs.
  const handleChangeRef = useRef(handleChange);
  const resyncRef = useRef(resync);
  const catchUpRef = useRef(catchUp);
  const listenToHa = useHaStream(familyId, batch);
  useEffect(() => {
    handleChangeRef.current = handleChange;
    resyncRef.current = resync;
    catchUpRef.current = catchUp;
  }, [handleChange, resync, catchUp]);

  const tablesKey = tables.join(",");

  useEffect(() => {
    if (!enabled || !family?.id || typeof EventSource === "undefined") return;

    const wanted = new Set(tablesKey.split(","));
    let disposed = false;
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    let watchdog: ReturnType<typeof setInterval> | null = null;
    let openedBefore = false;
    let waitingForRecent: ReturnType<typeof setTimeout> | null = null;
    const stopWaiting = () => {
      if (waitingForRecent) clearTimeout(waitingForRecent);
      waitingForRecent = null;
    };

    const retryLater = () => {
      const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** failures);
      failures++;
      retryTimer = setTimeout(connect, delay);
    };

    const connect = () => {
      if (disposed) return;
      const es = new EventSource("/api/realtime");
      source = es;
      // Armed by the first ping, so a server that does not ping yet (an
      // older build) is never taken for a silent one.
      let lastHeard = 0;
      const heard = () => {
        lastHeard = Date.now();
        feedHeard();
      };
      if (watchdog) clearInterval(watchdog);
      watchdog = setInterval(() => {
        if (disposed || source !== es || !lastHeard) return;
        if (Date.now() - lastHeard < STREAM_SILENT_MS) return;
        if (watchdog) clearInterval(watchdog);
        watchdog = null;
        es.close();
        feedLost();
        setStatus("disconnected");
        retryLater();
      }, STREAM_CHECK_MS);
      es.addEventListener("ping", heard);

      // Sent first on every stream, so again after each deploy.
      es.addEventListener("build", (event) => {
        if (disposed) return;
        try {
          const { id } = JSON.parse((event as MessageEvent<string>).data) as { id?: unknown };
          if (typeof id === "string") useRealtimeStatusStore.getState().setServerBuild(id);
        } catch {
          // Not a build id: nothing to compare.
        }
      });

      es.onopen = () => {
        if (disposed) return;
        failures = 0;
        // Until this stream says otherwise.
        useRealtimeStatusStore.setState({ haLive: false, mediaLive: false });
        setStatus("connected");
        // Every open follows a gap, the first one too: whatever changed
        // between the page's first reads and the stream being there was
        // announced to nobody. After the first one the server says what that
        // was (`recent`); without that answer, and after any later gap,
        // everything is read once more. The batch never cancels a read still
        // under way, so a query whose first fetch has not come back is not
        // asked twice.
        // An open stream is not yet a feed to rely on (feedFollows): the
        // server may not be hearing the database, or not yet. `recent` or
        // `resync` says that it does.
        stopWaiting();
        if (openedBefore) {
          resyncRef.current();
          return;
        }
        openedBefore = true;
        waitingForRecent = setTimeout(() => {
          waitingForRecent = null;
          resyncRef.current();
        }, RECENT_WAIT_MS);
      };

      es.addEventListener("recent", (event) => {
        if (disposed) return;
        feedFollows();
        // A later stream, or an answer after the wait: everything is being read again already.
        if (!waitingForRecent) return;
        stopWaiting();
        let recent: unknown = null;
        try {
          recent = JSON.parse((event as MessageEvent<string>).data);
        } catch {
          // Unreadable: read everything.
        }
        catchUpRef.current(recent);
      });

      // This device's own sensor saw somebody come or go (hooks/use-presence.ts).
      es.addEventListener("presence", () => {
        if (!disposed) useRealtimeStatusStore.getState().presenceChanged();
      });

      listenToHa.current(es, heard, () => disposed);
      listenToMedia(es, queryClient, family.id, heard, () => disposed);

      es.addEventListener("change", (event) => {
        if (disposed) return;
        let payload: ChangePayload;
        try {
          payload = JSON.parse((event as MessageEvent<string>).data) as ChangePayload;
        } catch {
          return;
        }
        heard();
        if (!payload.table || !wanted.has(payload.table)) return;
        handleChangeRef.current(payload.table as TableName, payload);
      });

      // The server's database connection is back after a loss.
      es.addEventListener("resync", () => {
        if (disposed) return;
        heard();
        setStatus("connected");
        stopWaiting();
        resyncRef.current();
        feedFollows();
      });

      // The server has lost its database connection: the stream is open, but
      // nothing will arrive until the next resync.
      es.addEventListener("down", () => {
        heard();
        feedLost();
        if (!disposed) setStatus("disconnected");
      });

      es.onerror = () => {
        if (disposed) return;
        feedLost();
        setStatus("disconnected");
        // A dropped connection is retried by the browser itself (readyState
        // CONNECTING). A refused one — not a 200 event stream, such as a 401
        // or a proxy's 502 while the server restarts — is not: that
        // EventSource is CLOSED for good, so open a new one after a wait.
        if (es.readyState === EventSource.CLOSED) {
          es.close();
          if (watchdog) clearInterval(watchdog);
          watchdog = null;
          retryLater();
        }
      };
    };

    connect();

    // `disposed` first, so an event already queued cannot touch the store.
    return () => {
      disposed = true;
      feedLost();
      if (retryTimer) clearTimeout(retryTimer);
      if (watchdog) clearInterval(watchdog);
      stopWaiting();
      source?.close();
    };
  }, [family?.id, enabled, tablesKey, setStatus, listenToHa, queryClient]);
}

/**
 * Hook to subscribe to a specific table's changes
 *
 * @param table - The table to subscribe to
 * @param enabled - Whether to enable the subscription
 */
export function useRealtimeTable(table: TableName, enabled = true) {
  return useRealtime({ tables: [table], enabled });
}

/**
 * Provider component to enable realtime subscriptions at the app level
 */
export function useRealtimeSync() {
  const { family } = useFamilyStore();
  useRealtime({ enabled: !!family?.id });
}
