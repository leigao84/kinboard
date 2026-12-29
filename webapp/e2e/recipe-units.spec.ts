import { expect, test } from "@playwright/test";
import { createElement, type ComponentProps } from "react";
import { NextIntlClientProvider } from "next-intl";
import en from "../messages/en.json";
import de from "../messages/de.json";
import type { RecipeIngredient } from "../src/types/database";
import { domRender } from "./helpers/dom-render";

/** Units are stored as German labels; a recipe shows them in the family's language, counted. */
test("a recipe's units are in the family's language", async () => {
  const dom = await domRender();
  try {
    const { RecipeIngredientList } = require("../src/components/recipes/recipe-ingredient-list") as typeof import("../src/components/recipes/recipe-ingredient-list");
    const line = (id: string, quantity: number | null, unit: string | null) => ({ id, name: id, quantity, unit, notes: null, group_name: null }) as RecipeIngredient;
    const ingredients = [line("oil", 2, "EL"), line("garlic", 1, "Zehe"), line("beans", 2, "Dosen"), line("salt", null, "Prise"), line("wood", 1, "Kiste"), line("flour", 250, "g")];
    const amounts = async (locale: string, messages: typeof en) => {
      await dom.render(
        createElement(
          NextIntlClientProvider,
          { locale, messages, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>,
          createElement(RecipeIngredientList, { ingredients, factor: 2, locale }),
        ),
      );
      return Array.from(dom.document.querySelectorAll("li > span:first-child")).map((el) => el.textContent);
    };
    expect(await amounts("en", en)).toEqual(["4 tbsp", "2 cloves", "4 cans", "pinch", "2 Kiste", "500 g"]);
    expect(await amounts("de", de as unknown as typeof en)).toEqual(["4 EL", "2 Zehen", "4 Dosen", "Prise", "2 Kiste", "500 g"]);
  } finally {
    dom.close();
  }
});
