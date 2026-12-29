import { NextRequest, NextResponse } from "next/server";
import { apiError, logApiError } from "@/lib/api-error";
import { createAdminClient } from "@/lib/db/server";
import {
  SECRET_FIELDS,
  SECRET_SENTINEL,
  applySentinels,
  getMergedSettingOrThrow,
  getStoredSecrets,
  resolveSentinels,
  splitSecrets,
  upsertSecrets,
  deleteSecrets,
  KEYED_SECRET_LISTS,
} from "@/lib/integration-secrets";
import { familyMatchesSession, requireSession } from "@/lib/require-session";
import { familyHasPin, requireSettingsUnlock } from "@/lib/settings-pin";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { isHiddenGamesValue } from "@/plugins/games/visibility";
import { API_KEY_NAMES } from "@/lib/api-key-status";
import { embedUrlAcceptable, embeddedDashboards } from "@/lib/ha-embed";
import { isFamilyTimeZone } from "@/lib/integration-event-input";
import { newAddressProblem, passwordNeededAgain, type AddressProblem } from "@/lib/camera-login";
import { newSmallStreamProblem } from "@/lib/camera-small-stream";
import { checkCameraDoorbells } from "@/lib/camera-takeover";
import { withSettingLock } from "@/lib/setting-lock";
import { withStoredSyncStatus } from "@/lib/google-sync-status";
import { invalidateSnapshot } from "@/lib/ha/snapshot";
import { forgetHaContact } from "@/lib/ha/contact";
import { invalidateUsedEntities } from "@/lib/ha/used-entities";
import { isCalendarSyncRangeDays, CALENDAR_SYNC_RANGE_DAYS } from "@/lib/calendar-sync-range";
import { isTaskPointsLimit, MAX_TASK_POINTS_LIMIT } from "@/lib/task-points-limit";
import { isWasteWords, MAX_WASTE_WORD, MAX_WASTE_WORDS, MIN_WASTE_WORD, WASTE_TYPE_IDS } from "@/lib/waste-words";
import { MAX_TIMER_PRESETS, MAX_TIMER_PRESET_MINUTES, isTimerWidgetSettings } from "@/lib/timer-presets";

// Every verb here reads or writes one family's settings row, and the family
// was picked entirely by the caller. That covered integration config — Home
// Assistant base URLs, Immich and Unsplash endpoints, camera lists, the lot —
// and on the write side let anyone repoint another household's integrations.
// The session decides which family this route may touch; family_id is now only
// allowed to agree with it.

// The settings the screens' used set (lib/ha/used-entities.ts) reads: the Home
// Assistant setting (energy_config, tesla_config) and the safety banner's
// switch, which adds or drops every smoke, leak, gas and CO detector.
const USED_ENTITY_KEYS: ReadonlySet<string> = new Set<string>([SETTINGS_KEYS.homeAssistant, SETTINGS_KEYS.haSafetyAlerts, SETTINGS_KEYS.haBurglarAlerts]);
const usesEntities = (key: unknown): boolean => typeof key === "string" && USED_ENTITY_KEYS.has(key);

