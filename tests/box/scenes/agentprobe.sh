#!/usr/bin/env bash
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
case $1 in
  setup)
    app chat agentprobe probe >/dev/null
    for _ in {1..100}; do
      [[ $(app dbg 'd["phase"]') == idle ]] && break
      sleep .1
    done
    app do chat.focus >/dev/null
    sleep .4 ;;
  play)
    app type "Review documentation"; app key Return
    sleep 4
    app click 575 238; sleep .5
    app click 575 165; sleep .7 ;;
  check)
    [[ $(app dbg 'len([i for i in d["items"] if "live" in i and i["status"] == "done"])') == 2 ]] ||
      { echo 'FAIL expected two completed native agent cards'; exit 1; }
    [[ $(app dbg 'len([i for i in d["items"] if i["kind"] == "custom"])') == 0 ]] ||
      { echo 'FAIL duplicate completion'; exit 1; }
    [[ $(app dbg 'len([k for k in d["expanded"] if k.startswith("kids:")])') == 2 ]] ||
      { echo 'FAIL agent results did not expand'; exit 1; } ;;
  crop) echo '850:450:345:75' ;;
esac
