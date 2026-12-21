# Ponte dakrooy: AutoEdit ↔ Estúdio do canal

The two programs run on the same Windows PC and talk through files in a shared folder.
There is no server and no network.

Folder: `%APPDATA%\dakrooy\ponte\`. In Node it is `path.join(app.getPath('appData'), 'dakrooy', 'ponte')`.
The env var `DAKROOY_PONTE` overrides it (tests).

Every write is atomic: write `<file>.tmp`, then rename. Readers ignore files that fail to parse and keep the last good copy.
Each program owns its own file and only reads the other's.

## estudio.json (written by Estúdio, read by AutoEdit)
```json
{
  "app": "estudio", "version": "2.2.0", "updatedAt": "ISO",
  "posts": [
    { "id": "post id", "title": "…", "format": "longo|short|", "stage": "ideia|fazendo|agendado|publicado",
      "date": "YYYY-MM-DD?", "roteiro": "post.notes text (the script)", "tema": "…", "ytId": "?" }
  ]
}
```
It is written whenever the data changes (debounced). It holds only posts with stage `fazendo` or `agendado`, plus up to 20 recent ones.

## autoedit.json (written by AutoEdit, read by Estúdio)
```json
{
  "app": "autoedit", "version": "3.1.0", "updatedAt": "ISO",
  "videos": [
    { "id": "video dir name", "name": "sequence name", "postId": "linked studio post id or null",
      "steps": { "entender": "feito|pendente|erro", "decupar": "…", "montagem": "…", "legendas": "…", "publicacao": "…" },
      "progress": 0.6, "durationFinal": 612.4, "updatedAt": "ISO",
      "publicacao": { "titulos": ["…"], "descricao": "…", "capitulos": "0:00 Intro\n…" } }
  ]
}
```

## pedidos/*.json (either side can write a request for the other)
`pedidos/<timestamp>-<para>.json` → `{ "para": "autoedit"|"estudio", "acao": "...", "dados": {...} }`.
The receiver processes the request and deletes the file.
- `{para:"autoedit", acao:"abrirPost", dados:{postId, title, roteiro}}`: AutoEdit comes to the front and starts or opens a video linked to the post.
- `{para:"estudio", acao:"atualizarPost", dados:{postId, titulo?, descricao?, capitulos?}}`: Estúdio saves into the post. It never overwrites the title by itself: it shows the suggestion, and the user accepts it.

## Opening the other program
`autoedit.json` and `estudio.json` both carry `"exe"` (the full path of the running executable, `process.execPath` in the packaged app) so each side can launch the other with `child_process.spawn(exe, {detached:true})` when it is not running.
