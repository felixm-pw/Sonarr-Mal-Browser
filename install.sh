#!/bin/sh
# Adds MAL Browser to Sonarr, replacing any existing copy.
# Usage: sudo ./install.sh [/path/to/Sonarr]
# Docker images can also run this each time the container starts. See the README.
set -eu

# hotio stops the container if a startup script fails. Sonarr should still start without MAL Browser.
case "$0" in
  /etc/cont-init.d/*) trap 'exit 0' EXIT ;;
esac

script="$(dirname -- "$0")/mal-browser.js"
# In Docker, mal-browser.js is mounted here, outside the startup scripts folder
[ -f "$script" ] || script=/mal-browser.js
tag='<script defer src="/Content/mal-browser.js"></script>'

# The /app folders are the LinuxServer and hotio Docker images
for dir in ${1:+"$1"} /opt/Sonarr /usr/lib/sonarr/bin /app/sonarr/bin /app/bin; do
  ui="$dir/UI"
  [ -f "$ui/index.html" ] && break
  ui=
  [ -z "${1:-}" ] || break
done

if [ -z "$ui" ]; then
  echo "Sonarr not found." >&2
  echo "Running Sonarr in Docker? See the Docker section of the README." >&2
  echo "Otherwise, try: sudo ./install.sh /path/to/Sonarr" >&2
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
case "$dir" in
  /app/*) ;; # Docker runs this before Sonarr starts, so there is nothing to restart
  *) echo "Now restart Sonarr: sudo systemctl restart sonarr" ;;
esac
