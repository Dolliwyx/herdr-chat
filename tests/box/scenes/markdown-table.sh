#!/usr/bin/env bash
# A table between paragraphs has full-width row rules and copies without the surrounding prose.
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
. /home/box/live/env
OUT=/home/box/out
case $1 in
  setup)
    node -e '
      const table = "| Package | Tests | Notes |\n| :--- | ---: | --- |\n| **Host** | 128 | Handles `read` and `write` requests. |\n| [Chat](https://example.org) | 9 | Renders a \\| character and wraps longer descriptions without moving the next row out of alignment. |\n| Installer | 4 | |";
      const wide = Array.from({ length: 10 }, (_, i) => `Package ${i + 1}`);
      wide[1] = "#";
      const text = ["Results by package:", table, "All checks passed.",
        [wide, wide.map(() => "---"), wide.map((_, i) => i === 1 ? "-" : "OK")].map(row => row.join(" | ")).join("\n")].join("\n\n");
      require("fs").writeFileSync("/home/box/out/table.md", table);
      console.log(JSON.stringify({ prompts: [{ match: ".", steps: [{ assistant: { text } }] }] }));
    ' >"$REPO/tests/fake-pi/scenarios/scene-table.json"
    app chat scene-table table >/dev/null
    for _ in $(seq 100); do
      if [ "$(app dbg 'd["phase"]')" = idle ]; then exit 0; fi
      sleep 0.1
    done
    exit 1 ;;
  play)
    app do chat.focus >/dev/null; sleep 0.3
    app type 'Show test results'; app key Return
    sleep 1.5
    app shot "$OUT/table.png"
    app sequence '[["hold","Shift_L"],["scroll",750,445,-6],["release","Shift_L"],["sleep",0.3]]'
    app shot "$OUT/scrolled.png" ;;
  check)
    # The right edge is bare except for one pixel per row. Copy sits below the last rule.
    mapfile -t rules < <(convert "$OUT/table.png" -crop 1x220+1149+170 +repage txt:- |
      awk 'NR==2 {bg=$3} NR>2 && $3!=bg {print NR+168}')
    (( ${#rules[@]} == 4 )) || { echo 'FAIL expected four row rules without a grid'; exit 1; }
    app click 1138 "$((rules[3] + 13))"
    sleep 0.3
    [[ $(app clip get) == "$(<"$OUT/table.md")" ]] || { echo 'FAIL copying just the table'; exit 1; }
    # The second column contains literal # and -, not an empty heading and list.
    for y in 434 473; do
      colors=$(convert "$OUT/table.png" -crop "32x22+494+$y" -format '%k' info:)
      (( colors > 1 )) || { echo 'FAIL missing cell text'; exit 1; }
    done
    before=$(convert "$OUT/table.png" -crop 740x22+400+434 -format '%#' info:)
    after=$(convert "$OUT/scrolled.png" -crop 740x22+400+434 -format '%#' info:)
    [[ $before != "$after" ]] || { echo 'FAIL wide table did not scroll horizontally'; exit 1; } ;;
  crop) echo '820:490:360:80' ;;
esac
