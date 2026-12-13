#!/usr/bin/env bash
# Wheel through a long, paged-in chat, then drag and copy lines from an old code card.
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
cmd() { app do "chat.$1" >/dev/null; }
wait_for() {
  local i
  for ((i=0; i<${2:-100}; i++)); do
    [[ $(app dbg "$1") == true ]] && return 0
    sleep .1
  done
  return 1
}
fixture() {
  node -e '
    const history = Array.from({length: 300}, (_, i) => {
      const turn = String(i + 1).padStart(3, "0");
      const lines = Array.from({length: 30}, (_, j) => `const turn${turn}Line${String(j + 1).padStart(2, "0")} = ${j + 1};`);
      const timestamp = 1700000000000 + 2000 * i;
      return [
        {role: "user", content: [{type: "text", text: `Show the JavaScript for turn ${turn}.`}], timestamp},
        {role: "assistant", content: [{type: "text", text: "```js\n" + lines.join("\n") + "\n```"}],
         timestamp: timestamp + 1000, model: "fake", provider: "fake", api: "fake", stopReason: "stop"},
      ];
    }).flat();
    console.log(JSON.stringify({historyAlways: true, history}));'
}
. /home/box/live/env
out=/home/box/out
sample_no=0
sample() {
  local step probe state key previous= same=0 valid=${2:-True}
  ((++sample_no))
  for step in {1..16}; do
    # Distinct spellings of scroll:by:0 make each acknowledgement unambiguous.
    probe=scroll:by:0e${BASHPID}0${sample_no}0${step}
    cmd "$probe"
    for _ in {1..40}; do
      state=$(app dbg "((json.dumps([d['top'], d['rowsAt'], d['viewH'], d['scale'], d['sticky']]) if not d['loadingOlder'] and ($valid) else '') + '\n' + json.dumps(d)) if any(line.endswith(' command $probe') for line in d['log']) else ''")
      [[ -n $state ]] && break
      sleep .1
    done
    [[ -n $state ]] || { echo "No acknowledgement for $probe while sampling $1" >&2; return 1; }
    key=${state%%$'\n'*}
    if [[ -n $key && $key == "$previous" ]]; then ((++same)); else same=0; fi
    if (( same == 2 )); then printf '%s\n' "${state#*$'\n'}" >"$out/$1.json"; return; fi
    previous=$key
    sleep .2
  done
  echo "No settled $1 geometry (last: ${key:-not ready})" >&2
  return 1
}
case ${1:?setup, play, check or crop} in
  setup)
    fixture >"$REPO/tests/fake-pi/scenarios/scroll-history.json"
    app chat scroll-history 'Long code history' >/dev/null
    wait_for 'len(d["items"]) == 200 and d["hasOlder"] and d["viewH"] > 0'
    for n in 200 300 400 500; do
      cmd scroll:by:1000000
      wait_for "len(d['items']) > $n and not d['loadingOlder']" || { echo "History stopped at $n items"; exit 1; }
    done
    # The final page reaches the store before render applies the prepend anchor.
    sample prepend 'len(d["items"]) == 600 and not d["hasOlder"]'
    cmd scroll:by:1000000
    sample start 'd["top"] == 0 and d["items"][0]["id"] in d["shown"]' ;;
  play)
    app scroll 700 300 -60
    sample wheel
    # Use the old card with the most visible code, away from its header and
    # footer and the viewport edges. Box chrome puts the timeline near y=90.
    python3 - "$out/wheel.json" >"$out/drag" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
old = {it["id"]: i for i, it in enumerate(d["items"][1:200:2], 1)}
best = (0, 0, 0)
for row in d["rowsAt"]:
    if row["id"] not in old:
        continue
    lo = max(45, row["y"] + 110)
    hi = min(d["viewH"] - 65, row["y"] + 545)
    if hi - lo > best[0]:
        best = (hi - lo, old[row["id"]], (lo + hi) / 2)
span, turn, center = best
if span >= 90:
    print(turn, *(round(90 + y * d["scale"]) for y in (center - 45, center + 45)))
PY
    if read -r turn y0 y1 <"$out/drag"; then
      app drag 470 "$y0" 710 "$y1" 20
      app key c Control_L
      wait_for '(d["lastCopy"] or {}).get("id") == "code-selection"' 12 || true
    fi
    app clip get >"$out/selection.txt"
    sample selected
    app click 774 649 # Latest, above the composer in the box window
    sample latest ;;
  check)
    python3 - "$out" <<'PY'
import json, re, sys
from pathlib import Path
out = Path(sys.argv[1])
states = [json.loads((out / f"{name}.json").read_text()) for name in ("start", "wheel", "selected", "latest")]
start, wheel, selected, latest = states
prepend = json.loads((out / "prepend.json").read_text())
n = len(wheel["items"])
views = [len(d["codeViews"]) for d in states]
print(f"history={n}; 60 down notches: top {start['top']} -> {wheel['top']}, "
      f"retained views {views}")
drag = (out / "drag").read_text().split()
clip = (out / "selection.txt").read_text()
copy = selected["lastCopy"] or {}
pattern = rf"const turn{int(drag[0]):03}Line\d{{2}} = \d+;" if drag else r"(?!)"
matched = sum(bool(re.fullmatch(pattern, line)) for line in clip.splitlines())
print(f"drag target={drag}; {matched} complete lines from the target in the clipboard")
checks = [
    (n == 600 and not wheel["hasOlder"], "not all 600 history items loaded"),
    ({"id": prepend["items"][100]["id"], "y": 0} in prepend["rowsAt"], "the first visible question moved as the last 100 items loaded"),
    (wheel["top"] > start["top"] and wheel["shown"] != start["shown"] and not wheel["sticky"], "real wheel input did not travel through history"),
    (bool(drag), "no visible old code card offered a drag target"),
    (not drag or (matched >= 2 and copy.get("id") == "code-selection" and copy.get("text") == clip),
     f"drag and Ctrl+C did not copy lines from the old code card (target={drag}, copy={copy!r})"),
    (max(views) <= n // 8, "retained views exceeded a quarter of the 300 answers"),
    (latest["sticky"] and latest["items"][-1]["id"] in latest["shown"], "Latest did not return to the last answer"),
]
for d in [prepend, *states]:
    if d.get("renderError"):
        checks.append((False, f"render failed: {d['renderError']}"))
for ok, why in checks:
    if not ok:
        print(f"FAIL {why}")
sys.exit(not all(ok for ok, _ in checks))
PY
    ;;
  crop) ;;
esac