// Keys this generic route must not write, because a dedicated route guards
// them with more than a session (RFC-010 §3.5). settings_pin is in
// SECRET_FIELDS, so a PUT here would upsert the PIN and a DELETE would
// remove it — straight past the server-side settings unlock /api/pin checks.
const DEDICATED_ROUTE_KEYS: Record<string, string> = {
  [SETTINGS_KEYS.musicAssistant]: "/api/media-players/music-assistant",
  [SETTINGS_KEYS.settingsPin]: "/api/pin",
  // Needs the settings unlock too, and turning it off revokes assistants.
  [SETTINGS_KEYS.assistantsEnabled]: "/api/assistants",
  // RFC-014: picking a region is also what turns the school-holiday sync on,
  // so it is written in one server-side step (plan ruling 20).
  [SETTINGS_KEYS.holidayRegion]: "/api/holidays/region",
  // RFC-014 §5: the switch and the school region empty or refill synced rows.
  [SETTINGS_KEYS.schoolHolidaySync]: "/api/school-holidays/sync",
  // Which layout every wall screen without its own shows: behind the settings
  // PIN, and each id checked to be one of the family's layouts of that shape.
  [SETTINGS_KEYS.layoutDefaults]: "/api/layouts/defaults",
  // What the creature shop charges: behind the settings PIN, each price checked,
  // or a child's own screen could make everything cost a point.
  [SETTINGS_KEYS.shopPrices]: "/api/creatures/shop-prices",
  // How many points each stage needs: behind the PIN, and saving it keeps every
  // creature at the stage it has (lib/creatures/growth.ts).
  [SETTINGS_KEYS.growthPoints]: "/api/creatures/growth",
  // #625: the label is checked there, and the sync's own state is the sync's.
  [SETTINGS_KEYS.googleContacts]: "/api/google/contacts",
  [SETTINGS_KEYS.googleContactsState]: "/api/google/contacts",
  // The install keys a family sets in Settings (RFC-023 §4.4): stored only in
  // integration_secrets, never as a settings row, and changed behind the PIN.
  ...Object.fromEntries(API_KEY_NAMES.map((name) => [name, "/api/settings/keys"])),
};

// A settings key is a non-empty string, checked before anything else reads
// it. An array slipped past every key check here (`typeof key !== "string"`
// let the PIN guard and dedicatedRoute wave it through) while postgrest-js
// turned ["home_assistant"] into key=eq.home_assistant and SECRET_FIELDS
// matched it as "home_assistant": a session without the PIN could delete
// the Home Assistant, Immich or camera settings.
function badKey(key: unknown): NextResponse | null {
  if (typeof key === "string" && key.length > 0) return null;
  return NextResponse.json({ error: "key must be a non-empty string" }, { status: 400 });
}

function dedicatedRoute(key: unknown): NextResponse | null {
  if (typeof key !== "string" || !(key in DEDICATED_ROUTE_KEYS)) return null;
  return NextResponse.json(
    { error: `${key} is changed through ${DEDICATED_ROUTE_KEYS[key]}` },
    { status: 403 }
  );
}

// A setting that holds a secret also says where that secret is sent: change
// Home Assistant's address, keep the token (resolveSentinels keeps it), and
// the server hands the token to the new address on its next call. The same
// goes for Immich's address and a camera's. So writing or deleting one of
// these needs the settings PIN, like every other parent's setting; with no
// PIN set it is unlocked, so the setup wizard still works.
//
// The safety banner's switches need the PIN too, though they hold no secret:
// they decide whether a smoke, leak, gas or CO detector or the burglar alarm
// going off reaches any screen, and a child's tablet must not be able to
// turn that off.
//
// "Opening needs the PIN" likewise: whoever may not open the door must not be
// able to switch the question off.
//
// Which games are on the shelf is a parent's choice too (#282): a child who
// may not change Settings must not be able to put the games back. And so is
// how many points a task may get without the PIN.
const PIN_GUARDED_KEYS: ReadonlySet<string> = new Set<string>([SETTINGS_KEYS.haSafetyAlerts, SETTINGS_KEYS.haBurglarAlerts, SETTINGS_KEYS.haPinToOpen, SETTINGS_KEYS.hiddenGames, SETTINGS_KEYS.taskPointsLimit]);

async function requireUnlockForSecrets(
  session: Parameters<typeof requireSettingsUnlock>[0],
  key: unknown,
): Promise<NextResponse | null> {
  if (typeof key !== "string" || !(SECRET_FIELDS[key] || PIN_GUARDED_KEYS.has(key))) return null;
  return requireSettingsUnlock(session);
}

