#!/usr/bin/env python3
"""Build the packed famous-quotes banks from the four Wikiquote dumps.

Source (all four editions, CC BY-SA 4.0 — see NOTICE.md beside the banks):

    https://dumps.wikimedia.org/<lang>wikiquote/latest/
        <lang>wikiquote-latest-pages-articles.xml.bz2

Dumps used for the shipped banks: the "latest" snapshots of 1–2 Dec 2026.

Curation (the substance of these banks — see the investigation notes):

* ALLOWLIST, never a denylist: a page contributes quotes only when its
  (redirect-resolved) title is in scripts/quotes-allowlist.json. The list is
  seeded from each edition's Quote-of-the-Day archives — the authors the
  edition's own editors chose to feature — plus a small set of canonical
  additions, minus an editorial drop list (dictators and practitioners of
  political violence, modern partisan politicians, entertainers whose
  notability is not their words, fringe figures). Proverb-collection pages
  and the classical text page of the Art of War (whose author of record is
  the person Sun Tzu; no person page exists in the zh edition) are the only
  non-person exceptions.
* Section rules per edition drop Disputed / Misattributed / Attributed /
  "quotes about" material and other non-quote sections.
* Length window 10–140 characters; the attribution is the page title, split
  off the quote text; a work is attached only when the page structure states
  it plainly (a work subsection heading, or fr's {{réf}} source parameter).
* A stopword language check keeps other languages' originals out of the
  en/de/fr banks; zh additionally requires a CJK majority.
* zh is packed in Simplified Chinese (OpenCC t2s over text, author and
  work) — the zh dump mixes both scripts (~48% Traditional by
  distinguishing characters) and the household reads Simplified.
* Selection is deterministic: authors sorted by name, at most 40 quotes
  per author (shortest first — the wall favours the punchy), round-robin
  across authors up to the target bank size.

Usage:

    pip install opencc-python-reimplemented   # zh conversion pass
    python3 scripts/build-quotes-bank.py --dump-dir /path/to/dumps

--dump-dir must hold <lang>wikiquote-latest-pages-articles.xml.bz2 (or
<lang>.xml.bz2). Output defaults to src/lib/quotes/ beside this script's
webapp root. Re-running with the same dumps regenerates the banks
byte-for-byte.
"""

import argparse
import bz2
import html
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

NS = {"mw": "http://www.mediawiki.org/xml/export-0.11/"}
TARGET = 2000
PER_AUTHOR_CAP = 40
MIN_LEN, MAX_LEN = 10, 140

# --------------------------------------------------------------------------
# shared text cleaning

REF_RE = re.compile(r"<ref[^>]*>.*?</ref>|<ref[^>]*/>", re.S)
COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
TAG_RE = re.compile(r"<[^>]+>")
LINK_RE = re.compile(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]")
HEADING_RE = re.compile(r"^(=+)\s*(.*?)\s*\1\s*$")

QUOTE_PAIRS = [
    ('"', '"'), ("“", "”"), ("„", "“"), ("«", "»"), ("»", "«"),
    ("'", "'"), ("‘", "’"), ("‚", "‘"), ("「", "」"), ("『", "』"),
]


def strip_templates(text):
    out, depth, i = [], 0, 0
    while i < len(text):
        if text.startswith("{{", i):
            depth += 1
            i += 2
        elif text.startswith("}}", i) and depth:
            depth -= 1
            i += 2
        else:
            if depth == 0:
                out.append(text[i])
            i += 1
    return "".join(out)


def clean_text(text):
    text = REF_RE.sub(" ", text)
    text = COMMENT_RE.sub(" ", text)
    text = strip_templates(text)
    text = LINK_RE.sub(r"\1", text)
    text = TAG_RE.sub(" ", text)
    text = html.unescape(text)
    text = text.replace("'''", "").replace("''", "")
    text = re.sub(r"\s+", " ", text).strip()
    return text


def unquote(text):
    text = text.strip()
    changed = True
    while changed and len(text) >= 2:
        changed = False
        for open_q, close_q in QUOTE_PAIRS:
            if text.startswith(open_q) and text.endswith(close_q):
                text = text[1:-1].strip()
                changed = True
                break
    return text


def norm_key(text):
    return "".join(ch for ch in text.lower() if ch.isalnum())


