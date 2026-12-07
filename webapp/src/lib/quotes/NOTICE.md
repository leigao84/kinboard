# Famous-quotes banks — source and licence

This folder holds one bank per language the app speaks, 2,000 quotes
each, all from **Wikiquote**, © its contributors and licensed under
**CC BY-SA 4.0** (<https://creativecommons.org/licenses/by-sa/4.0/>):

- `bank.json` — English, from the English Wikiquote, <https://en.wikiquote.org>
- `bank.de.json` — German, from the German Wikiquote, <https://de.wikiquote.org>
- `bank.fr.json` — French, from the French Wikiquote, <https://fr.wikiquote.org>
- `bank.zh.json` — Chinese, from the Chinese Wikiquote, <https://zh.wikiquote.org>

Each bank lives in exactly one copy, here. The screensaver's quotes
card reads the banks through the registry in `banks.ts` in this
folder, which serves the bank for the family's quotes language
(Settings -> Screensaver): an explicit choice wins, Automatic follows
the board's language, and a language with no bank gets the English
quotes. Every language the app speaks has a bank.

## How the banks are curated

The banks are a selection, not a scrape of the whole editions — a
quote is packed only when all of these hold:

- **Its author's page is on an allowlist** (`scripts/quotes-allowlist.json`).
  The list is seeded from each edition's own Quote-of-the-Day
  archives — the authors the edition's editors chose to feature —
  plus a small set of canonical additions, minus an editorial drop
  list (dictators and practitioners of political violence, modern
  partisan politicians, entertainers whose notability is not their
  words, fringe figures). Proverb-collection pages are the one
  standing exception to person pages, plus the classical text page of
  the *Art of War*, whose author of record is the person Sun Tzu —
  the Chinese edition has no person page for him.
- **It stands in a quotes section**: Disputed, Misattributed,
  Attributed and "quotes about" sections, and the editions' other
  non-quote sections, never contribute.
- **It is 10–140 characters** — long enough to say something, short
  enough for a wall — and in the bank's language (a stopword check
  keeps the original-language strays the editions keep on person
  pages out of the English, German and French banks).
- **It passes the wall-safety passes** (`scripts/quotes-blocklist.json`):
  a per-language blocklist drops lines carrying slurs, swearing, or
  lines about an ethnic or religious group — the allowlist judges
  authors, not lines, and the right author can still say the wrong
  thing — a manual exclude list drops specific lines a word list
  cannot judge, and a shape filter drops entries that are not quotes
  at all (source lines, editor's notes, title-only lines,
  bracketed-ellipsis fragments, page-reference tails, unclosed
  quotations, markdown or empty-parenthesis residue, and lines under
  a few words). A spec pins both passes
  against the shipped banks.
- **Its attribution travels separately**: the author is the page's
  title, never part of the quote text. A work is attached only when
  the page states it plainly — a work subsection's heading, the
  French edition's citation-source parameter, the Chinese edition's
  source lines — so work attribution is best-effort, never guessed.

The Chinese bank is packed in **Simplified Chinese**: the dump mixes
both scripts (about 48% Traditional by distinguishing characters), so
the builder converts text, authors and works with OpenCC (t2s).

Selection is deterministic: authors in name order, at most 40 quotes
per author (the shortest first — the wall favours the punchy),
round-robin across authors up to 2,000 quotes per bank.

## Packed shape and regeneration

Each bank is `{"quotes": [[quote, author], [quote, author, work],
...]}`. Regenerate all four with `scripts/build-quotes-bank.py`,
which reads the four Wikiquote dumps from
<https://dumps.wikimedia.org/> (`<lang>wikiquote/latest/`); the banks
shipped here come from the snapshots of 1–2 December 2026. A rerun
against the same dumps reproduces the banks byte for byte.

## Licence

These adaptations are licensed under **CC BY-SA 4.0**, like their
source. They are data files shipped alongside the AGPL-3.0 code, not
part of it, and carry their own licence. Attribution: Wikiquote
contributors, at the edition each bank came from. The place that
shows the quotes credits the source.
