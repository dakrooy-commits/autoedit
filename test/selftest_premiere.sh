#!/bin/bash
# Autoteste do agente premiere: versões, plugin que se atualiza, botão Atualizar e pasta vigiada.
set -e
cd "$(dirname "$0")/.."
export HOME=$(mktemp -d /tmp/ae-prem-XXXX)
export SELFTEST_HOME=$HOME
P="$HOME/Documents/AutoEdit/plugin-ponte"
mkdir -p "$P" "$HOME/gravacoes" "$HOME/build/resources" "$HOME/Programas/AutoEdit/resources"
# plugin "velho" (2.0.5) já carregado no Premiere
cp build-res/plugin-ponte/* "$P/"
sed -i 's/const VERSION = "2.2.0"/const VERSION = "2.0.5"/' "$P/main.js"
sed -i 's/"version": "2.2.0"/"version": "2.0.5"/' "$P/manifest.json"
export FAKE_PLUGIN_DIR="$P"
# áudios na pasta vigiada
ffmpeg -v error -f lavfi -i sine=frequency=440:duration=8 -af "volume='if(lt(mod(t,1),0.7),4,0.01)':eval=frame" -ac 1 "$HOME/gravacoes/take 1.wav"
ffmpeg -v error -f lavfi -i sine=frequency=660:duration=6 -af "volume='if(lt(mod(t,1),0.7),4,0.01)':eval=frame" -ac 1 "$HOME/gravacoes/take 2.wav"
# release falsa 9.0.0
echo "MZ 9.0.0" > "$HOME/build/AutoEdit.exe"; echo asar > "$HOME/build/resources/app.asar"; echo old > "$HOME/Programas/AutoEdit/AutoEdit.exe"
(cd "$HOME/build" && zip -qr "$HOME/AutoEdit-9.0.0-win.zip" .)
node test/mock_github.js "$HOME/AutoEdit-9.0.0-win.zip" 9.0.0 "$HOME/gh.port" & GH=$!
trap "kill $GH 2>/dev/null || true" EXIT
for i in $(seq 50); do [ -s "$HOME/gh.port" ] && break; sleep 0.1; done
export AUTOEDIT_UPDATES_API="http://127.0.0.1:$(cat $HOME/gh.port)" AUTOEDIT_NO_UPDATES= AUTOEDIT_UPDATE_DELAY=1500
export AUTOEDIT_UPDATE_INSTALLDIR="$HOME/Programas/AutoEdit" AUTOEDIT_UPDATE_NO_LAUNCH=1
export AUTOEDIT_FAKE_WHISPER="$(pwd)/test/fake_whisper.js" AUTOEDIT_FAKE_WHISPER_LOG="$HOME/whisper_calls.txt"
export AUTOEDIT_WATCH_STABLE_MS=400 AUTOEDIT_WATCH_POLL_MS=300 FAKE_TTL=280000
export SHOTS="${SHOTS:-/home/claude/out}"; mkdir -p "$SHOTS"
test/run_selftest.sh test/selftest_premiere.js
