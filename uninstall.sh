#!/bin/sh
# Removes MAL Browser from Sonarr.
# Usage: sudo ./uninstall.sh [/path/to/Sonarr]
set -eu

for dir in ${1:+"$1"} /opt/Sonarr /usr/lib/sonarr/bin; do
  ui="$dir/UI"
  [ -f "$ui/index.html" ] && break
  ui=
  [ -z "${1:-}" ] || break
done

if [ -z "$ui" ]; then
  echo "Sonarr not found. Try: sudo ./uninstall.sh /path/to/Sonarr" >&2
  exit 1
fi

# Remove the line that loads the script first, so Sonarr never looks for a missing file
sed -i 's|<script[^>]*mal-browser\.js[^>]*></script>||g' "$ui/index.html"
rm -f "$ui/Content/mal-browser.js"

echo "Removed MAL Browser from $ui"
echo "Now restart Sonarr: sudo systemctl restart sonarr"
