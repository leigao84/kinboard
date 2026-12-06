import next from "eslint-config-next";

// Tiedenwerk ESLint flat config (ESLint 9, Next 16).
// React 19 + React Compiler introduce stricter `react-hooks/*` rules.
// Several existing patterns in this codebase (state updates inside effects,
// memoization across realtime/supabase hooks, etc.) trip these — these are
// real React anti-patterns but predate React 19 and aren't regressions.
// The rule below is still off; turning these rules on one at a time, each
// with its violations fixed, is tracked in issue #713 (static-components,
// refs and preserve-manual-memoization are on now). A rule taken out of this
// list is back at the "error" that eslint-config-next gives it, for the
// JS/TS files that config covers.
//  - set-state-in-effect: 107 in 83 files when counted (December 2026); 17 in
//    12 files now. Most were effects that reset or derive state from props;
//    each fix changes when a component re-renders and wants its own look and
//    its own specs. It is fixed a batch at a time, and every file that is
//    clear is listed in SET_STATE_IN_EFFECT_CLEAN below, where the rule is on,
//    so it stays clear. A later batch adds its files there; once all are
//    listed, the rule comes off the list below and SET_STATE_IN_EFFECT_CLEAN
//    goes.
const REACT_19_TODO_RULES = {
  "react-hooks/set-state-in-effect": "off",
};

// The files clear of react-hooks/set-state-in-effect (#713). A value only the
// browser knows is read with useBrowserValue (hooks/use-browser-value.ts), a
// default pick is derived during render, a form's copy of saved data is a
// useDraft (hooks/use-draft.ts) or is filled once per record during render,
// state reset when a dialog opens or a prop changes is reset during render
// (React's "adjust state when a prop changes": the previous value kept in
// state and compared), and an effect that really works with something
// outside React (a measure-then-fit layout, a camera, a fetch it starts)
// keeps its setState with a per-line disable that says why.
const SET_STATE_IN_EFFECT_CLEAN = [
  "src/app/einkaufen/page.tsx",
  "src/app/home-automation/page.tsx",
  "src/app/pocket-money/page.tsx",
  "src/app/recipes/[id]/edit/page.tsx",
  "src/app/rewards/page.tsx",
  "src/app/schedule/page.tsx",
  "src/app/settings/google/page.tsx",
  "src/app/settings/homeassistant/dashboards/page.tsx",
  "src/app/settings/homeassistant/page.tsx",
  "src/app/settings/homeassistant/rooms/page.tsx",
  "src/app/settings/integrations/page.tsx",
  "src/app/settings/navigation/page.tsx",
  "src/app/settings/news/page.tsx",
  "src/app/settings/notes/page.tsx",
  "src/app/settings/photos/page.tsx",
  "src/app/settings/photos/upload-section.tsx",
  "src/app/settings/schedule/page.tsx",
  "src/app/settings/vehicles/[id]/page.tsx",
  "src/app/settings/videos/page.tsx",
  "src/app/setup/push/page.tsx",
  "src/app/shopping/page.tsx",
  "src/app/stonks/page.tsx",
  "src/app/vehicles/page.tsx",
  "src/components/auth-guard.tsx",
  "src/components/camera-viewer.tsx",
  "src/components/desktop-bridge-provider.tsx",
  "src/components/emoji-picker.tsx",
  "src/components/getting-started-checklist.tsx",
  "src/components/home-assistant/energy-flow.tsx",
  "src/components/home-assistant/ha-dashboard-frame.tsx",
  "src/components/layouts/editor/canvas.tsx",
  "src/components/layouts/editor/inspector.tsx",
  "src/components/layouts/home-widgets/date.tsx",
  "src/components/layouts/home-widgets/family-members.tsx",
  "src/components/layouts/home-widgets/frame.tsx",
  "src/components/layouts/home-widgets/pocket-money.tsx",
  "src/components/location-autocomplete.tsx",
  "src/components/media/browse-sheet.tsx",
  "src/components/motion-provider.tsx",
  "src/components/notifications/arrival-banner.tsx",
  "src/components/pin-guard.tsx",
  "src/components/pocket-money/amount-dialog.tsx",
  "src/components/pocket-money/celebration-overlay.tsx",
  "src/components/pocket-money/goal-add-dialog.tsx",
  "src/components/realtime-status-pill.tsx",
  "src/components/recipe-image-picker.tsx",
  "src/components/screensaver-trivia.tsx",
  "src/components/screensaver.tsx",
  "src/components/settings/city-location-picker.tsx",
  "src/components/settings/creatures-home-settings.tsx",
  "src/components/settings/desktop-app-controls.tsx",
  "src/components/settings/festival-settings.tsx",
  "src/components/settings/legacy-image-notice.tsx",
  "src/components/settings/scheduled-backup-section.tsx",
  "src/components/settings/settings-search.tsx",
  "src/components/settings/weather-effects-settings.tsx",
  "src/components/shopping-install-prompt.tsx",
  "src/components/shopping/barcode-scanner-dialog.tsx",
  "src/components/widgets/media-player-widget.tsx",
  "src/components/widgets/plugin-discover-card.tsx",
  "src/components/widgets/weather-modal.tsx",
  "src/hooks/use-browser-value.ts",
  "src/hooks/use-desktop-notifications.ts",
  "src/hooks/use-draft.ts",
  "src/hooks/use-fit-to-box.ts",
  "src/hooks/use-fit-to-width.ts",
  "src/hooks/use-home-layout.ts",
  "src/hooks/use-idle-timeout.ts",
  "src/hooks/use-kiosk-mode.ts",
  "src/hooks/use-presence.ts",
  "src/hooks/use-pwa.ts",
  "src/hooks/use-theme-settings.ts",
];

