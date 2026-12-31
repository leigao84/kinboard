"use client";

import { motion, AnimatePresence } from "framer-motion";
import { useTranslations } from "next-intl";
import { useScreensaverData } from "@/hooks/use-screensaver-data";
import { DesignedScreensaver } from "@/components/layouts/designed-screensaver";
import { useActiveLayout } from "@/hooks/use-active-layout";
import type { PreviewLayout } from "@/lib/screensaver-gate";
import { ScreensaverDataProvider, useScreensaverDataValue } from "@/components/layouts/screensaver-data-context";
import { BirthdayRow, EnergyRows, EventRow, NewsCard, SaverMoreLine, SectionLabel, VehicleRows, useEventWhen, useNewsTime } from "@/components/screensaver-rows";
import { useMoreLabel } from "@/components/layouts/saver-widgets/shared";
import { saverListMaxCut, saverListPlan } from "@/lib/screensaver-fit";
import { UNDER_NEWS } from "@/lib/screensaver-music-place";
import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, type CSSProperties } from "react";
import { type NewsItem, useNotes } from "@/hooks";
import { useIsPluginEnabled } from "@/hooks/use-enabled-plugins";
import { useScreensaverSettings } from "@/hooks/use-screensaver-settings";
import {
  SCREENSAVER_PANEL_ACCENT_RGB,
  SCREENSAVER_PANEL_AMBER_RGB,
  SCREENSAVER_PANEL_RGB,
  SCREENSAVER_PANEL_SAGE_RGB,
  SCREENSAVER_PANEL_TEXT_RGB,
  parseSaverBlocksSelection,
  screensaverOverlayOpacity,
  screensaverPanelColor,
  screensaverPanelTextColor,
  screensaverSlotBlock,
} from "@/types/screensaver";
import { NewsArticleSheet } from "@/components/news-article-sheet";
import { Cake, Calendar, Newspaper, X, ExternalLink, BookOpen, Clock, Pin } from "lucide-react";
import { choosePhotoFit, aspectOf } from "@/lib/photo-fit";
import { composePhotoInfoLine } from "@/lib/photo-info";
import { WeatherEffects } from "@/components/weather-effects";
import { NightClock } from "@/components/night-clock";
import { ScreensaverWeather } from "@/components/screensaver-weather";
import { ScreensaverLessons } from "@/components/screensaver-lessons";
import { ScreensaverMusic } from "@/components/screensaver-music";
import { ScreensaverTrivia } from "@/components/screensaver-trivia";
import { ScreensaverQuotes } from "@/components/screensaver-quotes";
import { CreaturesOnIdle } from "@/components/creatures-on-home";
import { useFitToWidth, useMediaQuery } from "@/hooks/use-fit-to-width";
import { useSetting } from "@/hooks/use-queries";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import { NOTE_PAPER_COLOR, drawnStrokesOf, isDrawnNote, isNoteTurn, notePaperColor, noteStyle, parseNoteDress, pinnedWallNote } from "@/lib/note";
import { NoteView } from "@/components/note-canvas";

/** Auto-close news modal after this much inactivity (ms) */
const MODAL_INACTIVITY_TIMEOUT = 5 * 60 * 1000;

/**
 * Burn-in mitigation for the overlays.
 *
 * The photo behind them changes every half minute, but the clock, the news
 * list and the events column sit on the exact same pixels for as long as the
 * screensaver is up — days, on a wall display. Bright glyphs held that still
 * age an OLED (and mark some LCDs) unevenly.
 *
 * So the overlay layer walks a small closed loop of offsets: nothing moves far
 * enough or fast enough to catch the eye, but no edge stays on one pixel.
 */
/** How long a screensaver waits for the layout queries before it draws the built-in blocks anyway. */
const LAYOUT_WAIT_MS = 1500;
const BURN_IN_OFFSETS = ["0px 0px", "8px 5px", "-5px 8px", "6px -7px", "-8px -4px"];
const BURN_IN_INTERVAL = 4 * 60 * 1000;
/** Long enough that the shift reads as drift rather than a step. */
const BURN_IN_TRANSITION = "translate 6s ease-in-out";

interface ScreensaverProps {
  photos?: string[];
  /** A preview of a layout being edited, drawn instead of the one this screen was given. */
  previewLayout?: PreviewLayout | null;
}



/**
 * One photo layer, fitted to the screen rather than always cropped to it.
 *
 * `object-cover` was unconditional here, so on a 16:9 wall panel a portrait
 * phone photo was cropped to its middle third — the faces gone. It stays the
 * right default: a 4:3 holiday picture on a television should fill it.
 * `choosePhotoFit` decides which case this is (RFC-009 §3.4).
 *
 * The contained case sits on the black the screensaver already paints. The
 * obvious alternative — a blurred copy of the photo behind it, the way a phone
 * gallery does it — is banned by eslint.config.mjs, because compositing a
 * full-screen blur for hours on an ARM panel is exactly what kiosk surfaces
 * must not do.
 *
 * Dimensions come from the source where it knows them, which today means the
 * uploaded library. For Immich, Unsplash, DLNA and iCloud the browser measures
 * the image on load instead, so all five sources get this rather than only the
 * one that stores a width.
 */
function ScreensaverPhotoLayer({
  src,
  photoAspect,
  viewportAspect,
  className,
}: {
  src: string;
  photoAspect: number | null;
  viewportAspect: number;
  className: string;
}) {
  const [measuredAspect, setMeasuredAspect] = useState<number | null>(null);
  const aspect = photoAspect ?? measuredAspect;
  // An unknown shape keeps the behaviour this had before: fill the screen.
  const fit = aspect === null ? "cover" : choosePhotoFit(aspect, viewportAspect);

  return (
    <img
      src={src}
      alt=""
      decoding="async"
      onLoad={(event) => {
        if (photoAspect !== null) return;
        const img = event.currentTarget;
        const natural = aspectOf(img.naturalWidth, img.naturalHeight);
        if (natural !== null) setMeasuredAspect(natural);
      }}
      className={`absolute inset-0 size-full ${
        fit === "contain" ? "object-contain" : "object-cover"
      } ${className}`}
    />
  );
}