STOPWORDS = {
    "en": set("the of and to in is you that it he was for on are as with his they i at be this have from or one had by but not what all were we when your can said there use an each which she do how their if will".split()),
    "de": set("der die das und ist ich nicht es von zu den mit sich des auf für im ein eine als auch an werden aus er hat dass sie nach wird bei einer um am sind noch wie einem über einen so zum haben nur oder aber vor bis mehr durch man sein war".split()),
    "fr": set("le la les de des du un une et est il ils elle nous vous ce cette qui que dans sur pour pas plus par au aux en se son sa ses mon ma mes ton être avoir fait comme mais ou où donc alors si ne je tu on y à".split()),
}
WORD_RE = re.compile(r"[a-zà-ÿ]+")


def language_ok(lang, text):
    if lang == "zh":
        cjk = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")
        kana = sum(1 for ch in text if "\u3040" <= ch <= "\u30ff")
        hangul = sum(1 for ch in text if "\uac00" <= ch <= "\ud7a3")
        letters = sum(1 for ch in text if ch.isalpha())
        return cjk >= 6 and kana == 0 and hangul == 0 and letters and cjk / letters >= 0.8
    words = WORD_RE.findall(text.lower())
    if not words:
        return False
    scores = {code: sum(1 for w in words if w in stops) for code, stops in STOPWORDS.items()}
    own = scores[lang]
    return own >= 1 and all(own >= s for code, s in scores.items() if code != lang)


def plausible(text):
    if not (MIN_LEN <= len(text) <= MAX_LEN):
        return False
    if any(junk in text for junk in ("http", "www.", "{{", "[[", "ISBN", "File:", "Image:")):
        return False
    return True


# --------------------------------------------------------------------------
# dump access: pass A resolves allowlist redirects, pass B extracts

def iter_pages(dump_path):
    with bz2.open(dump_path, "rb") as fh:
        for _event, elem in ET.iterparse(fh, events=("end",)):
            if elem.tag.endswith("}page"):
                title_el = elem.find("mw:title", NS)
                ns_el = elem.find("mw:ns", NS)
                text_el = elem.find("mw:revision/mw:text", NS)
                redirect_el = elem.find("mw:redirect", NS)
                if title_el is not None and ns_el is not None and ns_el.text == "0":
                    yield (
                        title_el.text or "",
                        (text_el.text or "") if text_el is not None else "",
                        (redirect_el.get("title") if redirect_el is not None else None),
                    )
                elem.clear()


def resolve_allowlist(dump_path, names):
    wanted = set(names)
    redirects = {}
    for title, _text, redirect in iter_pages(dump_path):
        if redirect and title in wanted:
            redirects[title] = redirect
    resolved = set()
    for name in names:
        seen, cur = set(), name
        while cur in redirects and cur not in seen:
            seen.add(cur)
            cur = redirects[cur]
        resolved.add(cur)
    return resolved


def collect_pages(dump_path, titles):
    pages = {}
    for title, text, redirect in iter_pages(dump_path):
        if not redirect and title in titles:
            pages[title] = text
    return pages


# --------------------------------------------------------------------------
# heading machinery

def heading_stack(lines):
    """Yield (index, stack) where stack is [(level, text), ...] in force."""
    stack = []
    for i, line in enumerate(lines):
        m = HEADING_RE.match(line)
        if m:
            level, text = len(m.group(1)), m.group(2).strip()
            stack = [(lv, tx) for lv, tx in stack if lv < level] + [(level, text)]
        yield i, list(stack)


GENRE_STOPS = {
    "en": re.compile(r"letters|speeches|interviews|essays|poems|poetry|writings|diaries|conversations|lectures|sermons|fragments|sourced|miscellaneous", re.I),
    "de": re.compile(r"gedichte|briefe|tagebücher|reden|essays|dramen|romane|aphorismen|fragmente|gespräche|schriften|übersetzungen|erzählungen|märchen|lieder", re.I),
    "fr": re.compile(r"biographie|bibliographie|œuvres|chronologie|filmographie|discographie|distinctions|honneurs|carrière|références|notes|annexes|voir aussi|liens", re.I),
}
DECADE_RE = re.compile(r"^\d{3,4}s?$|^\d{4}[-–—]")
YEAR_TAIL_RE = re.compile(r"\s*\((?:c\.\s*)?\d{3,4}(?:\s*[–—/-]\s*\d{2,4})?\)\s*$")
WORK_PART_RE = re.compile(r"^(vers|zeile|seite|kapitel|strophe|chapter|verse|page|line|act|scene)\b", re.I)


