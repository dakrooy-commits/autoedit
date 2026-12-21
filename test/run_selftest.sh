#!/bin/bash
# Roda um autoteste do app no Electron (xvfb), isolado: HOME, porta e estado do Premiere falso próprios.
# Uso: test/run_selftest.sh test/selftest3.js [saida.txt]
set -e
cd "$(dirname "$0")/.."
T="${1:-test/selftest3.js}"
export AUTOEDIT_PORT="${AUTOEDIT_PORT:-$((39400 + RANDOM % 500))}"
export HOME="${SELFTEST_HOME:-$(mktemp -d /tmp/ae-home-XXXX)}"
export FAKE_OUT="$HOME/fake_imported.json"
export AUTOEDIT_FFMPEG="${AUTOEDIT_FFMPEG:-ffmpeg}" AUTOEDIT_FFPROBE="${AUTOEDIT_FFPROBE:-ffprobe}"
export AUTOEDIT_NO_UPDATES="${AUTOEDIT_NO_UPDATES-1}"
export DAKROOY_PONTE="${DAKROOY_PONTE:-$HOME/ponte}"
mkdir -p "$HOME/Documents" "$HOME/.config"
echo 'XDG_DOCUMENTS_DIR="$HOME/Documents"' > "$HOME/.config/user-dirs.dirs" # Electron: Documentos = ~/Documents
node test/fake_premiere.js & FP=$!
sleep 1 # o plugin carrega antes do programa copiar a versão nova
trap "kill $FP 2>/dev/null || true" EXIT
AUTOEDIT_SELFTEST="$(pwd)/$T" timeout 300 xvfb-run -a node_modules/.bin/electron --no-sandbox --disable-gpu . >"$HOME/electron.log" 2>&1 || true
cat "$HOME/selftest.out" 2>/dev/null || { echo "sem resultado"; tail -30 "$HOME/electron.log"; exit 1; }
grep -q "AUTOTESTE OK" "$HOME/selftest.out"