export function Screensaver({ photos, previewLayout = null }: ScreensaverProps) {
  const t = useTranslations("components.screensaver");
  const tNote = useTranslations("note");
  const eventWhen = useEventWhen();
  const formatNewsTime = useNewsTime();

  const { settings: screensaverSettings, photoRotationInterval } = useScreensaverSettings();
  const largeDetails = screensaverSettings.largeDetails ?? false;
  // One gap between the sections of the bottom stack (events, birthdays, the
  // clock), so the spacing is even: it was 16px between the lists and 24px
  // above the clock (#282). Wider with the large details, as the text is.
  const sectionGap = largeDetails ? "gap-10" : "gap-6";
  const rowScale = largeDetails ? "large" : "normal";

  // The data comes from one hook, called once here (it also runs the photo
  // rotation), and handed to the layout widgets through the context below.
  const data = useScreensaverData({ photos });
  const screensaverData = useScreensaverDataValue(data);
  // The layout this screen was given, if any: it replaces the news, the
  // weather column, the bottom cluster and the photo counter below.
  const active = useActiveLayout("screensaver", previewLayout);
  const designed = active.grid ? { items: active.items, grid: active.grid } : null;
  // Until the layout queries have answered, neither the built-in blocks nor a
  // layout: a kiosk with a layout must not show the built-in screensaver
  // first and then swap. The photo shows meanwhile. Should the answer take
  // longer than LAYOUT_WAIT_MS (a query failing and retrying), the built-in
  // screensaver comes, so the screen is never left empty.
  const [waitedForLayout, setWaitedForLayout] = useState(false);
  useEffect(() => {
    if (active.ready) return;
    const timer = setTimeout(() => setWaitedForLayout(true), LAYOUT_WAIT_MS);
    return () => clearTimeout(timer);
  }, [active.ready]);
  const showBuiltIn = !designed && (active.ready || waitedForLayout);
  const {
    hours, minutes, nightNow, formattedDate, soon, weather,
    upcomingEvents, upcomingBirthdays, news,
    showEnergyWidget, showVehiclesWidget, solarPower, batterySoc, gridPower,
    screensaverVehicles,
    photoUrls, photoIndex: currentPhotoIndex, currentPhotoKey, previousPhotoKey,
    currentBlobUrl, previousBlobUrl, currentAspect, previousAspect, currentPhotoMetadata, currentPhotoDateLabel,
  } = data;

  // The family's pinned note takes a turn in the top-left
  // column: one photo-rotation interval in every NOTE_SLIDE_EVERY
  // (isNoteTurn) it stands in the trivia block's place — same column,
  // same width, measured like the trivia so the news above it stops
  // short of the clock — the note on its paper, cropped to its ink, and
  // the trivia comes back on the next interval. The intervals run on a
  // timer of their own at the photo rotation's pace, not on photo
  // changes: with one photo or none the rotation never changes a photo,
  // and the note must still get its turn. The photos keep crossfading
  // underneath as always, and the clock and the other panels are never
  // covered. At night the dim-clock branch below renders instead, so the
  // note never appears there. The pick is the wall pick (pinnedWallNote)
  // — the same one Home makes, so the two never show different notes.
  const { data: savedNote } = useSetting<unknown>(SETTINGS_KEYS.familyNote, null);
  const { data: wallNotes } = useNotes();
  const notesEnabled = useIsPluginEnabled("notes", true);
  const pinnedNote = useMemo(
    () => (notesEnabled ? pinnedWallNote(wallNotes) : null),
    [notesEnabled, wallNotes],
  );
  const pinnedStrokes = useMemo(
    () => (pinnedNote ? drawnStrokesOf(pinnedNote) : []),
    [pinnedNote],
  );
  const pinnedDrawn = pinnedNote ? isDrawnNote(pinnedNote) : false;
  // The note wears the family's dress here too (Settings → Notes): the
  // sticky tilt and paper, or the plain card. The dress stayed in the
  // family_note settings row when the notes unified. A passive
  // display — no dismiss control; taking the note down is the home
  // page's ✕ or the Notes page's unpin.
  const dress = parseNoteDress(savedNote);
  const pinnedNoteSticky = pinnedNote ? noteStyle(dress) === "sticky" : false;
  const pinnedNotePaper = pinnedNote ? notePaperColor(dress) : NOTE_PAPER_COLOR;
  const hasPinnedNote = pinnedNote !== null;
  // The blocks under the news (Settings -> Screensaver; the read
  // rule, including the fallbacks to the single choice and the
  // pre-picker trivia switch behind it, is parseSaverBlocksSelection
  // in types/screensaver.ts). The slot count below is also the
  // deal's metronome: a family that ticked both blocks gets them
  // dealt out over the same slots the note counts on, so the count
  // runs for the deal even with no note pinned.
  const blocks = parseSaverBlocksSelection(screensaverSettings);
  const blocksKey = blocks.join("+");
  const [noteSlot, setNoteSlot] = useState(0);
  // A tick that lands while a trivia question is mid-run is held, not
  // spent. The slot's pace is the photo interval, but a question runs
  // on its own clock — 24 s, its wrong answers struck one by one, the
  // correct one left standing at the end — so at any pace that is not
  // a whole number of questions, spending the tick on time cuts the
  // last question of a trivia turn short, its answer never shown, and
  // the card's unmount throws the run away. Instead the card reports
  // each question's end (spendHeldSlotTick below) and the held tick
  // is spent there, so a trivia turn always finishes its question
  // before the deal moves on. Quotes have no run to finish, so their
  // turns keep the pace, and a trivia-only board never runs this
  // count at all.
  const heldSlotTick = useRef(false);
  // The mirrors the tick reads, since it fires between renders:
  // whether the trivia card stands in the dealt block's place right
  // now, and whether it has a question on stage. A card with no
  // question — its fetch came back empty — reports not busy, so a
  // broken bank can never hold the deal hostage.
  const triviaDealt = useRef(false);
  const triviaBusy = useRef(false);
  // The count starts over with the note, the night, the pace and the pick.
  const slotKey = `${hasPinnedNote}:${nightNow}:${photoRotationInterval}:${blocksKey}`;
  const [slotsFor, setSlotsFor] = useState(slotKey);
  if (slotKey !== slotsFor) {
    setSlotsFor(slotKey);
    setNoteSlot(0);
  }
  useEffect(() => {
    if ((!hasPinnedNote && blocks.length < 2) || nightNow) return;
    const timer = setInterval(() => {
      if (triviaDealt.current && triviaBusy.current) {
        heldSlotTick.current = true;
      } else {
        setNoteSlot((n) => n + 1);
      }
    }, Math.max(5, photoRotationInterval) * 1000);
    return () => clearInterval(timer);
  }, [hasPinnedNote, blocks.length, nightNow, photoRotationInterval]);
  // A fresh count starts with no tick held over from the old one.
  useEffect(() => {
    heldSlotTick.current = false;
  }, [slotKey]);
  // The trivia card's report that a question's run has ended: the
  // moment a held tick is spent, so the deal moves on exactly at a
  // question boundary — never mid-question, and no later than the
  // question's own end.
  const spendHeldSlotTick = useCallback(() => {
    if (heldSlotTick.current) {
      heldSlotTick.current = false;
      setNoteSlot((n) => n + 1);
    }
  }, []);
  const noteTriviaBusy = useCallback((busy: boolean) => {
    triviaBusy.current = busy;
  }, []);
  const noteTurn = hasPinnedNote && isNoteTurn(noteSlot);
  // The screen's own shape, which decides whether a photo is cropped or
  // letterboxed. Tiedenwerk runs on portrait wall panels as well as landscape
  // ones, and a tablet gets rotated, so this is measured rather than assumed.
  const [viewportAspect, setViewportAspect] = useState(16 / 9);
  useEffect(() => {
    const measure = () =>
      setViewportAspect(window.innerWidth / Math.max(1, window.innerHeight));
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
    };
  }, []);
  const [selectedNews, setSelectedNews] = useState<NewsItem | null>(null);
  // A designed layout's news widget opens the same modal as the built-in news column.
  const designedActions = useMemo(() => ({ onSelectNews: setSelectedNews }), [setSelectedNews]);
  const [readerOpen, setReaderOpen] = useState(false);
  const [modalLastInteraction, setModalLastInteraction] = useState<number>(0);

  const showForecast = screensaverSettings.showForecast ?? false;
  const showLessons = screensaverSettings.showLessons ?? false;
  // The block this slot shows: the ticked block itself, or — with
  // both ticked — the slot's deal (screensaverSlotBlock in
  // types/screensaver.ts). On its turns the note takes the dealt
  // block's place, as it takes a single block's.
  const slotBlock = screensaverSlotBlock(blocks, noteSlot);
  const showTrivia = slotBlock === "trivia";
  const showQuotes = slotBlock === "quotes";
  // The tick's mirror of what stands in the block's place (above):
  // the trivia card, and not the note standing in for it. Kept by an
  // effect, so it settles a commit behind the render — the tick
  // fires seconds later and always reads the current stand.
  useEffect(() => {
    triviaDealt.current = showTrivia && !noteTurn;
  }, [showTrivia, noteTurn]);
  // The photo-information line under the photo — a sentence ("Photo
  // taken on 2025/03/14 in Paris, France") and the photo's own caption
  // after it: on unless the family switched it off. The Unsplash credit
  // beside it is not part of the choice — that one is a condition of
  // using the photos.
  const showPhotoInfo = screensaverSettings.showPhotoInfo ?? true;
  const photoInfo = showPhotoInfo
    ? composePhotoInfoLine(
        {
          dateLabel: currentPhotoDateLabel,
          location: currentPhotoMetadata?.location,
          description: currentPhotoMetadata?.description,
        },
        {
          withPlace: (date, place) => t("photoTakenOnIn", { date, place }),
          withoutPlace: (date) => t("photoTakenOn", { date }),
        },
      )
    : [];
  // A designed screensaver can place the line itself, in the layout's
  // photoInfo widget; until the family does, the overlay below keeps
  // printing it, so a designed screen loses nothing the day it updates
  // and nobody has to wonder where the line went. Once the widget is
  // placed, the overlay steps aside and keeps only the Unsplash
  // credit: the credit is a condition of using those photos, not a
  // piece of the layout, and stays where it was.
  const layoutHasPhotoInfo = designed?.items.some((item) => item.widget === "photoInfo") ?? false;
  const overlayPhotoInfo = designed && layoutHasPhotoInfo ? [] : photoInfo;
  const hasNews = (screensaverSettings.showNews ?? true) && !!news && news.length > 0;
  const weatherEffects = screensaverSettings.weatherEffects ?? false;
  // Every dark panel in here shares one fill (.screensaver-panel); its
  // opacity is the family's Panel opacity setting, published to the
  // panels as a CSS variable on the root below, so the weather, the
  // events and the news all move together.
  const overlayOpacity = screensaverOverlayOpacity(screensaverSettings.overlayOpacity);
  // The panels' colour and the colour of the writing on them (Panel
  // colour / Panel text colour) ride along the same way: the root below
  // publishes the triplets, and the panels' .panel-fg* classes read
  // them. The writing colour derives from the panel colour until the
  // family picks one itself.
  const panelColor = screensaverPanelColor(screensaverSettings.panelColor);
  const panelTextColor = screensaverPanelTextColor(screensaverSettings.panelTextColor, panelColor);



  // Set body attribute when modal is open to disable screensaver wake
  useEffect(() => {
    if (selectedNews) {
      document.body.setAttribute("data-modal-open", "true");
    } else {
      document.body.removeAttribute("data-modal-open");
    }

    return () => {
      document.body.removeAttribute("data-modal-open");
    };
  }, [selectedNews]);

  // Auto-close modal after 5 minutes of no interaction: the timer starts
  // again when an article opens and with every interaction.
  useEffect(() => {
    if (!selectedNews) return;
    const timer = setTimeout(() => {
      setSelectedNews(null);
    }, MODAL_INACTIVITY_TIMEOUT);

    return () => clearTimeout(timer);
  }, [selectedNews, modalLastInteraction]);

  // Step the overlay layer around its offset loop (see BURN_IN_OFFSETS)
  const [burnInStep, setBurnInStep] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      setBurnInStep((step) => (step + 1) % BURN_IN_OFFSETS.length);
    }, BURN_IN_INTERVAL);
    return () => clearInterval(timer);
  }, []);
  // The CSS `translate` property, not a transform: it composes with the
  // entry animations and the `-translate-x-1/2` centering already on these
  // elements instead of overwriting them.
  const burnInStyle = useMemo(
    () => ({ translate: BURN_IN_OFFSETS[burnInStep], transition: BURN_IN_TRANSITION }),
    [burnInStep]
  );

  // Track modal interaction
  const handleModalInteraction = () => {
    setModalLastInteraction(Date.now());
  };

  // The news list stops above whatever sits below it on the screen (the
  // clock, and the events where they share its column): it used to run down
  // to 60vh and over a large clock on a short landscape panel, worse with the
  // line under the clock. Measured, since the blocks below change height.
  const newsListRef = useRef<HTMLDivElement>(null);
  const newsColumnRef = useRef<HTMLDivElement>(null);
  const triviaBlockRef = useRef<HTMLDivElement>(null);
  const clockBlockRef = useRef<HTMLDivElement>(null);
  const eventsBlockRef = useRef<HTMLDivElement>(null);
  // The card of what plays, while there is one: the news stops above it, the lists make room.
  const [musicCard, setMusicCard] = useState<HTMLDivElement | null>(null);
  // Where it stands in the stack with the events: how far up they may reach (ScreensaverMusic works it out).
  const [musicTop, setMusicTop] = useState<number | null>(null);
  // The news list shares the top of the screen with the weather column. Its
  // width used to ignore how wide the weather is: with the forecast on, a
  // portrait screen at 720px ran the news 37px under it (screen matrix).
  // Now it ends 24px before the weather, and where that leaves less than
  // 16rem it moves below the weather instead, at the full width.
  const [weatherBox, setWeatherBox] = useState<{ w: number; h: number; vw: number } | null>(null);
  // A callback ref: the column is not rendered at night, so an effect run
  // once on mount would miss it when the night ends.
  const weatherObserver = useRef<{ ro: ResizeObserver; off: () => void } | null>(null);
  const weatherEl = useRef<HTMLDivElement | null>(null);
  const weatherColumnRef = useCallback((el: HTMLDivElement | null) => {
    weatherObserver.current?.ro.disconnect();
    weatherObserver.current?.off();
    weatherObserver.current = null;
    weatherEl.current = el;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const next = { w: Math.round(r.width), h: Math.round(r.height), vw: window.innerWidth };
      setWeatherBox((prev) => (prev && prev.w === next.w && prev.h === next.h && prev.vw === next.vw ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    weatherObserver.current = { ro, off: () => window.removeEventListener("resize", measure) };
  }, []);
  const SAVER_EDGE = 48;
  const SAVER_LEAST_EDGE = 8;
  const NEWS_MAX = 400; // 25rem
  const newsBeside = weatherBox ? weatherBox.vw - 2 * SAVER_EDGE - (weatherBox.w ? weatherBox.w + 24 : 0) : NEWS_MAX;
  const newsUnder = weatherBox !== null && weatherBox.w > 0 && newsBeside < 256;
  const newsStyle = newsUnder
    ? { top: SAVER_EDGE + weatherBox!.h + 24, width: Math.min(NEWS_MAX, weatherBox!.vw - 2 * SAVER_EDGE) }
    : { width: Math.min(NEWS_MAX, newsBeside) };
  // On a portrait screen the time is exactly as wide as the event and
  // birthday cards above it (#282): measured, since the digits have the
  // display font's own widths. The cards keep their own width (max-w-sm, or
  // 36rem with the large details); the clock follows them, not the screen. It
  // follows that width also while the lists stand narrower beside the weather:
  // a clock that shrank with them made room under the weather, they moved
  // back, it grew again, and the screen never came to rest.
  const listsWidthRef = useRef<HTMLDivElement>(null);
  const clockDigitsRef = useRef<HTMLDivElement>(null);
  const portrait = useMediaQuery("(orientation: portrait)");
  const fitted = useFitToWidth(listsWidthRef, [{ ref: clockDigitsRef }], portrait, [hours, minutes, largeDetails]);
  const clockFit = portrait ? fitted?.[0] || (largeDetails ? 128 : 72) : null;
  // On portrait the spans inherit the fitted size from the row: the hook
  // measures by setting a probe size on the row itself.
  const clockSize = portrait
    ? ""
    : largeDetails
      ? "text-[clamp(4.5rem,16vw,8rem)] landscape:lg:text-[11rem]"
      : "text-7xl landscape:lg:text-[8rem]";
  const [newsRoom, setNewsRoom] = useState<number | null>(null);
  const [newsClipped, setNewsClipped] = useState(false);
  // Where the lists stand and how many steps they gave way (`ceiling` below); "away": not drawn.
  const [fit, setFit] = useState<{ cut: number; run: number; place: "under" | "beside" | "away" }>({ cut: 0, run: 0, place: "under" });
  // On a small screen there may be no room for the block under the news. It gives way to what plays, and on
  // a low screen to the lists and the clock. (On an upright one the lists still reach into a tall block.)
  const [blockAway, setBlockAway] = useState(false);
  useEffect(() => {
    const list = newsListRef.current;
    const column = newsColumnRef.current;
    if (!column) return;
    const measure = () => {
      const box = (list ?? column).getBoundingClientRect();
      let floor = window.innerHeight;
      for (const el of [clockBlockRef.current, fit.place === "away" ? null : eventsBlockRef.current, musicCard]) {
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.height === 0 || r.right <= box.left || r.left >= box.right) continue;
        floor = Math.min(floor, r.top);
      }
      // The trivia card hangs under the list in the same column: the
      // list stops above the clock and the events, so it must also
      // leave the trivia's height (and its gap) below itself. On the
      // pinned note's turn the note hangs there instead, under the
      // same ref.
      const th = triviaBlockRef.current?.getBoundingClientRect().height ?? 0;
      const gives = !!musicCard || !portrait || fit.place === "beside";
      const away = gives && th > 0 && floor - column.getBoundingClientRect().top < th + (musicCard ? 16 : -1);
      setBlockAway(away);
      if (!list) return;
      if (th > 0 && !away) floor -= th + UNDER_NEWS;
      const room = Math.max(0, Math.floor(floor - 24 - box.top));
      setNewsRoom(room);
      // Cut short: fade the last card out rather than slicing it.
      setNewsClipped(list.scrollHeight > Math.min(room, window.innerHeight * 0.6) + 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const el of [list, clockBlockRef.current, eventsBlockRef.current, triviaBlockRef.current, musicCard]) if (el) ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [news, screensaverSettings.showNews, soon, largeDetails, musicCard, selectedNews, showTrivia, showQuotes, noteTurn, fit.place, portrait]);

  /*
    How far up the events, birthdays and lessons may reach (#282). The block
    is anchored at its bottom (the bottom edge on a landscape desktop panel,
    the clock everywhere else) and used to grow upwards for as long as it had
    entries, while the weather is anchored to the top and nothing between
    the two knew about the other: on a 1280x800 tablet five events, three
    birthdays and the lessons ran 161px into the forecast, and on 960x600
    and 1024x600 past the top of the screen.

    Now its top may not pass `ceiling`: a section gap below the weather when
    the weather is above it, or the 48px edge. The lists show as many whole
    entries as that leaves room for, each ending in "+n" for the rest, and
    lib/screensaver-fit.ts says which gives way first. The clock and the
    weather keep their size, and a screen with room for everything is laid
    out exactly as before: nothing moved, the block only shows fewer rows.

    A low screen (800x480 with large details, 640x360) has no room for even one
    event between the weather and the clock. There the block stands beside the
    weather, as wide as that leaves it, and where that is too narrow to read
    (large text as well) or still too low it is left out: nothing may be
    covered or cut off. Less than a section gap below the weather is still clear of it.

    Measured in the screensaver's own coordinates (offsetTop and friends), so
    the burn-in drift and the slide-in animations do not move it.
  */
  const wide = useMediaQuery("(orientation: landscape) and (min-width: 1024px)");
  const clusterRef = useRef<HTMLDivElement>(null);
  const saverRootRef = useRef<HTMLDivElement>(null);
  const [ceiling, setCeiling] = useState<{ top: number; weatherFoot: number | null; beside: { top: number; width: number } | null } | null>(null);
  useLayoutEffect(() => {
    if (!showBuiltIn) return;
    const weatherCol = weatherEl.current;
    const cluster = clusterRef.current;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    // The gap between the sections (gap-6 / gap-10), at this screen's text size.
    const gap = rem * (largeDetails ? 2.5 : 1.5);
    let weatherFoot: number | null = null;
    let widthBeside = 0;
    if (weatherCol && weatherCol.offsetHeight > 0) {
      const left = weatherCol.offsetLeft;
      const right = left + weatherCol.offsetWidth;
      // Landscape desktop: the weather and the events share the right edge.
      let above = true;
      if (!wide && cluster) {
        const colLeft = cluster.offsetLeft;
        above = left < colLeft + Math.min(cluster.offsetWidth, rem * (largeDetails ? 36 : 24)) && right > colLeft;
        widthBeside = left - 24 - colLeft;
      }
      if (above) weatherFoot = weatherCol.offsetTop + weatherCol.offsetHeight;
    }
    let top = SAVER_EDGE;
    // On a single-column display the bottom stack can otherwise consume
    // the whole news list, leaving its heading against the first event.
    // Reserve the first headline and a little of the scroll fade.
    const list = newsListRef.current;
    const headline = list?.firstElementChild;
    if (!wide && hasNews && list && headline instanceof HTMLElement) {
      const newsTop = newsUnder && weatherBox ? SAVER_EDGE + weatherBox.h + 24 : SAVER_EDGE;
      const headlines = newsTop + list.offsetTop + headline.offsetHeight + gap + 1.5 * rem;
      top = Math.max(top, musicTop ?? headlines);
    } else if (musicTop !== null) {
      top = Math.max(top, musicTop);
    }
    const next = {
      top: Math.round(weatherFoot === null ? top : Math.max(top, weatherFoot + gap)),
      weatherFoot,
      beside: weatherFoot !== null && widthBeside >= 7 * rem ? { top: Math.round(top), width: Math.floor(widthBeside) } : null,
    };
    setCeiling((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, [showBuiltIn, weatherBox, wide, largeDetails, portrait, hasNews, newsUnder, news, musicTop]);

  const [lessonRows, setLessonRows] = useState(0);
  const totals = useMemo(
    () => ({
      events: upcomingEvents.length,
      birthdays: upcomingBirthdays.length,
      lessons: showLessons ? lessonRows : 0,
    }),
    [upcomingEvents.length, upcomingBirthdays.length, showLessons, lessonRows]
  );
  const plan = saverListPlan(totals, fit.cut);
  const refit = useCallback(() => setFit((f) => ({ cut: 0, run: f.run + 1, place: "under" })), []);
  const beside = fit.place === "beside" ? ceiling?.beside : null;
  // Start again with every entry whenever the lists or the room change.
  const eventIds = upcomingEvents.map((e) => e.id).join(",");
  const birthdayIds = upcomingBirthdays.map((b) => b.id).join(",");
  // eslint-disable-next-line react-hooks/set-state-in-effect -- measure-then-fit: every entry back before paint, then the effects below measure and cut
  useLayoutEffect(refit, [refit, eventIds, birthdayIds, totals, ceiling, wide, largeDetails, musicCard]);
  useEffect(() => {
    if (!showBuiltIn) return;
    // The room changes with the screen, and in the stack with the clock
    // below the block (the line under it comes and goes) and with what plays. Not with the lists.
    const clock = clockBlockRef.current;
    const below = () => (clock?.offsetHeight ?? 0) + (musicCard?.offsetHeight ?? 0);
    let last = below();
    const ro = new ResizeObserver(() => {
      if (below() === last) return;
      last = below();
      refit();
    });
    for (const el of [clock, musicCard]) if (el) ro.observe(el);
    window.addEventListener("resize", refit);
    // Measured before the display font swapped in, the rows had other heights.
    let live = true;
    document.fonts?.ready.then(() => live && refit());
    return () => {
      live = false;
      ro.disconnect();
      window.removeEventListener("resize", refit);
    };
  }, [showBuiltIn, refit, musicCard]);
  // One step at a time while the block reaches above the ceiling. Layout
  // effects run before paint, so the steps are never seen.
  useLayoutEffect(() => {
    const block = eventsBlockRef.current;
    const root = saverRootRef.current;
    if (ceiling === null || !block || !root) return;
    let top = block.offsetTop;
    for (let p = block.offsetParent as HTMLElement | null; p && p !== root; p = p.offsetParent as HTMLElement | null) top += p.offsetTop;
    if (top >= (beside ?? ceiling).top - 1) return;
    // Not when a restart was asked for in the same commit: this measured
    // the old lists, and the step would land on top of the fresh start.
    const step = (next: Partial<typeof fit>) => setFit((f) => (f.run === fit.run ? { ...f, ...next } : f));
    if (fit.cut < saverListMaxCut(totals)) step({ cut: fit.cut + 1 });
    // The last entry still reaches into the weather, or to the edge of the
    // screen (less than the drift needs): all of them again beside the weather, or none.
    else if (fit.place !== "away" && top < Math.max(SAVER_LEAST_EDGE, (fit.place === "under" && ceiling.weatherFoot) || 0))
      step(fit.place === "under" && ceiling.beside ? { cut: 0, place: "beside" } : { place: "away" });
  }, [fit, ceiling, beside, totals]);
  const moreLabel = useMoreLabel();
  const newsAway = newsRoom !== null && newsRoom < 48;
  const blockClass = blockAway ? "invisible absolute inset-x-0 top-0" : hasNews && !newsAway ? "mt-5" : "";

  // Night: no photo, no news, no events, the clock alone and dim, moving
  // across the screen against burn-in (NightClock). A touch wakes the
  // screen as always (the screensaver gate listens on the document).
  if (nightNow) {
    return (
      <ScreensaverDataProvider value={screensaverData}>
        <div className="fixed inset-0 z-[100] bg-black screensaver-fade-in" data-testid="screensaver-night">
          <NightClock hours={hours} minutes={minutes} />
          {/* Asleep along the bottom, faint (RFC-021 §3.4). */}
          <CreaturesOnIdle dim />
        </div>
      </ScreensaverDataProvider>
    );
  }

  return (
    <ScreensaverDataProvider value={screensaverData}>
      <div
        ref={saverRootRef}
        className={`fixed inset-0 z-[100] screensaver-fade-in ${
          currentBlobUrl ? "bg-black" : "screensaver-canvas-empty"
        }`}
        style={
          {
            "--screensaver-overlay-opacity": overlayOpacity / 100,
            "--screensaver-panel-rgb": SCREENSAVER_PANEL_RGB[panelColor],
            "--screensaver-panel-fg-rgb": SCREENSAVER_PANEL_TEXT_RGB[panelTextColor],
            "--screensaver-panel-accent-rgb": SCREENSAVER_PANEL_ACCENT_RGB[panelTextColor],
            "--screensaver-panel-amber-rgb": SCREENSAVER_PANEL_AMBER_RGB[panelTextColor],
            "--screensaver-panel-sage-rgb": SCREENSAVER_PANEL_SAGE_RGB[panelTextColor],
          } as CSSProperties
        }
      >
        {/* Background Photo - Only render current and previous for performance */}
        <div className="absolute inset-0">
          {/* Keep the decoded image mounted beneath the incoming photo */}
          {previousBlobUrl && previousPhotoKey !== currentPhotoKey && (
            <ScreensaverPhotoLayer
              key={previousBlobUrl}
              src={previousBlobUrl}
              photoAspect={previousAspect}
              viewportAspect={viewportAspect}
              className="screensaver-photo screensaver-photo-out"
            />
          )}
          {/* Current photo (fading in) */}
          {currentBlobUrl && (
            <ScreensaverPhotoLayer
              key={currentBlobUrl}
              src={currentBlobUrl}
              photoAspect={currentAspect}
              viewportAspect={viewportAspect}
              className="screensaver-photo screensaver-photo-in"
            />
          )}
          {/* Gradient overlay for readability */}
          {currentBlobUrl && (
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-black/40" />
          )}
        </div>

        {/* The weather effects, when switched on for the screensaver (#282),
            and a festival's visitor (RFC-020): above the photo, below the clock
            and everything else here. The visitor's passes move pixels against
            burn-in alongside BURN_IN_OFFSETS. With the effects off this is the
            visitor alone, as before. */}
        <WeatherEffects placement="screensaver" enabled={weatherEffects} onPhoto={Boolean(currentBlobUrl)} />

        {/* The children's creatures along the bottom edge (RFC-021 §3.1), above
            the photo and under everything that reads. The clock and the events
            are lifted by the floor's height (--idle-creature-floor). */}
        <CreaturesOnIdle />

        {showBuiltIn && (
          <>
        {/* Top left column: the news list, with the block the family
            picked (trivia or quotes) underneath it when both are on;
            the block also stands here alone. On its turns the pinned
            note stands here in the block's place, so the column also
            renders for the note alone. (Always rendered for
            data-no-wake.) */}
        {(hasNews || showTrivia || showQuotes || noteTurn) && (
          <div
            ref={newsColumnRef}
            className="absolute top-12 left-12 w-[min(25rem,55vw)] screensaver-slide-down"
            style={{ animationDelay: "0.8s", backgroundColor: "rgba(0,0,0,0.001)", ...newsStyle, ...burnInStyle }}
            data-no-wake
            data-saver-block="news"
          >
            {(screensaverSettings.showNews ?? true) && news && news.length > 0 && (
            // Without room for a headline (a small upright screen with music on it) the heading goes too, and the block moves up.
            <div className={selectedNews ? "opacity-0 pointer-events-none" : newsAway ? "invisible absolute inset-x-0 top-0" : ""}>
            <SectionLabel icon={Newspaper} label={t("newsLabel")} scale="normal" className="mb-3" />
            <div
              ref={newsListRef}
              className="flex flex-col gap-2 max-h-[60vh] overflow-y-auto scrollbar-hide"
              style={{
                ...(newsRoom !== null ? { maxHeight: `min(60vh, ${newsRoom}px)` } : {}),
                ...(newsClipped ? { maskImage: "linear-gradient(to bottom, black calc(100% - 3rem), transparent)", WebkitMaskImage: "linear-gradient(to bottom, black calc(100% - 3rem), transparent)" } : {}),
              }}
            >
              {news.slice(0, 6).map((item) => (
                <NewsCard key={item.link} item={item} time={formatNewsTime(item.pubDate)} scale="normal" onSelect={setSelectedNews} />
              ))}
            </div>
            </div>
            )}
            {showTrivia && !noteTurn && (
              <div ref={triviaBlockRef} className={blockClass}>
                <ScreensaverTrivia large={largeDetails} onBusyChange={noteTriviaBusy} onQuestionCycleEnd={spendHeldSlotTick} />
              </div>
            )}
            {showQuotes && !noteTurn && (
              <div ref={triviaBlockRef} className={blockClass}>
                <ScreensaverQuotes large={largeDetails} />
              </div>
            )}
            {noteTurn && pinnedNote && (
              <div ref={triviaBlockRef} className={blockClass} data-testid="screensaver-note">
                <SectionLabel icon={Pin} label={tNote("cardTitle")} scale={largeDetails ? "large" : "normal"} className="mb-3" />
                <div
                  className={
                    `${pinnedDrawn ? "w-fit max-w-full " : ""}${
                      pinnedNoteSticky
                        ? "-rotate-1 overflow-hidden rounded-md elev-md"
                        : "overflow-hidden rounded-lg elev-md ring-1 ring-black/25"
                    }`
                  }
                  style={pinnedNoteSticky ? { backgroundColor: pinnedNotePaper } : undefined}
                >
                  {pinnedDrawn ? (
                    <NoteView strokes={pinnedStrokes} paperColor={pinnedNotePaper} maxHeight="min(16rem, 28vh)" className="mx-auto block" />
                  ) : (
                    // The padding sits on a wrapper, so the clamp's
                    // overflow is clipped at the text's own edge and a
                    // ninth line never shows in the padding.
                    <div className={`p-4 ${pinnedNoteSticky ? "text-stone-800" : "bg-black/45 text-white"}`}>
                      <p className="text-xl leading-snug font-medium whitespace-pre-line line-clamp-[8]">
                        {pinnedNote.content}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/*
          Top right, one column: the weather (with the forecast strip when it is
          on, #282) and under it the energy and vehicles widget. They used to sit at
          fixed offsets from the top, which a taller weather block would run into.
        */}
        <div
          ref={weatherColumnRef}
          className="absolute top-12 right-12 flex flex-col items-end gap-3"
          style={burnInStyle}
          data-saver-block="weather"
        >
        {/* Weather - renders nothing when weather is unconfigured */}
        {weather && (
          <div className="screensaver-slide-down" style={{ animationDelay: "0.85s" }}>
            <ScreensaverWeather weather={weather} showForecast={showForecast} large={largeDetails} />
          </div>
        )}

        {/* Energy + vehicles widget (if either enabled) */}
        {(showEnergyWidget || showVehiclesWidget) && (
          <div
            className="screensaver-slide-down"
            style={{ animationDelay: "0.9s" }}
          >
            <div className="screensaver-panel rounded-xl p-4 flex flex-col gap-3 gpu-blur">
              {showEnergyWidget && (
                <EnergyRows solarPower={solarPower} batterySoc={batterySoc} gridPower={gridPower} scale="normal" />
              )}

              {/* Divider between energy and the cars */}
              {showEnergyWidget && showVehiclesWidget && (
                <div className="border-t panel-fg-border-soft" />
              )}

              {showVehiclesWidget && (
                <VehicleRows screensaverVehicles={screensaverVehicles} scale="normal" />
              )}
            </div>
          </div>
        )}
        </div>
        {/* end top right */}
          </>
        )}

        {/* News detail modal */}
        <AnimatePresence>
          {selectedNews && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 z-50 flex items-center justify-center p-4 bg-black/85"
              role="dialog"
              aria-modal="true"
              aria-label={selectedNews.title}
              data-no-wake
              onClick={() => setSelectedNews(null)}
              onMouseMove={handleModalInteraction}
              onTouchStart={handleModalInteraction}
              onKeyDown={(e) => { if (e.key === "Escape") setSelectedNews(null); }}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.9, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 20 }}
                transition={{ type: "spring", damping: 25 }}
                className="modal-safe-area relative bg-zinc-900 rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto elev-lg"
                onClick={(e) => e.stopPropagation()}
              >
                {/* News image */}
                {selectedNews.image && (
                  <div className="relative w-full h-48 landscape:lg:h-64 bg-zinc-800">
                    <img
                      src={selectedNews.image}
                      alt=""
                      className="size-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-zinc-900/80 to-transparent" />
                  </div>
                )}

                {/* Close button */}
                <button
                  onClick={() => setSelectedNews(null)}
                  className="absolute top-4 right-4 p-2.5 rounded-lg bg-black/50 hover:bg-white/10 text-white/80 hover:text-white transition-all"
                  aria-label={t("newsCloseAria")}
                >
                  <X className="size-6" />
                </button>

                {/* Content */}
                <div className="p-6">
                  {/* Category and time */}
                  <div className="flex items-center gap-3 mb-3">
                    {selectedNews.category && (
                      <span className="px-2 py-1 bg-info/20 text-info text-xs font-medium rounded">
                        {selectedNews.category}
                      </span>
                    )}
                    <div className="flex items-center gap-1 text-white/40 text-xs">
                      <Clock className="size-3" />
                      <span>{formatNewsTime(selectedNews.pubDate)}</span>
                    </div>
                  </div>

                  {/* Title */}
                  <h2 className="text-xl landscape:lg:text-2xl font-semibold text-white mb-4 leading-tight">
                    {selectedNews.title}
                  </h2>

                  {/* Description */}
                  {selectedNews.description && (
                    <p className="text-white/70 text-sm landscape:lg:text-base leading-relaxed mb-6">
                      {selectedNews.description}
                    </p>
                  )}

                  {/* Actions */}
                  <div className="flex flex-wrap gap-3">
                    <button
                      onClick={() => setReaderOpen(true)}
                      className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors"
                    >
                      <BookOpen className="size-4" />
                      <span className="text-sm font-medium">{t("newsRead")}</span>
                    </button>
                    <a
                      href={selectedNews.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 px-4 py-2 bg-white/10 hover:bg-white/20 text-white/80 rounded-lg transition-colors text-sm"
                      aria-label={t("newsOpenOriginal")}
                    >
                      <ExternalLink className="size-4" />
                    </a>
                    <button
                      onClick={() => setSelectedNews(null)}
                      className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white/80 rounded-lg transition-colors text-sm"
                    >
                      {t("newsClose")}
                    </button>
                  </div>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* In-app reader-mode sheet — opens on top of the screensaver
            when the user clicks "Read article". Sanitized HTML, no
            external nav. */}
        <NewsArticleSheet
          url={selectedNews?.link ?? null}
          open={readerOpen}
          onOpenChange={(o) => {
            setReaderOpen(o);
            if (o) handleModalInteraction();
          }}
          fallbackSourceName={selectedNews?.sourceName}
          elevated
        />

        {showBuiltIn && (
          <>
        {/*
          Bottom cluster: the clock and the events/birthdays block.

          On a landscape desktop panel these sit in opposite corners and never
          meet, so each keeps its own absolute position and the wrapper below
          dissolves (`display: contents`).

          Everywhere else — portrait wall panels, and landscape under `lg` — they
          stack, and they used to do it by each anchoring itself to the bottom
          edge with a hand-picked offset: the clock at `bottom-32` (128px) and
          the block at `bottom-56` (224px), i.e. 96px reserved for a clock that
          actually renders 108px tall. It overlapped the last event card by 12px,
          and the reserved figure was a guess that any change to the date string,
          the locale or the font size would invalidate again.

          One flow container with a real gap cannot be off by 12px, so the
          spacing stops being a number anybody has to maintain. `flex-col-reverse`
          keeps the events above the clock without moving either block in the
          source — DOM order is what the landscape layout reads.
        */}
        <div
          ref={clusterRef}
          className={`absolute inset-x-12 bottom-[calc(3rem+var(--idle-creature-floor,0px))] flex flex-col-reverse ${sectionGap} landscape:lg:contents`}
        >
        {/* Clock overlay - bottom left (compact for mobile & portrait). A festival's fireworks go up over it (RFC-020). */}
        <div
          ref={clockBlockRef}
          data-festival-anchor="screensaver-clock"
          data-saver-block="clock"
          className="landscape:lg:absolute landscape:lg:bottom-[calc(3rem+var(--idle-creature-floor,0px))] landscape:lg:left-12 screensaver-slide-up"
          style={{ animationDelay: "0.5s", ...burnInStyle }}
        >
          <div
            ref={clockDigitsRef}
            className="flex w-fit items-baseline"
            style={clockFit ? { fontSize: clockFit } : undefined}
            data-testid="screensaver-clock-digits"
          >
            <span className={`font-display font-light ${clockSize} text-white clock-display tracking-tighter leading-none`}>
              {hours}
            </span>
            <span className={`font-display font-light ${clockSize} text-white/30 ${clockFit ? "mx-[0.03em]" : "mx-1 landscape:lg:mx-2"} leading-none`}>
              :
            </span>
            <span className={`font-display font-light ${clockSize} text-white clock-display tracking-tighter leading-none`}>
              {minutes}
            </span>
          </div>
          <p className={`${largeDetails ? "text-2xl landscape:lg:text-4xl" : "text-xl landscape:lg:text-2xl"} font-light text-white/60 mt-2 tracking-wide`}>
            {formattedDate}
          </p>
          {soon && (
            <p
              className={`mt-3 inline-block max-w-full truncate rounded-lg bg-white/15 px-3 py-1 font-semibold text-white ${largeDetails ? "text-2xl landscape:lg:text-3xl" : "text-lg landscape:lg:text-xl"}`}
              data-testid="screensaver-next-event"
              data-child={soon.child ? "true" : "false"}
            >
              {t(soon.child ? "nextEventChild" : "nextEventAdult", { title: soon.title, minutes: soon.minutes })}
            </p>
          )}
          <div ref={listsWidthRef} aria-hidden className="max-w-sm" style={{ maxWidth: largeDetails ? "36rem" : undefined }} />
        </div>

        {/* What plays, with its buttons, while something does. */}
        {(screensaverSettings.showNowPlaying ?? true) && (
          <ScreensaverMusic
            wide={wide}
            large={largeDetails}
            clock={clockBlockRef}
            events={eventsBlockRef}
            lists={totals.events + totals.birthdays + totals.lessons > 0}
            weather={weatherEl}
            column={newsColumnRef}
            block={triviaBlockRef}
            news={hasNews}
            blockKey={noteTurn ? "note" : (slotBlock ?? "")}
            style={burnInStyle}
            onCard={setMusicCard}
            onTop={setMusicTop}
          />
        )}

        {/* Right side - Events and Birthdays (above clock for portrait/mobile, right side for landscape desktop).
            Anchored at its bottom as before; how far up it may reach is `ceiling`. */}
        <div
          ref={eventsBlockRef}
          data-saver-block="events"
          data-lesson-rows={showLessons ? lessonRows : undefined}
          className={`${fit.place === "away" ? "invisible " : ""}max-w-sm landscape:lg:absolute landscape:lg:bottom-[calc(3rem+var(--idle-creature-floor,0px))] landscape:lg:right-12 flex flex-col ${sectionGap} screensaver-slide-right`}
          style={{ animationDelay: "0.7s", maxWidth: beside ? beside.width : largeDetails ? "36rem" : undefined, ...burnInStyle }}
        >
          {/* Upcoming Events */}
          {plan.events > 0 && (
            <div className="flex flex-col gap-2 landscape:lg:gap-3" data-saver-list="events" data-list-shown={plan.events} data-list-more={totals.events - plan.events}>
              <SectionLabel icon={Calendar} label={t("eventsLabel")} scale={rowScale} />
              <div className="flex flex-col gap-1.5 landscape:lg:gap-2" data-list-visible>
                {upcomingEvents.slice(0, plan.events).map((event) => (
                  <EventRow key={event.id} event={event} when={eventWhen(event)} scale={rowScale} />
                ))}
                {plan.events < totals.events && <SaverMoreLine large={largeDetails} label={moreLabel(totals.events - plan.events)} />}
              </div>
            </div>
          )}

          {/* Upcoming Birthdays */}
          {plan.birthdays > 0 && (
            <div className="flex flex-col gap-2 landscape:lg:gap-3" data-saver-list="birthdays" data-list-shown={plan.birthdays} data-list-more={totals.birthdays - plan.birthdays}>
              <SectionLabel icon={Cake} label={t("birthdaysLabel")} scale={rowScale} />
              <div className="flex flex-col gap-1.5 landscape:lg:gap-2" data-list-visible>
                {upcomingBirthdays.slice(0, plan.birthdays).map((birthday) => (
                  <BirthdayRow key={birthday.id} birthday={birthday} scale={rowScale} />
                ))}
                {plan.birthdays < totals.birthdays && <SaverMoreLine large={largeDetails} label={moreLabel(totals.birthdays - plan.birthdays)} />}
              </div>
            </div>
          )}

          {/* The children's lessons and what to bring (#282). */}
          {showLessons && <ScreensaverLessons large={largeDetails} limit={plan.lessons} onRows={setLessonRows} moreLabel={moreLabel} />}

        </div>
        </div>
        {/* end bottom cluster */}

        {/* Photo indicator - simple counter instead of dots to reduce DOM elements.
            In the bottom corner rather than under the birthdays, where it added
            a line to the stack and made the gap above the clock uneven (#282). */}
        {photoUrls.length > 1 && (
          <span
            className="absolute bottom-4 right-4 text-white/70 text-xs safe-area-inset screensaver-fade-in"
            style={{ animationDelay: "1s", ...burnInStyle }}
            data-testid="screensaver-photo-count"
          >
            {currentPhotoIndex + 1} / {photoUrls.length}
          </span>
        )}
          </>
        )}

        {designed && (
          <DesignedScreensaver items={designed.items} grid={designed.grid} style={burnInStyle} actions={designedActions} />
        )}

        {/* Photo metadata: the Unsplash attribution, and — unless the
            family switched photo information off — the line about the
            photo itself: the sentence saying when and where it was
            taken, and its caption. Either part alone is enough to show
            the line. On a designed screensaver the line is here too,
            until the family places the layout's photoInfo widget; from
            then on only the attribution is here. */}
        {(currentPhotoMetadata?.photographer || overlayPhotoInfo.length > 0) && (
          <div
            className="absolute bottom-4 left-1/2 -translate-x-1/2 screensaver-fade-in"
            style={{ animationDelay: "1s", ...burnInStyle }}
            data-testid="screensaver-photo-info"
          >
            <p className="text-white/30 text-xs text-center">
              {/*
                Unsplash's guidelines require crediting Unsplash as well as the
                photographer, and linking back to their profile. Only the name
                was shown before, and photographerUrl was fetched and then
                dropped. On a kiosk nobody taps a screensaver, so the link is
                there to satisfy the requirement and for anyone who does.
              */}
              {currentPhotoMetadata?.photographer &&
                (currentPhotoMetadata.photographerUrl ? (
                  <a
                    href={currentPhotoMetadata.photographerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-white/60 transition-colors"
                  >
                    {t("photoCreditUnsplash", { photographer: currentPhotoMetadata.photographer })}
                  </a>
                ) : (
                  t("photoCredit", { photographer: currentPhotoMetadata.photographer })
                ))}
              {currentPhotoMetadata?.photographer && overlayPhotoInfo.length > 0 && ` · ${overlayPhotoInfo.join(" · ")}`}
              {!currentPhotoMetadata?.photographer && overlayPhotoInfo.join(" · ")}
            </p>
          </div>
        )}

        {/* Touch hint. Not with a designed layout (it owns the screen), and not with the forecast on: centred at the top, it ran into
            the forecast strip on portrait panels and on 1024px landscape ones. */}
        {!(showForecast && weather) && showBuiltIn && (
        <p
          data-testid="screensaver-touch-hint"
          className="absolute top-2 xl:top-8 left-1/2 w-max max-w-[90vw] -translate-x-1/2 text-white/70 text-sm text-center safe-area-inset screensaver-fade-in"
          style={{ animationDelay: "2s", paddingTop: 'var(--safe-top)', ...burnInStyle }}
        >
          {t("touchHint")}
        </p>
        )}
      </div>
    </ScreensaverDataProvider>
  );
}