def work_from_heading(lang, text):
    text = clean_text(text)
    text = YEAR_TAIL_RE.sub("", text).strip()
    text = re.sub(r",?\s*\d{4}$", "", text).strip()
    if not text or len(text) > 60 or DECADE_RE.match(text) or GENRE_STOPS[lang].search(text):
        return None
    if WORK_PART_RE.match(text):
        return None
    return text


# --------------------------------------------------------------------------
# per-edition extraction: yields (quote, work|None)

EN_EXCLUDE = re.compile(r"disputed|misattributed|attributed|quotes about|unsourced|external links|see also|references|sources|bibliography|notes", re.I)


def extract_en(wikitext):
    lines = wikitext.split("\n")
    work = None
    in_quotes = False
    for i, stack in heading_stack(lines):
        line = lines[i]
        if HEADING_RE.match(line):
            l2 = next((tx for lv, tx in stack if lv == 2), "")
            in_quotes = l2.strip().lower() == "quotes"
            deepest = stack[-1] if stack else (0, "")
            work = work_from_heading("en", deepest[1]) if deepest[0] >= 3 else None
            continue
        if not in_quotes or any(EN_EXCLUDE.search(tx) for _lv, tx in stack):
            continue
        if not line.startswith("*") or line.startswith("**"):
            continue
        raw = line.lstrip("*").strip()
        if raw.lower().startswith(("file:", "image:")):
            continue
        text = unquote(clean_text(raw))
        if plausible(text):
            yield text, work


DE_EXCLUDE = re.compile(r"zugeschrieben|fälschlich|unecht|über |bezug auf|weblinks|literatur|siehe auch|einzelnachweise|quellen$|quellenverzeichnis|biografie", re.I)
DE_SPAN = re.compile(r"[\"„“»](.+?)[\"“”«]", re.S)
DE_SPAN_GREEDY = re.compile(r"[\"„“»](.+)[\"“”«]", re.S)
DE_TAIL_WORK = re.compile(r"''(.+?)''")


def de_span(raw):
    """First quoted span; nested »…« quotations can end it mid-sentence, so
    retry greedily when the first span does not end a sentence."""
    m = DE_SPAN.search(raw)
    if not m:
        return None, 0
    text = m.group(1)
    if not text.rstrip() or text.rstrip()[-1] not in ".!?…":
        g = DE_SPAN_GREEDY.search(raw)
        if g and len(g.group(1)) > len(text) and g.group(1).rstrip()[-1:] in ".!?…":
            return g.group(1), g.end()
    return text, m.end()
# Editions differ by author page: some gather quotes under an explicit L2
# quotes section, others (Goethe is the type case) have no such section at
# all — the page is organised by work under the author's name heading, and
# only the trailing about/disputed/source sections are not his words.
DE_INCLUDE_L2 = {"Zitate", "Überprüft", "Zitate mit Quellenangabe", "Zitate mit Quellenangaben"}


def extract_de(wikitext):
    lines = wikitext.split("\n")
    stacks = [stack for _i, stack in heading_stack(lines)]
    has_include = any(
        tx.strip() in DE_INCLUDE_L2 for stack in stacks for lv, tx in stack if lv == 2
    )
    work = None
    for i, stack in enumerate(stacks):
        line = lines[i]
        if HEADING_RE.match(line):
            works = [tx for lv, tx in stack if lv >= 4]
            work = work_from_heading("de", works[0]) if works else None
            continue
        if any(DE_EXCLUDE.search(tx) for _lv, tx in stack):
            continue
        if has_include:
            l2 = next((tx for lv, tx in stack if lv == 2), "")
            if l2.strip() not in DE_INCLUDE_L2:
                continue
        if not line.startswith("*") or line.startswith("**"):
            continue
        raw = line.lstrip("*").strip()
        text, span_end = de_span(raw)
        if text is not None:
            w = work
            if w is None:
                tail = DE_TAIL_WORK.search(raw[span_end:])
                if tail:
                    w = work_from_heading("de", tail.group(1))
        else:
            text, w = raw, work
        text = unquote(clean_text(text.replace("//", " ")))
        if plausible(text):
            yield text, w


FR_EXCLUDE = re.compile(r"citations sur |bibliographie|voir aussi|liens externes|notes et références|annexes|sources|références", re.I)
CITATION_RE = re.compile(r"\{\{[Cc]itation\b")


