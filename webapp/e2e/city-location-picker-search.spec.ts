import { test, expect } from "@playwright/test";
import { createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import en from "../messages/en.json";
import { CityLocationPicker } from "../src/components/settings/city-location-picker";
import { domRender, type DomRender } from "./helpers/dom-render";

/*
  The city search's spinner (Settings → Weather, and the setup wizard).
  Typing two letters starts a search 300 ms later and shows the spinner;
  deleting back to one letter within those 300 ms cancelled the search, but
  only a finished search ever cleared the spinner, so it went on turning
  beside the field until the next search did.
*/

test.describe("city search spinner", () => {
  let dom: DomRender;
  let searches: string[];
  const realFetch = globalThis.fetch;
  const intlProps: Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> = { locale: "en", messages: en, timeZone: "UTC" };

  test.beforeEach(async () => {
    searches = [];
    dom = await domRender();
    globalThis.fetch = (async (url: string) => {
      searches.push(String(url));
      return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    await dom.render(
      createElement(
        NextIntlClientProvider,
        // Checked without children, which come as the third argument.
        intlProps as ComponentProps<typeof NextIntlClientProvider>,
        createElement(CityLocationPicker, { value: { type: "city", city: "" }, onChange: () => {} }),
      ),
    );
  });

  test.afterEach(() => {
    dom.close();
    globalThis.fetch = realFetch;
  });

  const field = () => dom.document.querySelector<HTMLInputElement>("#city-input")!;
  const spinner = () => dom.document.querySelector("#city-input ~ .animate-spin");

  test("stops once the field is back under two letters, and no search is made", async () => {
    await dom.type(field(), "Be");
    expect(spinner(), "two letters: a search is on its way").not.toBeNull();
    await dom.type(field(), "B");
    await dom.wait(600);
    expect(searches).toEqual([]);
    expect(spinner(), "one letter: nothing is being searched").toBeNull();
  });

  test("turns while a search runs and stops when it has answered", async () => {
    await dom.type(field(), "Berlin");
    expect(spinner()).not.toBeNull();
    await dom.wait(600);
    expect(searches).toEqual(["/api/cities?q=Berlin"]);
    expect(spinner()).toBeNull();
  });
});
