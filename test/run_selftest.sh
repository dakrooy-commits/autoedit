#!/bin/bash
# Uso: [SELFTEST=test/selftest_ponte.js OUTF=/tmp/x.txt PONTE_OUT=/tmp/x.txt] [EHOME=/tmp/casa-limpa] test/run_selftest.sh
# roda o selftest3 com o Premiere falso, ponte do Estúdio numa pasta temporária
cd /home/claude/wt/ponte
export AUTOEDIT_FFMPEG=/usr/local/bin/ffmpeg AUTOEDIT_FFPROBE=/usr/bin/ffprobe
export DAKROOY_PONTE=${DAKROOY_PONTE:-/tmp/ponte-selftest/ponte}
OUTF=${OUTF:-/tmp/apptest/selftest3.txt}
rm -f $OUTF
mkdir -p $DAKROOY_PONTE
node test/fake_premiere.js > /tmp/fake.log 2>&1 &
FP=$!
sleep 1
HOME=${EHOME:-$HOME} AUTOEDIT_SELFTEST=${SELFTEST:-/home/claude/wt/ponte/test/selftest3.js} timeout ${TMO:-180} xvfb-run -a -s "-screen 0 1500x920x24" node_modules/.bin/electron . --no-sandbox > /tmp/el.log 2>&1 &
EL=$!
for i in $(seq 1 ${TMO:-180}); do [ -f $OUTF ] && break; sleep 1; done
sleep 1
kill $EL $FP 2>/dev/null; pkill -f "wt/ponte/node_modules" 2>/dev/null
cat $OUTF 2>/dev/null | tail -45 || tail -20 /tmp/el.log
