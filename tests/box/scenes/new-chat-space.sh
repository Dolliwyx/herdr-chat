#!/usr/bin/env bash
# Search from another space. Typing p in the filter must not launch Pi.
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
case ${1:?} in
  setup)
    . /home/box/live/env
    "$APP" do space.new --name source --folder /tmp
    sleep 0.6
    ;;
  play)
    app do mod.open:new-chat
    sleep 0.6
    app key slash
    sleep 0.3
    app type project
    sleep 0.4
    app key Return
    sleep 0.6
    app key p
    sleep 1.5
    ;;
  check)
    . /home/box/live/env
    printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"hello","params":{"generation":1}}' \
      '{"jsonrpc":"2.0","id":2,"method":"doc.get","params":{"name":"herdr-app"}}' | hc connect | tail -1 | python3 -c '
import json, sys
space, folder = sys.argv[1:]
def chat_folders(node):
    content = node.get("content") or {}
    if content.get("mod") == "chat": yield content["props"].get("cwd")
    for child in node.get("children", []): yield from chat_folders(child)
chats = [(s["id"], cwd) for s in json.load(sys.stdin)["result"]["value"]["spaces"]
         for t in s["tabs"] for cwd in chat_folders(t["root"])]
if chats != [(space, folder)]: sys.exit(f"FAIL expected one chat in {space} at {folder}, got {chats}")
print("ok: chat opened in the selected project and folder")' "$SPACE" "$PROJ"
    ;;
  crop) echo '1200:800:0:0' ;;
esac
