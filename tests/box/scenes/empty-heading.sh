#!/usr/bin/env bash
# Check the heading above the composer in the box's 1280x820 window.
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
case $1 in
  setup)
    app chat tools heading >/dev/null
    for _ in $(seq 100); do
      if [ "$(app dbg 'd["phase"]')" = idle ]; then exit 0; fi
      sleep 0.1
    done
    exit 1 ;;
  play)
    app do chat.focus >/dev/null
    sleep 0.6
    app shot /home/box/out/heading.png ;;
  check)
    # One centered line of question text, not the short logo and path on two lines.
    read -r width height x < <(convert /home/box/out/heading.png -crop 752x90+398+245 +repage -fuzz 5% -trim -format '%w %h %X\n' info:)
    if (( width < 300 || height > 36 )); then
      echo "FAIL expected one line above the composer, got ${width}x${height}"; exit 1
    fi
    (( x * 2 + width > 740 && x * 2 + width < 764 )) || { echo 'FAIL heading is off center'; exit 1; }
    app type 'hello'; app key Return
    for _ in $(seq 50); do
      if [ "$(app dbg 'd["empty"]')" = false ]; then exit 0; fi
      sleep 0.1
    done
    echo 'FAIL heading still shown after sending'; exit 1 ;;
  crop) echo '820:340:360:210' ;;
esac
