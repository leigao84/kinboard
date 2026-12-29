#!/usr/bin/env bash
# wiki-mirror.sh — make a clone of the GitHub wiki match docs/wiki/, for
# .github/workflows/wiki-sync.yml.
#
#   scripts/ci/wiki-mirror.sh <docs/wiki> <wiki clone> [<stable docs/wiki> <stable tag>]
#
# The wiki follows main, which is ahead of the stable release. With the last
# two arguments (the same folder as it was in the newest stable release, and
# that release's tag) every page that differs from it says so under its title,
# with a link to the page as that release had it. The note names the release
# the page was compared with, so it stays true after the next one is out.
#
# Pages (top-level *.md) are mirrored: each page of the source is copied, and
# a page the wiki has that the source no longer has (deleted or renamed) is
# removed. README.md is the source folder's own readme, not a page: it is
# never published, and removed from the wiki if it got there. images/ is
# copied over and never pruned: a picture a page still links to may exist
# only in the wiki, and a stale picture is harmless.
#
# It refuses, and changes nothing, when the source looks wrong rather than
# edited: no Home.md, or a sync that would remove more than half of the
# wiki's pages (WIKI_ALLOW_MASS_REMOVAL=1 lets a deliberate one through). An
# empty or half-done checkout therefore cannot wipe the wiki.
set -euo pipefail

src="${1:?usage: wiki-mirror.sh <docs/wiki> <wiki clone>}"
dst="${2:?usage: wiki-mirror.sh <docs/wiki> <wiki clone>}"
stable="${3:-}"
stable_tag="${4:-}"

die() { echo "wiki-mirror: $*" >&2; exit 1; }

[ -d "$dst/.git" ] || die "$dst is not a git clone of the wiki"
[ -f "$src/Home.md" ] || die "$src has no Home.md; refusing to mirror an empty or broken source"
if [ -n "$stable" ]; then
  [ -n "$stable_tag" ] || die "the stable docs need their tag"
  # Without this check every page would be called new.
  [ -f "$stable/Home.md" ] || die "$stable has no Home.md; refusing to compare with an empty or broken source"
fi

is_page() { case "$1" in README.md) return 1 ;; *.md) return 0 ;; *) return 1 ;; esac; }

pages=()
for f in "$src"/*.md; do
  [ -f "$f" ] || continue
  n="${f##*/}"
  is_page "$n" && pages+=("$n")
done

have=0
remove=()
for f in "$dst"/*.md; do
  [ -f "$f" ] || continue
  n="${f##*/}"
  have=$((have + 1))
  if [ "$n" = README.md ] || [ ! -f "$src/$n" ]; then remove+=("$n"); fi
done

if [ "${#remove[@]}" -gt 0 ] && [ $((${#remove[@]} * 2)) -gt "$have" ] && [ "${WIKI_ALLOW_MASS_REMOVAL:-}" != 1 ]; then
  die "this would remove ${#remove[@]} of the wiki's $have pages; refusing (WIKI_ALLOW_MASS_REMOVAL=1 if that is meant)"
fi

# publish <page>: copy it, with the version note when it needs one.
publish() {
  local n="$1" version="${stable_tag#v}" note
  case "$n" in _*) cp "$src/$n" "$dst/$n"; return ;; esac
  if [ -z "$stable" ] || cmp -s "$src/$n" "$stable/$n"; then
    cp "$src/$n" "$dst/$n"
    return
  fi
  if [ -f "$stable/$n" ]; then
    note="> **This page has changed since version $version**, so it can describe things $version does not have. On $version, read [this page as it was then](https://github.com/${GITHUB_REPOSITORY:-svenger87/tiedenwerk}/blob/$stable_tag/docs/wiki/$n)."
  else
    note="> **This page was added after version $version**, so it can describe things $version does not have."
  fi
  # Under the title; on top of a page that starts with something else.
  awk -v note="$note" '
    NR == 1 && /^# / { print; print ""; print note; next }
    NR == 1 { print note; print "" }
    { print }
  ' "$src/$n" > "$dst/$n"
}

for n in "${pages[@]}"; do publish "$n"; done
for n in ${remove[@]+"${remove[@]}"}; do
  rm -f "$dst/$n"
  echo "removed page: $n"
done
if [ -d "$src/images" ]; then
  mkdir -p "$dst/images"
  cp -r "$src/images/." "$dst/images/"
fi
echo "wiki-mirror: ${#pages[@]} page(s) published, ${#remove[@]} removed"
