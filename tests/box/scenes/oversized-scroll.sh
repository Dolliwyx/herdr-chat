#!/usr/bin/env bash
# A long answer must still scroll over its paragraphs and copy as one message.
set -euo pipefail
. /home/box/live/env
app() { /opt/box/app.sh "$@"; }
out=/home/box/out
case $1 in
  setup)
    node -e '
      const text = Array.from({length: 3000}, (_, i) => `Paragraph ${i} with **bold** words and some text here.\n\n`).join("") + "```js\nconst n = 42;\n```";
      console.log(JSON.stringify({historyAlways: true, history: [
        {role:"user",content:[{type:"text", text:"Write a long answer"}], timestamp:1700000000000},
        {role:"assistant",content:[{type:"text",text}],timestamp:1700000001000,stopReason:"stop",model:"fake",provider:"fake",api:"fake"}
      ]}));' >"$REPO/tests/fake-pi/scenarios/oversized-scroll.json"
    app chat oversized-scroll oversized >/dev/null
    for _ in {1..100}; do [ "$(app dbg 'len(d["items"])')" = 2 ] && break; sleep .1; done
    [ "$(app dbg 'len(d["items"])')" = 2 ]
    sleep 1
    app dbg 'd["top"]' >"$out/start"
    ;;
  play)
    app scroll 700 300 5
    app do chat.scroll:by:0 >/dev/null # sample the wheel position in the debug dump
    sleep .8
    app dbg 'd["top"]' >"$out/wheel"
    app do chat.scroll:by:1200 >/dev/null; sleep .8
    app dbg 'd["top"]' >"$out/up"
    app do chat.scroll:by:-1200 >/dev/null; sleep .8
    app dbg 'd["top"]' >"$out/back"
    app do chat.click:latest >/dev/null; sleep .8
    ;;
  check)
    start=$(<"$out/start"); wheel=$(<"$out/wheel"); up=$(<"$out/up"); back=$(<"$out/back")
    printf 'scroll: %s -> %s -> %s -> %s\n' "$start" "$wheel" "$up" "$back"
    (( start > wheel && wheel - up == 1200 && back == wheel )) || { echo 'FAIL scrolling lost movement'; exit 1; }
    [ "$(app dbg 'd["sticky"]')" = true ] || { echo 'FAIL Latest did not return to the bottom'; exit 1; }
    id=$(app dbg 'd["items"][-1]["id"]')
    app do "chat.click:copy:$id" >/dev/null; sleep .5
    [ "$(app dbg 'd["lastCopy"]["len"] == d["items"][-1]["len"]')" = true ] || { echo 'FAIL incomplete answer copy'; exit 1; }
    app do "chat.codesel:$id:1:0:6:0:12" >/dev/null; sleep .5
    app key c Control_L; sleep .5
    [ "$(app dbg 'd["lastCopy"]["text"]')" = 'n = 42' ] || { echo 'FAIL code selection after scrolling'; exit 1; }
    ;;
  crop) ;;
esac
