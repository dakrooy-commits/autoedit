# AutoEdit

Programa do canal **dakrooy** que edita os vídeos direto no Premiere Pro: entende a gravação, decupa (retakes, gaguejos, silêncios e respirações), monta a sequência com intro, final, overlay, efeito e gameplay, gera legendas e prepara a publicação. Conversa com o **Estúdio do canal** ([dakrooystudio](https://github.com/dakrooy-commits/dakrooystudio)).

- Windows, Electron. O Premiere é controlado pelo plugin **AutoEdit Ponte** (UXP), carregado pelo UXP Developer Tool.
- Transcrição: Whisper no PC (whisper.cpp, CUDA) ou .srt da voz exportada pelo próprio programa.
- Decupagem: regras automáticas ou o **registro do Claude** (prompt → resposta → aplicar).
- Aprende com as correções feitas à mão na sequência montada.

## Rodar / publicar
```
npm install
npm start                 # abre o programa
npx electron-builder --win zip --x64   # gera dist/AutoEdit-<versão>-win.zip
publicar-versao.bat       # cria a release no GitHub (o botão Atualizar do programa baixa daqui)
```

Testes: `node test/score.js` (decupagem contra o gabarito) e os demais `test/*_test.js`; autotestes da interface com `sh test/run_fluxo.sh test/selftest3.js`.
