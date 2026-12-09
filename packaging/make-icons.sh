#!/bin/sh
# Иконки из public/icon.svg → packaging/icons/{icon.icns, icon.ico, icon-512.png}.
# Нужны macOS (iconutil) и rsvg-convert (brew install librsvg). Результат хранится в git,
# поэтому запускать только после изменения icon.svg.
set -eu
cd "$(dirname "$0")/.."
OUT=packaging/icons
TMP=$(mktemp -d "${TMPDIR:-/tmp}/net2prj-icons.XXXXXX")
SET="$TMP/icon.iconset"
mkdir -p "$SET"
png() { rsvg-convert -w "$1" -h "$1" public/icon.svg -o "$2"; }
for s in 16 32 128 256 512; do
  png $s "$SET/icon_${s}x${s}.png"
  png $((s * 2)) "$SET/icon_${s}x${s}@2x.png"
done
iconutil -c icns "$SET" -o "$OUT/icon.icns"
cp "$SET/icon_512x512.png" "$OUT/icon-512.png"
for s in 16 24 32 48 64 128 256; do png $s "$TMP/ico-$s.png"; done
node packaging/png2ico.mjs "$OUT/icon.ico" "$TMP"/ico-16.png "$TMP"/ico-24.png "$TMP"/ico-32.png \
  "$TMP"/ico-48.png "$TMP"/ico-64.png "$TMP"/ico-128.png "$TMP"/ico-256.png
rm -rf "$TMP"
ls -l "$OUT"