const config = [
  ...next,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "prefer-const": "error",
      // Tiedenwerk intentionally uses <img> for many surfaces:
      //  - user-uploaded recipe images, family-member avatars, Immich
      //    screensaver photos — unknown dimensions at write time
      //  - camera-frame URLs that change per-frame
      //  - SVG/animated overlays where next/image's optimizer adds no value
      // Migrating each to <Image> + fill + positioned parent would be a
      // net code-clarity loss for no measurable perf gain on these
      // dynamic surfaces. Leaving on for static branding assets is also
      // not worth the partial-coverage tax.
      "@next/next/no-img-element": "off",
      // Kiosk surfaces must not ask an ARM GPU to composite a blur. globals.css
      // states this policy in four separate comments, and it had drifted anyway:
      // every dialog and sheet carried backdrop-blur-xl, and MobileNav had a
      // backdrop-blur-none override to undo it at one call site (audit KB-29).
      // A comment is not enforcement; this is.
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='className'] Literal[value=/\\b(backdrop-blur|blur-(2xl|3xl))\\b/]",
          message:
            "Blur is banned on kiosk surfaces (ARM GPU cost). Use elev-sm/md/lg for depth and an opaque background. See globals.css.",
        },
        {
          selector: "JSXAttribute[name.name='className'] TemplateElement[value.raw=/\\b(backdrop-blur|blur-(2xl|3xl))\\b/]",
          message:
            "Blur is banned on kiosk surfaces (ARM GPU cost). Use elev-sm/md/lg for depth and an opaque background. See globals.css.",
        },
        // A near-opaque surface (90-99%) is the fingerprint of a blur that was
        // removed while its alpha was left behind. bg-background/98 with no
        // backdrop-blur is worse than either: the page bleeds through every
        // modal as a sharp, undiffused ghost instead of frosted glass. This
        // shipped in 1.7.0-rc.1 and hit every dialog and sheet in the app.
        // Either commit to opaque, or pick an alpha low enough to read as
        // deliberate. Nothing in 90-99.
        {
          selector:
            "JSXAttribute[name.name='className'] Literal[value=/\\bbg-(background|card|popover)\\/9[0-9]\\b/]",
          message:
            "Near-opaque surface (bg-*/90-99). Blur is banned, so alpha here renders as an undiffused ghost of the page. Use a fully opaque background.",
        },
        {
          selector:
            "JSXAttribute[name.name='className'] TemplateElement[value.raw=/\\bbg-(background|card|popover)\\/9[0-9]\\b/]",
          message:
            "Near-opaque surface (bg-*/90-99). Blur is banned, so alpha here renders as an undiffused ghost of the page. Use a fully opaque background.",
        },
        // One elevation API. Tailwind's shadow-* draws a hard black shadow;
        // .elev-* is tinted by the active neutral palette via --shadow-rgb.
        // Both existed side by side for the same job (audit KB-28). Colour-
        // bearing shadows (shadow-black/20, shadow-[0_0_...]) are unaffected.
        {
          selector: "JSXAttribute[name.name='className'] Literal[value=/(^|\\s)shadow-(sm|md|lg|xl|2xl)(\\s|$)/]",
          message:
            "Use elev-sm/md/lg instead of shadow-*: they follow the palette's shadow tint (--shadow-rgb). See globals.css.",
        },
        {
          selector: "JSXAttribute[name.name='className'] TemplateElement[value.raw=/(^|\\s)shadow-(sm|md|lg|xl|2xl)(\\s|$)/]",
          message:
            "Use elev-sm/md/lg instead of shadow-*: they follow the palette's shadow tint (--shadow-rgb). See globals.css.",
        },
      ],
      ...REACT_19_TODO_RULES,
    },
  },
  {
    files: SET_STATE_IN_EFFECT_CLEAN,
    rules: { "react-hooks/set-state-in-effect": "error" },
  },
  // Browser code runs on plain-http LAN addresses (http://192.168.…), the way
  // most households reach Tiedenwerk. There, APIs that need a secure context
  // are simply missing: a bare call throws, and the button that made it does
  // nothing at all, with no message. It shipped in the setup wizard, then in
  // five copy buttons and the countdown widget (#668). The helpers work on
  // both: safeRandomUUID (lib/uuid.ts), copyText (lib/clipboard.ts).
  {
    files: ["src/components/**/*.{ts,tsx}", "src/hooks/**/*.{ts,tsx}", "src/app/**/*.tsx"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "crypto",
          property: "randomUUID",
          message:
            "crypto.randomUUID is missing on a plain-http LAN address and throws. Use safeRandomUUID from @/lib/uuid.",
        },
        {
          object: "navigator",
          property: "clipboard",
          message:
            "navigator.clipboard is missing on a plain-http LAN address and throws. Use copyText from @/lib/clipboard, which falls back and says whether it copied.",
        },
      ],
    },
  },
  // Unused bindings: an unused import or variable is usually dead code or a
  // forgotten use. A leading underscore marks one that is unused on purpose
  // (a positional argument, a destructured rest, an ignored catch).
  {
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
];

export default config;
