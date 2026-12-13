#!/usr/bin/env bash
# A repeated read and a failing single command stay folded until clicked.
set -euo pipefail
. /home/box/live/env
app() { /opt/box/app.sh "$@"; }
out=/home/box/out
wait_for() {
  for _ in $(seq 100); do
    [ "$(app dbg "1 if $1 else 0")" = 1 ] && return 0
    sleep 0.1
  done
  return 1
}
folded='[len(r["items"]) for r in d["rows"] if r["kind"] == "group" and not r["open"] and not r["cards"]] == [2, 1]'
case ${1:?} in
  setup)
    cat >"$REPO/tests/fake-pi/scenarios/toolprobe.json" <<'JSON'
{"prompts":[{"match":".","steps":[
  {"assistant":{"tools":[{"id":"r1","name":"read","args":{"path":"notes.md"}},{"id":"r2","name":"read","args":{"path":"notes.md"}}]}},
  {"tool":{"id":"r1","output":"one"}}, {"tool":{"id":"r2","output":"two"}},
  {"assistant":{"text":"Checking the build.","tools":[{"id":"b","name":"bash","args":{"command":"make check"}}]}},
  {"tool":{"id":"b","updates":["Checking files"],"duration":3000,"output":"Build failed","isError":true}},
  {"assistant":{"text":"The build failed."}}
]}]}
JSON
    app chat toolprobe tools >/dev/null
    wait_for 'd["connection"]["status"] == "connected" and d["phase"] == "idle"'
    app do chat.focus >/dev/null; sleep 0.3 ;;
  play)
    app type 'Check my changes'; app key Return
    wait_for 'any(i.get("status") == "running" for i in d["items"])'
    app dbg "1 if $folded else 0" >"$out/running"
    app shot "$out/running.png" >/dev/null
    wait_for 'd["phase"] == "idle" and any(i.get("status") == "error" for i in d["items"])'
    sleep 0.4
    app dbg "1 if $folded else 0" >"$out/failed"
    app shot "$out/failed.png" >/dev/null
    app click 490 230; sleep 0.7 ;;
  check)
    for state in running failed; do
      [ "$(<"$out/$state")" = 1 ] || { echo "FAIL the $state command was not folded into its own summary"; exit 1; }
    done
    wait_for '[len(r["cards"]) for r in d["rows"] if r.get("open")] == [1]' || {
      echo "FAIL clicking the failed summary did not reveal its card: $(app dbg 'd["rows"]')"; exit 1; }
    echo 'ok: running and failed commands stay folded until opened' ;;
  crop) echo '900:460:330:70' ;;
esac
