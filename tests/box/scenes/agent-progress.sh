#!/usr/bin/env bash
# A background agent stays running from launch through live progress to completion.
set -euo pipefail
. /home/box/live/env
app() { /opt/box/app.sh "$@"; }
out=/home/box/out
wait_for() {
  for _ in {1..80}; do
    [[ $(app dbg "1 if $1 else 0") == 1 ]] && return 0
    sleep .1
  done
  echo "FAIL waiting for $1"; return 1
}
agent='[i for i in d["items"] if "live" in i]'
capture() {
  app dbg "' '.join(i['status'] for i in $agent)" >"$out/$1.status"
  app shot "$out/$1.png" >/dev/null
}
case ${1:?setup, play, check or crop} in
  setup)
    cat >"$REPO/tests/fake-pi/scenarios/agent-progress.json" <<'JSON'
{
  "prompts": [
    {"match":"^Check examples$","steps":[
      {"assistant":{"tools":[{"id":"progress","name":"Agent","args":{"description":"Check examples","subagent_type":"Explore","run_in_background":true}}]}},
      {"tool":{"id":"progress","name":"Agent","output":"Agent launched","details":{"status":"background","agentId":"progress-job","toolUses":0}}},
      {"assistant":{"text":"Checking the examples in the background."}}
    ]},
    {"match":"^Any progress\\?$","steps":[
      {"ui":{"method":"setStatus","statusKey":"herdr-chat:agent","statusText":"{\"id\":\"progress-job\",\"toolUses\":2}"}},
      {"assistant":{"text":"Still checking."}}
    ]},
    {"match":"^Are they ready\\?$","steps":[
      {"emit":[
        {"type":"message_start","message":{"role":"custom","customType":"subagent-notification","display":true,"content":"Agent finished","details":{"id":"progress-job","status":"completed","resultPreview":"Examples pass.","durationMs":0,"toolUses":4}}},
        {"type":"message_end","message":{"role":"custom","customType":"subagent-notification","display":true,"content":"Agent finished","details":{"id":"progress-job","status":"completed","resultPreview":"Examples pass.","durationMs":0,"toolUses":4}}}
      ]},
      {"assistant":{"text":"Review complete."}}
    ]}
  ]
}
JSON
    app chat agent-progress progress >/dev/null
    wait_for 'd["connection"]["status"] == "connected" and d["phase"] == "idle"'
    app do chat.focus >/dev/null; sleep .3 ;;
  play)
    # Each prompt advances the fake only after the preceding frame was taken.
    turn() {
      app type "$1"; app key Return
      wait_for 'd["phase"] == "idle" and sum(i["kind"] == "assistant" and i["len"] > 0 and not i.get("streaming") for i in d["items"]) == '"$2"
    }
    turn 'Check examples' 1; capture launch
    app click 1112 165
    wait_for 'any(k.startswith("kids:") for k in d["expanded"])'
    capture expanded
    app click 1112 165
    wait_for 'not any(k.startswith("kids:") for k in d["expanded"])'
    app do chat.focus >/dev/null
    turn 'Any progress?' 2; capture active
    turn 'Are they ready?' 3; capture done ;;
  check)
    fail() { echo "FAIL $*"; exit 1; }
    # The card's badge/stats lane excludes the title and trailing arrow/icon.
    # At launch only Explore and Background fit here; a count extends it left.
    stats_width() { convert "$out/$1.png" -crop 300x21+805+154 +repage -fuzz 5% -trim -format '%w' info:; }
    icon_pixels() { convert "$out/$1.png" -crop 15x16+1125+157 +repage -fx "$2" -format '%[fx:mean>0]' info:; }
    # Sample across the card's left border, below the collapsed header.
    body_edge() { convert "$out/$1.png" -crop 2x1+397+192 +repage -format '%k' info:; }
    launch=$(stats_width launch); active=$(stats_width active); done=$(stats_width done)
    echo "Agent card stats widths (launch/active/done): $launch/$active/$done"
    [[ $(<"$out/launch.status") == running && $(<"$out/active.status") == running ]] || fail 'the background agent looked finished while still running'
    for state in launch active; do
      [[ $(icon_pixels "$state" 'r > 0.3 && r > g') == 1 ]] || fail "the card had no running spinner at $state"
    done
    (( launch > 100 && launch < 145 )) || fail 'expected Background without an initial zero tool count'
    (( active > launch + 45 )) || fail 'the running card did not show live tool progress'
    [[ $(body_edge launch) == 1 && $(body_edge active) == 1 ]] || fail 'the collapsed card repeated the launch message'
    [[ $(body_edge expanded) == 2 ]] || fail 'expanding the card did not show the launch details'
    [[ $(<"$out/done.status") == done && $(icon_pixels done 'g > 0.3 && g > r') == 1 ]] || fail 'the completed card did not show a checkmark'
    (( done > 100 && done < active - 45 )) || fail 'the completed card did not replace background progress with a final count'
    echo 'ok: background launch, live tool progress, and completion' ;;
  crop) echo '850:380:345:75' ;;
esac
