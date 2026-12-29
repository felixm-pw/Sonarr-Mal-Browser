#!/bin/sh
# Adds MAL Browser to Sonarr, replacing any existing copy.
# Usage: sudo ./install.sh [/path/to/Sonarr]
set -eu

script="$(dirname -- "$0")/mal-browser.js"
tag='<script defer src="/Content/mal-browser.js"></script>'

for dir in ${1:+"$1"} /opt/Sonarr /usr/lib/sonarr/bin; do
  ui="$dir/UI"
  [ -f "$ui/index.html" ] && break
  ui=
  [ -z "${1:-}" ] || break
done

if [ -z "$ui" ]; then
  echo "Sonarr not found. Try: sudo ./install.sh /path/to/Sonarr" >&2
  exit 1
fi

if [ ! -f "$script" ] || ! grep -q '</head>' "$ui/index.html"; then
  echo "mal-browser.js is missing or Sonarr's index.html is not supported. Nothing was changed." >&2
  exit 1
fi

rm -f "$ui/Content/mal-browser.js"
cp "$script" "$ui/Content/mal-browser.js"
chmod 644 "$ui/Content/mal-browser.js"

sed -i \
  -e 's|<script[^>]*mal-browser\.js[^>]*></script>||g' \
  -e "s|</head>|$tag</head>|" \
  "$ui/index.html"

echo "Installed MAL Browser in $ui"
echo "Now restart Sonarr: sudo systemctl restart sonarr"
