export class PokerRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sockets = new Set();
    this.roomState = {
      handId: 81175599,
      pot: 0,
      dealer: 0,
      turn: null,
      board: ["8♦", "2♦", "7♦"],
      seats: Array.from({ length: 9 }, () => null),
    };
  }

  async ensureLoaded() {
    const saved = await this.state.storage.get("roomState");
    if (saved) {
      this.roomState = {
        ...this.roomState,
        ...saved,
        seats: Array.isArray(saved.seats) && saved.seats.length === 9
          ? saved.seats
          : Array.from({ length: 9 }, () => null),
      };
    }
  }

  async saveAndBroadcast() {
    await this.state.storage.put("roomState", this.roomState);
    const payload = JSON.stringify({ state: this.roomState });
    for (const ws of [...this.sockets]) {
      try {
        ws.send(payload);
      } catch (_) {
        this.sockets.delete(ws);
      }
    }
  }

  json(data, status = 200) {
    return new Response(JSON.stringify({ state: this.roomState, ...data }), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  async fetch(request) {
    await this.ensureLoaded();
    const url = new URL(request.url);

    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();
      this.sockets.add(server);
      server.send(JSON.stringify({ state: this.roomState }));
      server.addEventListener("close", () => this.sockets.delete(server));
      server.addEventListener("error", () => this.sockets.delete(server));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/api/state") {
      return this.json({ ok: true });
    }

    if (url.pathname === "/api/buy-in" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const seat = Number(body.seat);
      const amount = Math.max(100, Math.floor(Number(body.amount || 5000)));
      const name = String(body.name || "Player").trim().slice(0, 16) || "Player";

      if (!Number.isInteger(seat) || seat < 0 || seat > 8) {
        return this.json({ ok: false, error: "Буруу суудал" }, 400);
      }

      if (this.env.DB) {
        try {
          await this.env.DB.prepare(
            `CREATE TABLE IF NOT EXISTS ledger (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              seat INTEGER,
              player_name TEXT,
              kind TEXT,
              amount INTEGER,
              created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`
          ).run();
          await this.env.DB.prepare(
            "INSERT INTO ledger (seat, player_name, kind, amount) VALUES (?, ?, 'buy-in', ?)"
          ).bind(seat, name, amount).run();
        } catch (_) {}
      }

      const current = this.roomState.seats[seat];
      this.roomState.seats[seat] = {
        name,
        stack: (current ? Number(current.stack || 0) : 0) + amount,
        bet: current ? Number(current.bet || 0) : 0,
      };
      if (this.roomState.turn === null) {
        this.roomState.turn = seat;
      }
      await this.saveAndBroadcast();
      return this.json({ ok: true });
    }

    if (url.pathname === "/api/action" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const seat = Number.isInteger(Number(body.seat)) ? Number(body.seat) : this.roomState.turn;
      const type = String(body.type || "check");
      const amount = Math.max(0, Math.floor(Number(body.amount || 0)));
      const player = seat !== null ? this.roomState.seats[seat] : null;

      if (player) {
        if (type === "fold") {
          player.folded = true;
        } else if (type === "call" || type === "raise") {
          const add = type === "call" ? Math.min(player.stack, 1000) : Math.min(player.stack, amount);
          player.stack -= add;
          player.bet = Number(player.bet || 0) + add;
          this.roomState.pot = Number(this.roomState.pot || 0) + add;
        }
      }

      const occupied = this.roomState.seats
        .map((p, idx) => (p && !p.folded ? idx : -1))
        .filter((idx) => idx !== -1);
      if (occupied.length > 0) {
        const pos = occupied.indexOf(seat);
        this.roomState.turn = occupied[(pos + 1) % occupied.length];
      }

      await this.saveAndBroadcast();
      return this.json({ ok: true });
    }

    if (url.pathname === "/api/cash-out" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const seat = Number(body.seat);
      if (Number.isInteger(seat) && seat >= 0 && seat <= 8) {
        const player = this.roomState.seats[seat];
        if (player && this.env.DB) {
          try {
            await this.env.DB.prepare(
              "INSERT INTO ledger (seat, player_name, kind, amount) VALUES (?, ?, 'cash-out', ?)"
            ).bind(seat, player.name, Number(player.stack || 0)).run();
          } catch (_) {}
        }
        this.roomState.seats[seat] = null;
        if (this.roomState.turn === seat) {
          const nextIdx = this.roomState.seats.findIndex((p) => p !== null);
          this.roomState.turn = nextIdx === -1 ? null : nextIdx;
        }
        await this.saveAndBroadcast();
      }
      return this.json({ ok: true });
    }

    return new Response("Not found", { status: 404 });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const id = env.POKER_ROOM.idFromName("main-room");
    const stub = env.POKER_ROOM.get(id);

    if (url.pathname.startsWith("/api/") || url.pathname === "/ws") {
      return stub.fetch(request);
    }

    return new Response(renderPokerTableHtml(env), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  },
};

function renderPokerTableHtml(env = {}) {
  const title = "RAKE 2% OMAHA LEXUS 570 - 4";
  const subtitle = `Омаха Пот лимит · Stakes: 5,000/10,000 · Rake: ${env.RAKE_BPS || "0"} bps`;
  const badbeat = "7,052.94";

  return `<!doctype html>
<html lang="mn">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>poker-online</title>
<style>
  :root{
    --gold:#c9985b;
    --felt-top:#473f35;
    --felt-bot:#2d261f;
    --red:#c92a2a;
    --panel:rgba(16,12,18,.88);
    --text:#f8f5ef;
    --muted:#c7b9a5;
  }
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  html,body{
    margin:0;padding:0;min-height:100vh;color:var(--text);
    font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
    background:
      radial-gradient(circle at 50% 10%, rgba(214,26,127,.45), transparent 45%),
      repeating-linear-gradient(0deg, rgba(255,255,255,.03) 0 2px, transparent 2px 26px),
      repeating-linear-gradient(90deg, rgba(0,0,0,.22) 0 48px, rgba(255,255,255,.02) 48px 50px),
      linear-gradient(180deg,#25092b 0%,#14081d 55%,#0b0d18 100%);
    overflow-x:hidden;
  }
  .app{max-width:440px;margin:0 auto;min-height:100vh;display:flex;flex-direction:column;position:relative;padding:8px 10px 14px}
  .topbar{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 2px}
  .top-left,.top-right{display:flex;align-items:center;gap:6px}
  .icon-btn{
    width:34px;height:34px;border-radius:10px;border:1.5px solid rgba(255,255,255,.65);
    background:rgba(20,14,28,.7);color:#fff;display:grid;place-items:center;font-weight:700;cursor:pointer
  }
  .pill-btn{height:32px;padding:0 12px;border-radius:999px;border:2px solid #ff4da6;background:rgba(45,10,45,.75);color:#fff;font-weight:700;cursor:pointer}
  .meta-row{display:flex;justify-content:space-between;align-items:flex-start;font-size:11px;margin:2px 2px 6px}
  .hand-id{color:var(--muted)}
  .badbeat{text-align:right;line-height:1.15}
  .badbeat b{color:#ffd43b;font-size:11px;letter-spacing:.4px}
  .badbeat span{display:block;font-size:13px;font-weight:700}

  .table-wrap{position:relative;width:100%;height:540px;margin:2px auto 8px}
  .rail{
    position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);
    width:330px;height:495px;border-radius:170px;
    background:linear-gradient(180deg,#d8aa6c 0%,#8d5d2d 48%,#5a3716 100%);
    box-shadow:0 18px 40px rgba(0,0,0,.7), inset 0 2px 4px rgba(255,235,195,.55);
    padding:16px;
  }
  .felt{
    width:100%;height:100%;border-radius:156px;
    background:radial-gradient(circle at 50% 42%, var(--felt-top), var(--felt-bot) 78%);
    border:2px solid rgba(255,220,165,.28);
    box-shadow:inset 0 0 36px rgba(0,0,0,.65);
    position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;
    text-align:center;padding:18px;
  }
  .pot-pill{
    background:rgba(15,12,10,.72);border:1px solid rgba(255,215,140,.35);
    padding:4px 14px;border-radius:999px;font-size:13px;font-weight:700;margin-bottom:10px;
  }
  .wm{opacity:.22;font-weight:900;letter-spacing:2px;font-size:28px;color:#f3d299;margin-bottom:8px}
  .board{display:flex;gap:6px;justify-content:center;margin:6px 0 12px;min-height:66px}
  .card{
    width:48px;height:68px;border-radius:7px;background:#fff;color:#111;
    border:1px solid #d0d7de;box-shadow:0 5px 12px rgba(0,0,0,.45);
    display:flex;flex-direction:column;justify-content:space-between;padding:4px 5px;font-weight:800;
  }
  .card.red{color:#d92d20}
  .card .rank{font-size:14px;line-height:1}
  .card .suit{font-size:18px;align-self:center;line-height:1}
  .table-info{font-size:11px;color:rgba(255,245,230,.68);line-height:1.35;max-width:230px}

  .seat{
    position:absolute;transform:translate(-50%,-50%);
    display:flex;flex-direction:column;align-items:center;gap:3px;cursor:pointer;z-index:3;
  }
  .seat-empty{
    width:58px;height:58px;border-radius:50%;
    background:rgba(25,22,28,.82);border:1.5px solid rgba(255,255,255,.35);
    display:grid;place-items:center;font-size:11px;font-weight:800;letter-spacing:.3px;
    box-shadow:0 6px 14px rgba(0,0,0,.55);
  }
  .seat-box{display:flex;flex-direction:column;align-items:center;position:relative}
  .avatar{
    width:52px;height:52px;border-radius:50%;border:2px solid #f0c27b;
    background:linear-gradient(135deg,#3b4252,#1f2430);display:grid;place-items:center;
    font-weight:800;font-size:15px;overflow:hidden;
  }
  .dealer{
    position:absolute;right:-6px;bottom:16px;width:20px;height:20px;border-radius:50%;
    background:#fff;color:#111;font-size:11px;font-weight:900;display:grid;place-items:center;border:1px solid #111;
  }
  .tag{
    margin-top:-6px;background:var(--panel);border:1px solid rgba(240,194,123,.65);
    border-radius:8px;padding:2px 8px;min-width:74px;text-align:center;line-height:1.15;
  }
  .tag .name{font-size:11px;font-weight:700}
  .tag .stack{font-size:11px;color:#ffd43b;font-weight:700}
  .seat.active .avatar{box-shadow:0 0 0 3px #ff4da6,0 0 18px #ff4da6}

  .s0{left:50%;top:93%}
  .s1{left:22%;top:83%}
  .s2{left:11%;top:57%}
  .s3{left:13%;top:29%}
  .s4{left:28%;top:10%}
  .s5{left:72%;top:10%}
  .s6{left:87%;top:29%}
  .s7{left:89%;top:57%}
  .s8{left:78%;top:83%}

  .side-btns{position:fixed;bottom:76px;display:flex;flex-direction:column;gap:8px;z-index:5}
  .side-left{left:10px}.side-right{right:10px}
  .sq-btn{width:40px;height:36px;border-radius:7px;background:var(--red);border:1px solid rgba(255,255,255,.25);color:#fff;font-weight:800;cursor:pointer}

  .controls{
    display:grid;grid-template-columns:repeat(4,1fr);gap:6px;
    background:rgba(12,10,16,.9);border:1px solid rgba(255,255,255,.14);
    padding:8px;border-radius:14px;
  }
  .act{border:0;border-radius:10px;padding:10px 6px;font-weight:800;font-size:13px;color:#fff;cursor:pointer}
  .fold{background:#c92a2a}.check{background:#343a40}.call{background:#2b8a3e}.raise{background:#d97706}
  .raise-row{display:flex;gap:6px;margin-top:6px}
  .raise-row input{flex:1;border-radius:10px;border:1px solid rgba(255,255,255,.2);background:#16131c;color:#fff;padding:8px 10px;font-weight:700}
  .hint{margin-top:8px;font-size:13px;color:#f1e6d6;line-height:1.35;padding:0 4px}

  .modal{position:fixed;inset:0;background:rgba(0,0,0,.72);display:none;align-items:center;justify-content:center;z-index:20;padding:16px}
  .modal.open{display:flex}
  .modal-card{width:100%;max-width:340px;background:#1b1522;border:1px solid var(--gold);border-radius:16px;padding:16px}
  .modal-card h3{margin:0 0 10px;font-size:16px}
  .modal-card input{width:100%;padding:10px;border-radius:10px;border:1px solid #444;background:#110d16;color:#fff;margin-bottom:10px}
  .row{display:flex;gap:8px;justify-content:flex-end}
  .btn{padding:9px 14px;border-radius:10px;border:0;font-weight:700;cursor:pointer}
  .btn-ok{background:#2b8a3e;color:#fff}.btn-no{background:#343a40;color:#fff}
</style>
</head>
<body>
<div class="app">
  <div class="topbar">
    <div class="top-left">
      <button class="icon-btn" onclick="location.href='/'" title="Lobby">⌂</button>
      <button class="pill-btn" onclick="openBuyIn(selectedSeat ?? 0)">+ Ширээ</button>
    </div>
    <div class="top-right">
      <button class="icon-btn" onclick="alert('Stakes: 5,000/10,000')">i</button>
      <button class="icon-btn" onclick="openBuyIn(selectedSeat ?? 0)">⚙</button>
      <button class="icon-btn" onclick="alert('Дууны тохиргоо идэвхтэй')">≡</button>
      <button class="icon-btn" onclick="location.reload()">⇄</button>
    </div>
  </div>

  <div class="meta-row">
    <div class="hand-id" id="handId">Hand #81175599</div>
    <div class="badbeat"><b>BADBEAT</b><span id="badbeat">${badbeat}</span></div>
  </div>

  <div class="table-wrap">
    <div class="rail">
      <div class="felt">
        <div class="pot-pill" id="potText">Пот: 0</div>
        <div class="wm">POKER</div>
        <div class="board" id="board"></div>
        <div class="table-info">
          <div>${title}</div>
          <div>${subtitle}</div>
        </div>
      </div>
    </div>
    <div id="seats"></div>
  </div>

  <div class="controls">
    <button class="act fold" onclick="sendAction('fold')">Fold</button>
    <button class="act check" onclick="sendAction('check')">Check</button>
    <button class="act call" onclick="sendAction('call')">Call</button>
    <button class="act raise" onclick="sendRaise()">Raise</button>
  </div>
  <div class="raise-row">
    <input id="raiseAmt" type="number" value="2000" min="100" step="100" />
    <button class="btn btn-no" onclick="openCashOut()">Cash-out</button>
  </div>
  <div class="hint">СУУХ гэсэн дээр дарж сууна уу</div>
</div>

<div class="side-btns side-left">
  <button class="sq-btn" onclick="alert('Чат тун удахгүй')">☰</button>
  <button class="sq-btn" onclick="alert('Түүх')">▤</button>
</div>
<div class="side-btns side-right">
  <button class="sq-btn" onclick="location.reload()">↻</button>
  <button class="sq-btn" onclick="openBuyIn(selectedSeat ?? 0)">✓</button>
</div>

<div class="modal" id="buyModal">
  <div class="modal-card">
    <h3 id="modalTitle">Суудалд суух (Buy-in)</h3>
    <input id="playerName" type="text" placeholder="Нэр (жишээ нь: Togii)" maxlength="16" />
    <input id="buyAmount" type="number" value="5000" min="100" step="100" />
    <div class="row">
      <button class="btn btn-no" onclick="closeModal()">Болих</button>
      <button class="btn btn-ok" onclick="confirmBuyIn()">Суух</button>
    </div>
  </div>
</div>

<script>
const seatsEl = document.getElementById('seats');
const boardEl = document.getElementById('board');
let selectedSeat = null;
let state = {
  pot: 0,
  handId: 81175599,
  dealer: 0,
  turn: null,
  board: ["8♦", "2♦", "7♦"],
  seats: Array.from({ length: 9 }, () => null)
};

function renderBoard(cards) {
  boardEl.innerHTML = (cards || []).map(c => {
    const isRed = c.includes('♥') || c.includes('♦');
    const suit = c.slice(-1);
    const rank = c.slice(0, -1);
    return '<div class="card ' + (isRed ? 'red' : '') + '"><span class="rank">' + rank + '</span><span class="suit">' + suit + '</span></div>';
  }).join('');
}

function renderSeats() {
  seatsEl.innerHTML = state.seats.map((p, i) => {
    const active = state.turn === i ? 'active' : '';
    if (!p) {
      return '<div class="seat s' + i + '" onclick="openBuyIn(' + i + ')"><div class="seat-empty">СУУХ</div></div>';
    }
    const initials = (p.name || 'P').slice(0, 2).toUpperCase();
    return '<div class="seat s' + i + ' ' + active + '" onclick="selectedSeat=' + i + '">' +
      '<div class="seat-box">' +
        '<div class="avatar">' + initials + '</div>' +
        (state.dealer === i ? '<div class="dealer">D</div>' : '') +
        '<div class="tag">' +
          '<div class="name">' + p.name + '</div>' +
          '<div class="stack">' + Number(p.stack || 0).toLocaleString() + '</div>' +
        '</div>' +
      '</div>' +
    '</div>';
  }).join('');
}

function applyState(next) {
  state = { ...state, ...next };
  document.getElementById('potText').textContent = 'Пот: ' + Number(state.pot || 0).toLocaleString();
  document.getElementById('handId').textContent = 'Hand #' + (state.handId || 81175599);
  renderBoard(state.board);
  renderSeats();
}

function openBuyIn(seatIndex) {
  selectedSeat = seatIndex;
  document.getElementById('modalTitle').textContent = 'Суудал ' + (seatIndex + 1) + ' — Buy-in';
  document.getElementById('buyModal').classList.add('open');
}
function closeModal() { document.getElementById('buyModal').classList.remove('open'); }

async function confirmBuyIn() {
  const name = (document.getElementById('playerName').value || 'Player').trim();
  const amount = Number(document.getElementById('buyAmount').value || 5000);
  closeModal();
  const res = await fetch('/api/buy-in', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seat: selectedSeat, name, amount })
  }).catch(() => null);
  if (res && res.ok) {
    const data = await res.json();
    if (data.state) applyState(data.state);
  }
}

async function sendAction(type, amount) {
  const res = await fetch('/api/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seat: selectedSeat, type, amount })
  }).catch(() => null);
  if (res && res.ok) {
    const data = await res.json();
    if (data.state) applyState(data.state);
  }
}
function sendRaise() { sendAction('raise', Number(document.getElementById('raiseAmt').value || 2000)); }

async function openCashOut() {
  if (selectedSeat === null) return;
  const res = await fetch('/api/cash-out', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seat: selectedSeat })
  }).catch(() => null);
  if (res && res.ok) {
    const data = await res.json();
    if (data.state) applyState(data.state);
  }
}

function connectWs() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(proto + '//' + location.host + '/ws');
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.state) applyState(msg.state);
    } catch (_) {}
  };
  ws.onclose = () => setTimeout(connectWs, 2500);
}

fetch('/api/state')
  .then(r => r.ok ? r.json() : null)
  .then(d => { if (d && d.state) applyState(d.state); })
  .catch(() => {});
renderSeats();
connectWs();
</script>
</body>
</html>`;
}
