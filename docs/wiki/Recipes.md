# Recipes & meal planning

Two related surfaces:

- **`/recipes`** — the family's cookbook
- **`/meals`** — a weekly meal-plan board

Tightly integrated: you plan a recipe (or just a name) for a day and meal, and put the week's ingredients on the shopping list in one go.

| Recipe library | Meal-plan board |
|---|---|
| ![/recipes — tile grid of saved recipes](images/recipes-library.png) | ![/meals — the week's meal-plan board](images/meals-week-board.png) |

## Recipes

### Adding a recipe

Four paths:

1. **Manual entry** (`/recipes/new`)
   - Title, image, servings, total time, difficulty
   - Ingredients (free-form list with quantity + unit + name)
   - Instructions (numbered steps; markdown supported)
   - Tags (multi-select; auto-suggests existing tags)
   - Source URL (optional; links back if imported)

2. **Recipe image picker** in the new-recipe form (Search / Upload / Camera tabs):
   - **Search** — searches a recipe-image API for "recipe + your title" to auto-pick a hero photo
   - **Upload** — drag-drop or file-pick from disk; cropped server-side
   - **Camera** — uses the device camera to snap a photo of a paper recipe / cookbook page

3. **Chefkoch.de search & import** (`/recipes/search`) — searches the [Chefkoch.de](https://www.chefkoch.de/) recipe database (Germany's largest recipe site, ~340k recipes) by keyword and one-tap-imports the chosen result with title, ingredients, instructions, hero image, prep time, and source URL. Best path for German-language recipes.

4. **Import from any recipe URL (schema.org)** — paste a URL into the import dialog. Tiedenwerk fetches the page, parses the embedded [schema.org/Recipe](https://schema.org/Recipe) JSON-LD, and creates a recipe entry from it. Works on any site that publishes structured recipe data: NYT Cooking, Serious Eats, Allrecipes, BBC Good Food, food blogs running standard recipe plugins, etc. Falls back gracefully if a site doesn't publish structured data — you get an error and can fall back to manual entry.

   Both import paths preserve the source URL on the recipe so you can jump back to the original later.

### Browsing recipes

`/recipes` is the cookbook view. Tile grid sorted by most-recent. Filter chips at the top:

- All / Favorites
- Per tag (vegetarian, quick, dessert, etc.)
- Search box: matches title, description, tags and ingredients. Recipes that only have your word among the ingredients come after those named for it

Tap a tile → the recipe detail page (`/recipes/[id]`).

### Recipe detail

Full ingredients list, full instructions (numbered, large readable type for kitchen-wall use), serving-size adjuster (auto-scales quantities), prep time. Quick actions:

- ⭐ Mark favorite
- 🛒 Add ingredients to shopping list
- 📋 Add to meal plan
- ✏️ Edit
- 🗑 Delete

The "Add to shopping list" pre-fills quantities by current serving size, so doubling the recipe doubles the list items. Deleting a recipe or a meal-plan entry shows an "Undo" toast that restores it exactly as it was.

### Cooking mode

**Cook** shows ingredients and steps in large type and keeps the screen on. Where a step names a time ("simmer for 20 to 25 minutes"), a button below it starts a timer: of a range the shorter time, so you look in time. The button then counts down and ✕ stops it. It is an ordinary [timer](Timers), named after the step and the recipe, so it also shows on Home and rings on your wall screens. Times are read in German, English, French and Chinese.

### Editing together

Two people can edit the same recipe. A save writes only what you changed, so an ingredient somebody added on another device in the meantime stays. If both of you changed the same line, field or the steps, nothing is saved yet: the page shows the other version and you choose which one to keep.

### Tags

Each recipe can have multiple tags. Tiedenwerk's catalog suggests common ones (`schnell`, `vegetarisch`, `kinderfreundlich`, etc.) but tags are free-form. Tag a recipe `meal-prep` and you can quick-filter to it later.

## Meal planning

`/meals` shows one week. On a tablet, a computer or the wall screen it is a grid: rows are the meals (breakfast, lunch, dinner, snack), columns the days, today highlighted. On a phone it is a list of days that opens on today. ‹ and › turn the week (a swipe does too), and "This week" brings you back. A wall screen in portrait shows the grid large enough to read across the kitchen, names of the people a meal is for included.

### Planning a meal

Tap **+** in a slot, the **+** of a day, or the round button on a phone. One sheet opens: pick the meal (breakfast is one tap), the day, the servings and who it is for, then search your recipes or just type a name ("Pizza bestellen", "Reste", "Lena: Schulessen") and press **Plan**. A meal with just a name works the same way as a recipe meal, only without ingredients.

**For whom** defaults to everyone. Pick single people for meals that differ, such as a lunch at school or the office: the card shows their colour dots, and the list and the wall show their names. The servings follow the number of people unless you change them.

### Copying a week

**⋯ → Copy the week before** takes the meals of the week before the one on screen and plans each on the same weekday, with its servings, people and note. Slots that already have a meal stay as they are, so you can plan the special days first. **Undo** in the message takes the copied meals back out.

### A planned meal

Tap a meal to open it in the same sheet. You can change the dish, the day, the meal, the servings, the people and a note, start **Cook** (the recipe opens in cooking mode at the planned servings), put its ingredients on the shopping list, move it to tomorrow, or delete it (with Undo). The ingredients are shown scaled to the planned servings. On a computer each card also has a small menu with the same actions, and meals can be dragged to another slot or day.

### Shopping for the week

**Shop** in the header lists the week's planned recipes with tick boxes. Meals from today on are ticked; past days and recipes without ingredients start unticked, and you can still tick them. The ingredients are added at each meal's planned servings, added up across the week and rounded once for buying, and merged with what is already on the list. The message afterwards says how many items were added, or that nothing was.

Empty slots show a subtle hint ("Pizza?") to spark ideas, and an empty week suggests a few of your recipes.

## Free-form vs. recipe-linked entries

A meal can be:

- A **recipe** (shows the recipe name, time and servings; opening it shows the scaled ingredients)
- **Just a name** ("Pizza takeaway", "Leftovers"), shown in italics. It has no ingredients, so it adds nothing to the shopping list. "Choose a recipe" in its sheet links it to one later.

## Persistence

- Recipes live in `public.recipes` + `recipe_ingredients` + `recipe_tags`
- Meal plans live in `public.meal_plans` (one per family) + `meal_plan_entries` (one per cell)
- Real-time sync — adding a recipe on a phone shows up on the kitchen wall instantly

## Patterns that work well

- **Sunday planning ritual**: open `/meals`, plan the week, press **Shop** → done
- **Kid-friendly menu picker**: filter recipes by tag `kinderfreundlich`, let the kids pick which meal to plan
- **"What can I make with what's in the fridge"**: search recipes by ingredient (in the cookbook search), pick one
- **Photographing handwritten recipes**: in `/recipes/new`, use the Camera tab to snap the recipe card — it's stored as the recipe's image; there's no text extraction from it, so ingredients still need typing in

## What's not supported

- **OCR / auto-extracting ingredients from a photo** — manual entry only
- **Nutritional info** — no calorie / macro tracking
- **External recipe APIs** beyond Chefkoch + schema.org URL import (no Spoonacular / Edamam / etc. integration yet)
- **Per-person dietary preferences** (vegetarian, gluten-free) — handled via tags, not a structured filter
- **Bulk import from another cookbook app** — manual recipe re-entry

## Related

- [Shopping](Shopping) — the list that meal-plan-generated ingredients land in
- [Dashboard](Dashboard) — meal-plan widget shows today's planned meals