// GET: Fetch a setting by family_id and key
export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const searchParams = request.nextUrl.searchParams;
  const familyId = searchParams.get("family_id");
  const key = searchParams.get("key");

  if (!familyId || !key) {
    return NextResponse.json(
      { error: "family_id and key are required" },
      { status: 400 }
    );
  }

  if (!familyMatchesSession(auth.session, familyId)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const db = createAdminClient();

   
  const { data, error } = await db
    .from("settings")
    .select("*")
    .eq("family_id", familyId)
    .eq("key", key)
    .single();

  if (error) {
    if (error.code === "PGRST116") {
      // No row exists — return 200 with null value so callers don't
      // surface browser-level "Failed to load resource: 404" console
      // errors on every dashboard load while integrations are
      // unconfigured. The hooks (use-google-calendar, use-cameras,
      // use-home-assistant, etc.) already converted 404 → null
      // internally; reading data.value === null in this branch is
      // semantically identical for them. Caught by the E2E smoke
      // suite on /calendar where google_calendar isn't seeded on
      // the demo overlay.
      return NextResponse.json({ value: null }, { status: 200 });
    }
    await logApiError("settings GET", error);
    return apiError("could not load the setting", "internal_error");
  }

  if (SECRET_FIELDS[key]) {
    // Without the stored secrets the value would look as if none were set, and
    // a page saving it back would remove them: an error instead.
    let secrets: Awaited<ReturnType<typeof getStoredSecrets>>;
    try {
      secrets = await getStoredSecrets(familyId, key);
    } catch (err) {
      await logApiError("settings GET secrets", err);
      return apiError("could not load the setting", "unavailable");
    }
    return NextResponse.json({
      ...data,
      value: applySentinels(key, data.value, secrets),
    });
  }
  return NextResponse.json(data);
}

