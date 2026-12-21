// Ponte programa <-> plugin do Premiere.
// Caminho principal: WebSocket em ws://localhost:PORT (o plugin conecta aqui).
// Plano B: pasta compartilhada (o programa escreve pedidos, o plugin responde em arquivos).
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");

const PORT = 39217;

class Bridge extends EventEmitter {
  constructor({ port = PORT, mailbox } = {}) {
    super();
    this.port = port;
    this.mailbox = mailbox; // pasta do plano B
    this.socket = null;
    this.pending = new Map();
    this.seq = 0;
    this.info = null;
    this.mode = null; // "ws" | "pasta" | null
    this.lastBeat = 0;
  }

  start() {
    const { WebSocketServer } = require("ws");
    this.wss = new WebSocketServer({ host: "127.0.0.1", port: this.port });
    this.wss.on("error", (e) => this.emit("log", "Ponte: não consegui abrir a porta " + this.port + " (" + e.message + ")"));
    this.wss.on("connection", (ws) => {
      if (this.socket) try { this.socket.close(); } catch (_) {}
      this.socket = ws;
      ws.on("message", (raw) => this._onMessage(raw.toString()));
      ws.on("close", () => { if (this.socket === ws) { this.socket = null; this._setMode(null); } });
      this._setMode("ws");
      this.request("ping").then((info) => { this.info = info; this.emit("status", this.status()); }).catch(() => {});
    });
    if (this.mailbox) {
      fs.mkdirSync(this.mailbox, { recursive: true });
      this.timer = setInterval(() => this._pollMailbox(), 400);
    }
    return this;
  }

  stop() {
    clearInterval(this.timer);
    try { this.wss && this.wss.close(); } catch (_) {}
  }

  status() {
    return { connected: !!this.mode, mode: this.mode, info: this.info };
  }

  _setMode(m) {
    if (this.mode === m) return;
    this.mode = m;
    if (!m) this.info = null;
    this.emit("status", this.status());
  }

  _onMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch (_) { return; }
    if (msg.type === "hello") { this.info = msg.info || this.info; this.emit("status", this.status()); return; }
    if (msg.type === "log") { this.emit("log", "Premiere: " + msg.text); return; }
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    msg.ok ? p.resolve(msg.result) : p.reject(new Error(msg.error || "erro no Premiere"));
  }

  // Envia um comando ao plugin e espera a resposta.
  request(cmd, args = {}, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
      if (!this.mode) return reject(new Error("Premiere não conectado. Abra o painel AutoEdit Ponte no Premiere."));
      const id = String(++this.seq) + "-" + Date.now();
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`o Premiere não respondeu (${cmd})`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const body = JSON.stringify({ id, cmd, args });
      if (this.mode === "ws" && this.socket) this.socket.send(body);
      else fs.writeFileSync(path.join(this.mailbox, `cmd_${id}.json`), body);
    });
  }

  // Plano B: lê o "batimento" e as respostas que o plugin deixa na pasta.
  _pollMailbox() {
    try {
      fs.writeFileSync(path.join(this.mailbox, "program_heartbeat.json"), String(Date.now()));
      const beat = path.join(this.mailbox, "plugin_heartbeat.json");
      if (fs.existsSync(beat)) {
        const st = fs.statSync(beat);
        const alive = Date.now() - st.mtimeMs < 3000;
        if (alive && this.mode !== "ws") {
          if (this.mode !== "pasta") {
            try { this.info = JSON.parse(fs.readFileSync(beat, "utf8")).info || null; } catch (_) {}
            this._setMode("pasta");
          }
        } else if (!alive && this.mode === "pasta") this._setMode(null);
      }
      for (const f of fs.readdirSync(this.mailbox)) {
        if (!/^res_.*\.json$/.test(f)) continue;
        const full = path.join(this.mailbox, f);
        let txt;
        try { txt = fs.readFileSync(full, "utf8"); fs.unlinkSync(full); } catch (_) { continue; }
        this._onMessage(txt);
      }
    } catch (_) {}
  }
}

module.exports = { Bridge, PORT };