def split_template(text, start):
    """Return (inner, end_index) for the template whose {{ is at start."""
    depth, i = 0, start
    while i < len(text) - 1:
        two = text[i:i + 2]
        if two == "{{":
            depth += 1
            i += 2
        elif two == "}}":
            depth -= 1
            i += 2
            if depth == 0:
                return text[start + 2:i - 2], i
        else:
            i += 1
    return None, start


def template_params(inner):
    parts, depth, cur, i = [], 0, [], 0
    while i < len(inner):
        two = inner[i:i + 2]
        if two in ("{{", "[["):
            depth += 1
            cur.append(two)
            i += 2
        elif two in ("}}", "]]"):
            depth -= 1
            cur.append(two)
            i += 2
        elif inner[i] == "|" and depth == 0:
            parts.append("".join(cur))
            cur = []
            i += 1
        else:
            cur.append(inner[i])
            i += 1
    parts.append("".join(cur))
    params, positional = {}, []
    for part in parts[1:]:
        if "=" in part:
            key, value = part.split("=", 1)
            params[key.strip().lower()] = value.strip()
        else:
            positional.append(part.strip())
    return params, positional


def extract_fr(wikitext):
    lines = wikitext.split("\n")
    work_by_line = {}
    work = None
    excluded = False
    for i, stack in heading_stack(lines):
        if HEADING_RE.match(lines[i]):
            deepest = stack[-1] if stack else (0, "")
            candidate = work_from_heading("fr", deepest[1]) if deepest[0] >= 2 else None
            low = deepest[1].lower()
            work = None if ("citation" in low or candidate is None) else candidate
            excluded = any(FR_EXCLUDE.search(tx) for _lv, tx in stack)
        work_by_line[i] = (work, excluded)
    # {{Citation}} templates carry their line's work; a following {{réf}}
    # template's s= parameter names the source when the heading does not.
    pos = 0
    line_starts = [0]
    for line in lines:
        line_starts.append(line_starts[-1] + len(line) + 1)
    import bisect
    while True:
        m = CITATION_RE.search(wikitext, pos)
        if not m:
            break
        inner, end = split_template(wikitext, m.start())
        if inner is None:
            break
        line_no = bisect.bisect_right(line_starts, m.start()) - 1
        heading_work, is_excluded = work_by_line.get(line_no, (None, False))
        pos = end
        if is_excluded:
            continue
        params, positional = template_params(inner)
        raw = params.get("citation") or params.get("texte") or params.get("text") \
            or (positional[0] if positional else "")
        text = unquote(clean_text(raw))
        if not plausible(text):
            continue
        w = heading_work
        if w is None:
            tail = wikitext[end:end + 600]
            ref = re.search(r"\{\{[Rr]éf\b", tail)
            if ref:
                ref_inner, _ = split_template(tail, ref.start())
                if ref_inner:
                    ref_params, _ = template_params(ref_inner)
                    source = ref_params.get("s") or ref_params.get("titre de la contribution") or ""
                    source = clean_text(source).replace("(')", "").strip()
                    source = re.sub(r",?\s*\d{4}$", "", source).strip()
                    if source and len(source) <= 80:
                        w = source
        yield text, w


ZH_INCLUDE = {"语录", "語錄", "名言", "格言"}
ZH_EXCLUDE = re.compile(r"评价|評價|争议|爭議|外部链接|外部連結|参考|參考|参见|參見|来源|來源|相关|相關|轶事|軼事")
ZH_WORK = re.compile(r"出[出處处]\s*[:：]\s*(?:《([^》]+)》|([^<\n]+))")
ZH_DASH_WORK = re.compile(r"[—–-]{1,2}\s*《([^》]+)》")
ZH_TAIL_WORK = re.compile(r"[—–-]{1,2}\s*《([^》]+)》\s*$")
# Attribution lines are bullets of their own: **出處：《論語‧季氏篇》,
# **出處:論語‧學而篇 (no brackets), or魯迅-style *:——《自題小像》（1903年）.
ZH_WORK_LINE = re.compile(r"^\*+\s*[:：]?\s*(?:出[出處处]\s*[:：]|[—–-]+\s*《)")


def zh_work(raw):
    m = ZH_WORK.search(raw)
    if m:
        cand = m.group(1) or (m.group(2) or "")
    else:
        m = ZH_DASH_WORK.search(raw)
        if not m:
            return None
        cand = m.group(1)
    cand = clean_text(cand)
    cand = re.split(r"[·‧：:]", cand)[0]
    cand = YEAR_TAIL_RE.sub("", cand).strip(" 》，。")
    return cand or None


