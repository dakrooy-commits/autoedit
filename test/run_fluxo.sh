#!/bin/sh
# Roda um autoteste do app isolado (rede própria, HOME próprio), para não brigar
# com outra cópia do AutoEdit/Premiere falso usando a porta 39217.
# Uso: sh test/run_fluxo.sh [test/selftest_fluxo.js] [saida.txt]
DIR=$(cd "$(dirname "$0")/.." && pwd)
TEST=${1:-$DIR/test/selftest_fluxo.js}
case "$TEST" in /*) ;; *) TEST="$DIR/$TEST" ;; esac
exec unshare -n sh -c '
  python3 "'"$DIR"'/test/lo_up.py"
  export HOME=$(mktemp -d /tmp/aehome.XXXX)
  export FAKE_PREMIERE_OUT=$HOME/fake_imported.json
  export AUTOEDIT_FFMPEG=${AUTOEDIT_FFMPEG:-$(command -v ffmpeg)} AUTOEDIT_FFPROBE=${AUTOEDIT_FFPROBE:-$(command -v ffprobe)}
  export AUTOEDIT_SHOTS=${AUTOEDIT_SHOTS:-}
  export AUTOEDIT_SELFTEST="'"$TEST"'"
  node "'"$DIR"'/test/fake_premiere.js" > $HOME/fake.log 2>&1 &
  FP=$!
  timeout 300 xvfb-run -a "'"$DIR"'/node_modules/.bin/electron" --no-sandbox "'"$DIR"'" > $HOME/electron.log 2>&1
  kill $FP 2>/dev/null
  echo "HOME=$HOME"
'