// PUT: Update or create a setting
export async function PUT(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const body = await request.json();
  const { family_id, key } = body;
  let { value } = body;

  const malformed = badKey(key);
  if (malformed) return malformed;

  const dedicated = dedicatedRoute(key);
  if (dedicated) return dedicated;

  if (!family_id || !key || value === undefined) {
    return NextResponse.json(
      { error: "family_id, key, and value are required" },
      { status: 400 }
    );
  }

  if (!familyMatchesSession(auth.session, family_id)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const locked = await requireUnlockForSecrets(auth.session, key);
  if (locked) return locked;

  // A camera's doorbell is read by the Home Assistant integration, which calls
  // show_camera when it rings: a malformed id, or one bell on two cameras,
  // would be stored here and acted on there. Refused before anything is written.
  if (key === SETTINGS_KEYS.cameras) {
    const doorbells = checkCameraDoorbells(value?.cameras);
    if (!doorbells.ok) {
      return NextResponse.json({ error: doorbells.error }, { status: 400 });
    }
  }

  // Home Assistant's dashboard tabs (lib/ha-embed.ts): the address a browser
  // opens them at must be http(s) with no username or password in it, and the
  // tab list is stored the way the page reads it.
  if (key === SETTINGS_KEYS.homeAssistant && value && typeof value === "object") {
    if (!embedUrlAcceptable(value.embed_url)) {
      return NextResponse.json(
        { error: "embed_url must be an http(s) address without a username or password" },
        { status: 400 }
      );
    }
    if ("embedded_dashboards" in value) {
      value = { ...value, embedded_dashboards: embeddedDashboards(value) };
    }
  }

  // The family's time zone decides when its day starts and ends, in the
  // database as on the server. A name nothing knows would be passed over
  // there — silently, as if it were unset — so it is refused here instead,
  // and so is a bare offset such as "+05:00", which the database reads with
  // the opposite sign (isFamilyTimeZone).
  // Automatic, the server's own zone, is no value: delete the setting.
  if (key === SETTINGS_KEYS.timezone && !isFamilyTimeZone(value)) {
    return NextResponse.json(
      { error: "timezone must be an IANA zone name such as Europe/Berlin; delete the setting for the server's own" },
      { status: 400 }
    );
  }

  // Exactly three choices (see lib/calendar-sync-range.ts) — a stray value
  // here would otherwise be stored, read back by every sync path through
  // normalizeCalendarSyncRangeDays, and silently treated as 60 anyway. Refuse
  // it instead of storing a number nothing honours.
  if (key === SETTINGS_KEYS.calendarSyncRange && !isCalendarSyncRangeDays(value)) {
    return NextResponse.json(
      { error: `calendar_sync_range must be one of: ${CALENDAR_SYNC_RANGE_DAYS.join(", ")}` },
      { status: 400 }
    );
  }

  // On or off, nothing else: a stray value would be read as "on"
  // (safetyAlertsOn), so the family would never know its switch did nothing.
  if ((key === SETTINGS_KEYS.haSafetyAlerts || key === SETTINGS_KEYS.haBurglarAlerts || key === SETTINGS_KEYS.haPinToOpen) && typeof value !== "boolean") {
    return NextResponse.json(
      { error: `${key} must be true or false` },
      { status: 400 }
    );
  }

  // Without a PIN there is nothing to ask for, and a switch that is on but does
  // nothing would be taken for protection.
  if (key === SETTINGS_KEYS.haPinToOpen && value === true && !(await familyHasPin(family_id))) {
    return NextResponse.json({ error: "set a settings PIN first" }, { status: 400 });
  }

  // The hidden games are known game ids, each once: anything else would be
  // read as "nothing hidden" (parseHiddenGames) and the switch would not stick.
  if (key === SETTINGS_KEYS.hiddenGames && !isHiddenGamesValue(value)) {
    return NextResponse.json(
      { error: "hidden_games must be a list of distinct game ids" },
      { status: 400 }
    );
  }

  // Each preset is a button on every screen that starts a timer of that
  // length. The widget skips what it can't start, so a bad list would lose
  // the family's buttons without a word: it is refused here instead.
  if (key === SETTINGS_KEYS.timerWidget && !isTimerWidgetSettings(value)) {
    return NextResponse.json(
      { error: `timer_widget must be { presets: [...] }: 1 to ${MAX_TIMER_PRESETS} different whole minutes, each from 1 to ${MAX_TIMER_PRESET_MINUTES}` },
      { status: 400 }
    );
  }

  if (key === SETTINGS_KEYS.taskPointsLimit && !isTaskPointsLimit(value)) {
    return NextResponse.json(
      { error: `task_points_limit must be a whole number from 0 to ${MAX_TASK_POINTS_LIMIT}` },
      { status: 400 }
    );
  }

  // A word that would be passed over when read is refused, so that the family
  // is not left with one that finds nothing.
  if (key === SETTINGS_KEYS.wasteWords && !isWasteWords(value)) {
    return NextResponse.json(
      { error: `waste_words must be lists of words by bin (${WASTE_TYPE_IDS.join(", ")}): up to ${MAX_WASTE_WORDS} each, ${MIN_WASTE_WORD} to ${MAX_WASTE_WORD} characters, no word twice` },
      { status: 400 }
    );
  }

  return withSettingLock(family_id, key, () => storeSetting(family_id, key, value));
}

/** Writes a checked setting, its secrets apart; one at a time per setting (lib/setting-lock.ts). */
async function storeSetting(family_id: string, key: string, value: any): Promise<NextResponse> {
  const db = createAdminClient();

  let valueToStore = value;
  if (SECRET_FIELDS[key]) {
    // What the client is sending back has sentinels where its secrets are —
    // it has never been given the real ones. Put them back before splitting,
    // or the split drops the path and the sentinel isn't worth storing, and
    // the secret ceases to exist. See resolveSentinels.
    //
    // Only against what is really stored: a failed read taken for "nothing
    // stored" would drop every secret, so then nothing is written at all.
    let previous: unknown;
    try {
      previous = await getMergedSettingOrThrow<unknown>(family_id, key);
    } catch (err) {
      await logApiError("settings PUT read", err);
      return apiError("could not read the saved setting, so nothing was changed", "unavailable");
    }
    if (key === SETTINGS_KEYS.cameras) {
      const refused = newAddressProblem(value, previous);
      if (refused) {
        const why: Record<AddressProblem, string> = {
          ambiguous: "it is not clear where the login in this address ends; put it into the username and password fields, or write / as %2F and @ as %40",
          unreadable: "this address cannot be read for certain; it has to start like rtsp://host or http://host, without a backslash or invisible characters",
          option: "an option after the # in this address can send the login to another host; remove it (names and numbers such as video=h264 are possible, and for transport tcp, udp or ws:// with the same host)",
        };
        return NextResponse.json({ error: `"${refused.camera}": ${why[refused.problem]}` }, { status: 400 });
      }
      const small = newSmallStreamProblem(value, previous);
      if (small !== null) {
        return NextResponse.json(
          { error: `"${small}": the small stream has to be an address such as rtsp://host/path, or the name of a stream from go2rtc.yaml` },
          { status: 400 }
        );
      }
      const camera = passwordNeededAgain(value, previous, SECRET_SENTINEL);
      if (camera !== null) {
        return NextResponse.json(
          { error: `"${camera}": an address names another host now, and the stored password was not entered for it; enter the password again` },
          { status: 400 }
        );
      }
    }
    const { publicValue, secretValue } = splitSecrets(
      key,
      resolveSentinels(key, value, previous)
    );
    valueToStore = key === SETTINGS_KEYS.googleCalendar ? withStoredSyncStatus(publicValue, previous) : publicValue;
    // A list stored by id is written even with no secret left in it, so a
    // removed camera's password goes with it (KEYED_SECRET_LISTS).
    if (secretValue || KEYED_SECRET_LISTS[key]) {
      try {
        await upsertSecrets(family_id, key, secretValue ?? {});
      } catch (err) {
        console.error("settings PUT: upsertSecrets failed:", err);
        return NextResponse.json(
          { error: "Failed to store credentials" },
          { status: 500 }
        );
      }
    }
  }

  const { data, error } = await db
    .from("settings")
    .upsert(
      {
        family_id,
        key,
        value: valueToStore,
        updated_at: new Date().toISOString(),
      },
      {
        onConflict: "family_id,key",
      }
    )
    .select()
    .single();

  if (error) {
    await logApiError("settings PUT", error);
    return apiError("could not save the setting", "internal_error");
  }

  // A snapshot of Home Assistant's states taken with the old address or token
  // is of no further use (lib/ha/snapshot.ts).
  if (key === SETTINGS_KEYS.homeAssistant) invalidateSnapshot(family_id);
  // The screens' used set reads this setting (USED_ENTITY_KEYS).
  if (usesEntities(key)) invalidateUsedEntities(family_id);

  if (SECRET_FIELDS[key]) {
    // Saved by now, so a failed read of the secrets is no failed save: then the
    // value as it was sent, its new secrets masked too.
    const secrets = await getStoredSecrets(family_id, key).catch(() => null);
    return NextResponse.json({
      ...data,
      value: secrets ? applySentinels(key, data.value, secrets) : applySentinels(key, value, null),
    });
  }

  return NextResponse.json(data);
}

// DELETE: Delete a setting
export async function DELETE(request: NextRequest) {
  const auth = await requireSession(request);
  if (!auth.ok) return auth.response;

  const body = await request.json();
  const { family_id, key } = body;

  const malformed = badKey(key);
  if (malformed) return malformed;

  const dedicated = dedicatedRoute(key);
  if (dedicated) return dedicated;

  if (!family_id || !key) {
    return NextResponse.json(
      { error: "family_id and key are required" },
      { status: 400 }
    );
  }

  if (!familyMatchesSession(auth.session, family_id)) {
    return NextResponse.json({ error: "not authenticated" }, { status: 401 });
  }

  const locked = await requireUnlockForSecrets(auth.session, key);
  if (locked) return locked;

  return withSettingLock(family_id, key, () => removeSetting(family_id, key));
}

async function removeSetting(family_id: string, key: string): Promise<NextResponse> {
  const db = createAdminClient();

  const { error } = await db
    .from("settings")
    .delete()
    .eq("family_id", family_id)
    .eq("key", key);

  if (error) {
    await logApiError("settings DELETE", error);
    return apiError("could not delete the setting", "internal_error");
  }

  if (SECRET_FIELDS[key]) {
    try {
      await deleteSecrets(family_id, key);
    } catch (err) {
      console.error("settings DELETE: deleteSecrets failed:", err);
      return NextResponse.json(
        { error: "Failed to delete credentials" },
        { status: 500 }
      );
    }
  }

  if (key === SETTINGS_KEYS.homeAssistant) invalidateSnapshot(family_id);
  if (key === SETTINGS_KEYS.homeAssistant) await forgetHaContact(family_id);
  // The screens' used set reads this setting (USED_ENTITY_KEYS).
  if (usesEntities(key)) invalidateUsedEntities(family_id);

  return NextResponse.json({ success: true });
}
