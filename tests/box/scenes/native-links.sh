#!/usr/bin/env bash
# Click links in an actual answer; neither the desktop opener nor the editor launches a real app.
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
. /home/box/live/env
OUT=/home/box/out
click_flash() {
  local y=$1 prefix=$2 flash
  app click 413 "$y"
  for _ in $(seq 40); do
    flash=$(app dbg 'd["flash"]')
    [[ $flash == "$prefix"* ]] && break
    sleep 0.1
  done
  printf '%s\n' "$flash"
}
case $1 in
  setup)
    rm -f /tmp/opened.log
    mkdir -p "$HERDR_APP_HOME/mods/herdr-nvim/bin"
    printf '#!/bin/sh\nexit 0\n' > "$HERDR_APP_HOME/mods/herdr-nvim/bin/herdr-nvim"
    chmod +x "$HERDR_APP_HOME/mods/herdr-nvim/bin/herdr-nvim"
    printf '<p>A page</p>\n' > "$PROJ/page & notes.html"
    printf 'console.log(1);\n' > "$PROJ/source.js"
    convert -size 2x2 xc:red "$PROJ/photo.png"
    mkdir "$PROJ/folder.html"
    node -e '
      const text = ["[Page](page%20%26%20notes.html)", "[Photo](file://" + process.argv[1] + "/photo.png)",
        "[Source](source.js#L12)", "[Web](https://example.com/native-links)",
        "[Missing](missing.html)", "[Folder](folder.html)"].join("\n\n");
      console.log(JSON.stringify({ prompts: [{ match: ".", steps: [{ assistant: { text } }] }] }));
    ' "$PROJ" > "$REPO/tests/fake-pi/scenarios/native-links.json"
    app chat native-links Links >/dev/null
    for _ in $(seq 100); do
      if [ "$(app dbg 'd["phase"]')" = idle ]; then exit 0; fi
      sleep 0.1
    done
    exit 1 ;;
  play)
    app do chat.focus >/dev/null; sleep 0.3
    app type 'Show links'; app key Return; sleep 1.5
    app shot "$OUT/links.png"
    app sequence '[["click",413,158],["sleep",0.5],["click",413,192],["sleep",0.5],["click",413,226],["sleep",0.5],["click",413,260],["sleep",0.5]]'
    app dbg 'd["lastOpen"]' > "$OUT/source.json"
    click_flash 294 'Not opening missing.html:' > "$OUT/missing.txt"
    click_flash 328 'Not opening folder.html:' > "$OUT/folder.txt" ;;
  check)
    opened=$(app opened)
    fail=0
    for target in "$PROJ/page & notes.html" "$PROJ/photo.png" 'https://example.com/native-links'; do
      grep -Fxq -- "$target" <<< "$opened" || { echo "FAIL opener didn't receive $target"; fail=1; }
    done
    node -e 'const s = require(process.argv[1]); process.exit(s?.how === "herdr-nvim" && s.line === 12 && s.path.endsWith("/source.js") ? 0 : 1)' "$OUT/source.json" || {
      echo "FAIL source line didn't go to the editor: $(< "$OUT/source.json")"; fail=1;
    }
    for message in 'missing.html: no such file' "folder.html: it's a folder"; do
      grep -Fxq -- "Not opening $message" "$OUT/"{missing,folder}.txt || {
        echo "FAIL missing preflight message: $message"; fail=1;
      }
    done
    exit "$fail" ;;
esac