def zh_is_include(text):
    return any(text.startswith(word) for word in ZH_INCLUDE)


def extract_zh(wikitext):
    lines = wikitext.split("\n")
    stacks = [stack for _i, stack in heading_stack(lines)]
    has_include = any(
        zh_is_include(tx.strip()) for stack in stacks for _lv, tx in stack
    )
    rows = []
    for i, stack in enumerate(stacks):
        line = lines[i]
        headings = [tx.strip() for _lv, tx in stack]
        if any(ZH_EXCLUDE.search(tx) for tx in headings):
            continue
        if has_include and not any(zh_is_include(tx) for tx in headings):
            continue
        if line.startswith("*") and ZH_WORK_LINE.match(line):
            # Attribution lines follow the quote they source: attach backwards.
            w = zh_work(line)
            if w and rows and rows[-1][1] is None:
                rows[-1][1] = w
            continue
        if not line.startswith("*"):
            continue
        raw = line.lstrip("*").strip()
        w = None
        tail = ZH_TAIL_WORK.search(raw)
        if tail:
            w = zh_work(raw)
            raw = raw[:tail.start()].strip()
        text = unquote(clean_text(raw))
        if plausible(text):
            rows.append([text, w])
    return [(text, w) for text, w in rows]


EXTRACTORS = {"en": extract_en, "de": extract_de, "fr": extract_fr, "zh": extract_zh}
BANK_FILES = {"en": "bank.json", "de": "bank.de.json", "fr": "bank.fr.json", "zh": "bank.zh.json"}


# --------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dump-dir", required=True, help="directory holding the four Wikiquote dumps")
    parser.add_argument("--allowlist", default=str(Path(__file__).with_name("quotes-allowlist.json")))
    parser.add_argument("--out-dir", default=str(Path(__file__).resolve().parent.parent / "src" / "lib" / "quotes"))
    args = parser.parse_args()

    try:
        from opencc import OpenCC
        t2s = OpenCC("t2s")
    except ImportError:
        sys.exit("opencc is required for the zh Simplified pass: pip install opencc-python-reimplemented")

    allowlist = json.loads(Path(args.allowlist).read_text(encoding="utf-8"))
    dump_dir = Path(args.dump_dir)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    for lang in ("en", "de", "fr", "zh"):
        candidates = sorted(dump_dir.glob(f"{lang}wikiquote-latest-pages-articles.xml.bz2")) \
            or sorted(dump_dir.glob(f"{lang}.xml.bz2"))
        if not candidates:
            sys.exit(f"no dump found for {lang} in {dump_dir}")
        dump_path = candidates[0]

        titles = resolve_allowlist(dump_path, allowlist[lang])
        pages = collect_pages(dump_path, titles)

        per_author, seen = {}, set()
        stats = {"raw": 0, "language": 0, "dedupe": 0}
        for author in sorted(pages):
            for text, work in EXTRACTORS[lang](pages[author]):
                stats["raw"] += 1
                if lang == "zh":
                    text = t2s.convert(text)
                    work = t2s.convert(work) if work else None
                if not language_ok(lang, text):
                    stats["language"] += 1
                    continue
                key = norm_key(text)
                if key in seen:
                    stats["dedupe"] += 1
                    continue
                seen.add(key)
                display_author = t2s.convert(author) if lang == "zh" else author
                row = [text, display_author] + ([work] if work else [])
                per_author.setdefault(display_author, []).append(row)

        pool = sum(len(rows) for rows in per_author.values())
        for rows in per_author.values():
            rows.sort(key=lambda r: (len(r[0]), r[0]))
            del rows[PER_AUTHOR_CAP:]
        authors = sorted(per_author)
        bank, idx = [], 0
        while len(bank) < TARGET:
            progressed = False
            for author in authors:
                rows = per_author[author]
                if idx < len(rows):
                    bank.append(rows[idx])
                    progressed = True
                    if len(bank) >= TARGET:
                        break
            if not progressed:
                break
            idx += 1

        out_path = out_dir / BANK_FILES[lang]
        out_path.write_text(
            json.dumps({"quotes": bank}, ensure_ascii=False, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )
        with_work = sum(1 for row in bank if len(row) > 2)
        print(f"{lang}: pages {len(pages)}/{len(titles)} · extracted {stats['raw']} · "
              f"language-cut {stats['language']} · dupes {stats['dedupe']} · "
              f"pool {pool} · bank {len(bank)} ({with_work} with work) -> {out_path.name}")


if __name__ == "__main__":
    main()
