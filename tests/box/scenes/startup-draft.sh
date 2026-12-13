#!/usr/bin/env bash
# Real keyboard input while the host has not yet opened its socket.
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
gate=/home/box/live/host-gate
fail() {
  # Let the recorder finish; check reports the assertion failure.
  if [ "$1" != check ]; then shift; printf '%s\n' "$*" >"$gate/problem"; exit 0; fi
  shift; echo "FAIL $*"; exit 1
}
until_() {
  for _ in $(seq "${2:-60}"); do [ "$(app dbg "$1")" = true ] && return 0; sleep 0.1; done
  return 1
}
case ${1:?setup, play or check} in
  setup)
    . /home/box/live/env
    cfg=$HERDR_APP_HOME/mods/chat/config.json
    mkdir -p "$gate"
    # Gate the real host, not fake Pi: a starting agent alone already accepts send.
    python3 - "$cfg" "$gate" <<'PY'
import json, pathlib, shlex, sys
cfg, gate = map(pathlib.Path, sys.argv[1:])
data = json.loads(cfg.read_text())
wrapper = gate / 'herdr-chat-host'
wrapper.write_text(f'''#!/bin/sh
while [ ! -e {gate}/release ]; do sleep 0.1; done
[ ! -e {gate}/fail ] || exit 1
exec {shlex.quote(data['host'])} "$@"
''')
wrapper.chmod(0o755)
data['host'] = str(wrapper)
cfg.write_text(json.dumps(data))
PY
    ;;
  play)
    app chat tools startup >/dev/null
    app type 'First startup message'; app key Return
    app type 'Second startup message'; app key Return
    app type 'Keep this draft'
    until_ 'd["connection"]["connects"] == 0 and d["composer"]["text"] == "Keep this draft" and [op["ok"] for op in d["ops"] if op["op"] == "send"] == [None, None]' 10 || fail play "Enter didn't queue both messages before first connection: $(app dbg '[d["composer"]["text"], d["ops"]]')"
    [ "$(app dbg 'd["empty"]')" = true ] || fail play 'the empty chat moved the composer to the bottom during startup'
    app shot /home/box/out/starting.png
    touch "$gate/release"
    until_ '[op["ok"] for op in d["ops"] if op["op"] == "send"] == [True, True]' || fail play "startup sends were not accepted: $(app dbg 'd["ops"]')"
    until_ '[it["text"] for it in d["items"] if it["kind"] == "user"] == ["First startup message", "Second startup message"]' || fail play 'startup messages did not reach the chat once each in order'
    [ "$(app dbg 'd["composer"]["text"]')" = 'Keep this draft' ] || fail play 'the new draft changed when the host took the startup messages'
    rm "$gate/release"
    app chat tools 'failed startup' >/dev/null
    app type 'Restore this message'; app key Return
    app type 'Newer draft'
    until_ 'd["connection"]["connects"] == 0 and d["composer"]["text"] == "Newer draft"' 10 || fail play 'the failure case did not queue the submitted message'
    touch "$gate/fail" "$gate/release"
    ;;
  check)
    [ ! -f "$gate/problem" ] || fail check "$(<"$gate/problem")"
    until_ 'd["connection"]["status"] == "failed" and d["composer"]["text"] == "Newer draft\n\nRestore this message"' || fail check "host failure did not restore the send after the newer draft: $(app dbg '[d["connection"], d["composer"]["text"], d["flash"]]')"
    until_ 'd["flash"] and "may have been sent" not in d["flash"] and d["connection"]["error"] in d["flash"]' || fail check 'the unsent message did not show a definite startup error'
    rm "$gate/fail"
    app do chat.click:restart >/dev/null
    until_ 'd["connection"]["status"] == "connected" and d["phase"] == "idle"' || fail check 'the failed chat could not retry startup'
    [ "$(app dbg 'not any(it["kind"] == "user" for it in d["items"]) and d["composer"]["text"] == "Newer draft\n\nRestore this message"')" = true ] || fail check 'retry resent the failed message or cleared the draft'
    echo 'ok: startup sends go once in order; failure restores the draft and retry does not resend'
    ;;
  crop) echo '994:732:277:50' ;;
esac
