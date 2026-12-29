import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { QueryClient, QueryClientProvider, environmentManager } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { useFamilyStore } from "../src/stores/family-store";
import type { Family } from "../src/types/database";
import { domRender, type DomRender } from "./helpers/dom-render";
import { freshModules } from "./helpers/fresh-modules";

/**
 * The holiday rules of the family's country, loaded when a screen needs them
 * (hooks/use-holiday-rules.ts): never another country's days in between, no
 * school day claimed before they are known, and a second try after a failure.
 */
const FAMILY = "fam-holiday-rules";
/** The files' answers, held back until the test lets them through. */
let answers: Record<string, { give(): void; fail(): void }>;
let dom: DomRender;
let client: QueryClient;
let oldModules: () => void;
let hooks: {
  useHolidayRules: typeof import("../src/hooks/use-holiday-rules").useHolidayRules;
  useSchoolBreaks: typeof import("../src/hooks/use-school-days").useSchoolBreaks;
};
const realFetch = globalThis.fetch;

test.beforeEach(async () => {
  answers = {};
  useFamilyStore.setState({ family: { id: FAMILY, name: "Test" } as Family });
  globalThis.fetch = (async () => new Response("[]", { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
  dom = await domRender();
  environmentManager.setIsServer(() => false);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  // Nothing loaded yet: an earlier spec in this worker may have loaded every country.
  oldModules = freshModules(/holidays-not-loaded|\/src\/(hooks|lib\/holidays)\/|\/src\/lib\/(on-demand|school-day|holiday-entries)/);
  const { COUNTRY_FILES } = require("../src/lib/holidays/country-files") as typeof import("../src/lib/holidays/country-files");
  for (const country of ["DE", "AT"]) {
    (COUNTRY_FILES as Record<string, () => Promise<unknown>>)[country] = () =>
      new Promise((resolve, reject) => {
        answers[country] = {
          give: () => resolve(require(`../src/lib/holidays/data/countries/${country}.json`)),
          fail: () => reject(new Error("offline")),
        };
      });
  }
  hooks = {
    ...(require("../src/hooks/use-holiday-rules") as typeof import("../src/hooks/use-holiday-rules")),
    ...(require("../src/hooks/use-school-days") as typeof import("../src/hooks/use-school-days")),
  };
});

test.afterEach(async () => {
  await dom.render(null);
  dom.close();
  oldModules();
  client.clear();
  environmentManager.setIsServer(() => typeof window === "undefined" || "Deno" in globalThis);
  globalThis.fetch = realFetch;
  useFamilyStore.setState({ family: null });
});

const text = () => dom.document.body.textContent;
/** Waits for the text; what was there instead, when it does not come. */
const says = async (wanted: string) => {
  for (let i = 0; i < 100 && text() !== wanted; i++) await dom.wait(20);
  expect(text()).toBe(wanted);
};
/** Waits until the country's file is asked for. */
const askedFor = async (country: string) => {
  for (let i = 0; i < 100 && !answers[country]; i++) await dom.wait(20);
  return answers[country];
};

function Rules({ region }: { region: string | null }) {
  const { ready, isLoading, isError } = hooks.useHolidayRules(region);
  return createElement("p", null, `${ready ?? "none"} ${isLoading ? "loading" : isError ? "failed" : "still"}`);
}

test("the region is ready with its country's rules; a new country's waits for its own", async () => {
  await dom.render(createElement(Rules, { region: null }));
  expect(text()).toBe("none still");
  await dom.render(createElement(Rules, { region: "DE-NI" }));
  expect(text()).toBe("none loading");
  (await askedFor("DE")).give();
  await says("DE-NI still");
  // Another state of the same country: at once.
  await dom.render(createElement(Rules, { region: "DE-BY" }));
  expect(text()).toBe("DE-BY still");
  await dom.render(createElement(Rules, { region: "AT-9" }));
  expect(text()).toBe("none loading");
  (await askedFor("AT")).give();
  await says("AT-9 still");
  expect(Object.keys(answers).sort()).toEqual(["AT", "DE"]);
});

test("without a network it says so, and the rules come when the network is back", async () => {
  await dom.render(createElement(Rules, { region: "DE-NI" }));
  (await askedFor("DE")).fail();
  await says("none failed");
  delete answers.DE;
  dom.window.dispatchEvent(new dom.window.Event("online"));
  (await askedFor("DE")).give();
  await says("DE-NI still");
});

test("no day is called a school day before the country's rules are known", async () => {
  client.setQueryData(["settings", FAMILY, "holiday_region"], { code: "DE-NI", chosen: true });
  function Breaks() {
    const { breaks, isLoading, unread, failed } = hooks.useSchoolBreaks("2026-12-24", "2026-12-27");
    return createElement("p", null, `${breaks.map((b) => b.startsOn).join()} ${isLoading} ${unread} ${failed}`);
  }
  const app = createElement(
    QueryClientProvider,
    { client },
    createElement(NextIntlClientProvider, { locale: "de", messages: require("../messages/de.json"), timeZone: "Europe/Berlin" } as never, createElement(Breaks)),
  );
  await dom.render(app);
  await says(" true true false");
  (await askedFor("DE")).fail();
  await says(" false true true");
  delete answers.DE;
  dom.window.dispatchEvent(new dom.window.Event("online"));
  (await askedFor("DE")).give();
  await says("2026-12-25,2026-12-26 false false false");
});

test("the calendar and the settings say that the holidays are missing, until they are there", async () => {
  const { HolidaysNotLoaded } = require("../src/components/holidays-not-loaded") as typeof import("../src/components/holidays-not-loaded");
  const note = (region: string | null) =>
    createElement(NextIntlClientProvider, { locale: "de", messages: require("../messages/de.json"), timeZone: "Europe/Berlin" } as never, createElement(HolidaysNotLoaded, { region }));
  await dom.render(note("DE-NI"));
  const file = await askedFor("DE");
  expect(text()).toBe("");
  file.fail();
  await says("Die Feiertage konnten nicht geladen werden. Es wird gleich noch einmal versucht.");
  // Switched off in the calendar, there is nothing to miss.
  await dom.render(note(null));
  expect(text()).toBe("");
  delete answers.DE;
  await dom.render(note("DE-NI"));
  await says("Die Feiertage konnten nicht geladen werden. Es wird gleich noch einmal versucht.");
  (await askedFor("DE")).give();
  await says("");
});
