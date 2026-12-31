const TABLES = [
  {
    id: "lexus-570",
    name: "RAKE 2% OMAHA LEXUS 570 - 4",
    game: "OMAHA",
    limitType: "Пот лимит",
    stakes: "5,000/10,000",
    buyInMin: 100000,
    buyInMax: 4000000,
    seatsMax: 9,
  },
  {
    id: "holdem-1",
    name: "LAND CRUISER 200 - 1",
    game: "HOLDEM",
    limitType: "Хязгааргүй",
    stakes: "2,500/5,000",
    buyInMin: 50000,
    buyInMax: 2000000,
    seatsMax: 9,
  },
  {
    id: "prado-2",
    name: "OMAHA PRADO - 2",
    game: "OMAHA",
    limitType: "Пот лимит",
    stakes: "1,000/2,000",
    buyInMin: 30000,
    buyInMax: 800000,
    seatsMax: 9,
  },
];

export class PokerRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sockets = new Set();
    this.roomState = this.createEmptyState();
  }

  createEmptyState() {
    return {
      handId: Math.floor(10000000 + Math.random() * 89999999),
      pot: 0,
      dealer: 0,
      turn: null,
      board: [],
      seats: Array.from({ length: 9 }, () => null),
      chat: [],
    };
  }

  async ensureLoaded() {
    const saved = await this.state.storage.get("roomState");
    if (saved) {
      this.roomState = {
        ...this.createEmptyState(),
        ...saved,
        board: Array.isArray(saved.board) ? saved.board : [],
        chat: Array.isArray(saved.chat) ? saved.chat.slice(-30) : [],
        seats:
          Array.isArray(saved.seats) && saved.seats.length === 9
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

  async ensureLedger() {
    if (!this.env.DB) return;
    await this.env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id TEXT,
        seat INTEGER,
        player_name TEXT,
        kind TEXT,
        amount INTEGER,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )`
    ).run();
  }

  async fetch(request) {
    await this.ensureLoaded();
    const url = new URL(request.url);
    const roomId = url.searchParams.get("room") || "lexus-570";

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

    if (url.pathname === "/api/reset" && request.method === "POST") {
      this.roomState = this.createEmptyState();
      await this.saveAndBroadcast();
      return this.json({ ok: true });
    }

    if (url.pathname === "/api/chat" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const author = String(body.author || "Тоглогч").trim().slice(0, 16) || "Тоглогч";
      const text = String(body.text || "").trim().slice(0, 180);
      if (text) {
        this.roomState.chat.push({
          author,
          text,
          at: new Date().toISOString().slice(11, 19),
        });
        this.roomState.chat = this.roomState.chat.slice(-30);
        await this.saveAndBroadcast();
      }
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

      try {
        await this.ensureLedger();
        if (this.env.DB) {
          await this.env.DB.prepare(
            "INSERT INTO ledger (room_id, seat, player_name, kind, amount) VALUES (?, ?, ?, 'buy-in', ?)"
          )
            .bind(roomId, seat, name, amount)
            .run();
        }
      } catch (_) {}

      const current = this.roomState.seats[seat];
      this.roomState.seats[seat] = {
        name,
        stack: (current ? Number(current.stack || 0) : 0) + amount,
        bet: current ? Number(current.bet || 0) : 0,
        folded: false,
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
        if (player) {
          try {
            await this.ensureLedger();
            if (this.env.DB) {
              await this.env.DB.prepare(
                "INSERT INTO ledger (room_id, seat, player_name, kind, amount) VALUES (?, ?, ?, 'cash-out', ?)"
              )
                .bind(roomId, seat, player.name, Number(player.stack || 0))
                .run();
            }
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
    const tableMatch = url.pathname.match(/^\/table\/([a-zA-Z0-9_-]+)$/);
    const roomId = tableMatch ? tableMatch[1] : url.searchParams.get("room") || "lexus-570";

    if (url.pathname.startsWith("/api/") || url.pathname === "/ws") {
      const id = env.POKER_ROOM.idFromName(roomId);
      const stub = env.POKER_ROOM.get(id);
      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set("room", roomId);
      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    if (url.pathname === "/api/ledger") {
      let rows = [];
      let balance = 0;
      if (env.DB) {
        try {
          await env.DB.prepare(
            `CREATE TABLE IF NOT EXISTS ledger (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              room_id TEXT,
              seat INTEGER,
              player_name TEXT,
              kind TEXT,
              amount INTEGER,
              created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`
          ).run();
          const res = await env.DB.prepare(
            "SELECT id, room_id, seat, player_name, kind, amount, created_at FROM ledger ORDER BY id DESC LIMIT 30"
          ).all();
          rows = res.results || [];
          for (const r of rows) {
            if (r.kind === "buy-in") balance -= Number(r.amount || 0);
            if (r.kind === "cash-out") balance += Number(r.amount || 0);
          }
        } catch (_) {}
      }
      return new Response(JSON.stringify({ ok: true, balance, rows }), {
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }

    if (tableMatch) {
      const meta = TABLES.find((t) => t.id === roomId) || TABLES[0];
      return new Response(renderTableHtml(env, meta), {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    const initialTab =
      url.pathname === "/lobby"
        ? "tables"
        : url.pathname === "/cashier"
        ? "cashier"
        : url.pathname === "/chat"
        ? "chat"
        : "home";

    return new Response(renderPortalHtml(env, initialTab), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  },
};

function sharedShellStyles() {
  return `
    :root{
      --gold:#c9985b;
      --felt-top:#473f35;
      --felt-bot:#2d261f;
      --red:#c92a2a;
      --panel:rgba(18,12,26,.9);
      --text:#f8f5ef;
      --muted:#c7b9a5;
      --pink:#ff4da6;
    }
    *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
    html,body{
      margin:0;padding:0;min-height:100vh;color:var(--text);
      font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
      background:
        radial-gradient(circle at 50% 8%, rgba(214,26,127,.45), transparent 45%),
        repeating-linear-gradient(0deg, rgba(255,255,255,.03) 0 2px, transparent 2px 26px),
        repeating-linear-gradient(90deg, rgba(0,0,0,.22) 0 48px, rgba(255,255,255,.02) 48px 50px),
        linear-gradient(180deg,#25092b 0%,#14081d 55%,#0b0d18 100%);
      overflow-x:hidden;
    }
    .app{max-width:440px;margin:0 auto;min-height:100vh;padding:10px 10px 84px;position:relative}
    .card-box{background:var(--panel);border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:12px;margin-bottom:10px}
    .btn-red{background:var(--red);color:#fff;border:0;border-radius:10px;padding:10px 14px;font-weight:800;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
    .btn-gold{background:linear-gradient(180deg,#e0b377,#9c662e);color:#140d07;border:0;border-radius:10px;padding:10px 14px;font-weight:800;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
    .nav{
      position:fixed;left:50%;bottom:0;transform:translateX(-50%);
      width:100%;max-width:440px;background:#120d1b;border-top:1px solid rgba(255,255,255,.14);
      display:grid;grid-template-columns:repeat(5,1fr);padding:6px 4px;z-index:30;
    }
    .nav button{background:none;border:0;color:#b8acc4;display:flex;flex-direction:column;align-items:center;gap:2px;font-size:10px;cursor:pointer;padding:4px 2px}
    .nav button.active{color:#fff;font-weight:700}
    .nav span{font-size:17px}
  `;
}

function renderPortalHtml(env = {}, initialTab = "home") {
  const tablesJson = JSON.stringify(TABLES);
  return `<!doctype html>
<html lang="mn">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>poker-online</title>
<style>
  ${sharedShellStyles()}
  .profile-top{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}
  .brand{font-size:22px;font-weight:900;letter-spacing:.5px;color:#ffd43b}
  .user-box{text-align:right;font-size:12px}
  .stars{color:#ffd43b;font-size:12px}
  .kass-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
  .kass-pill{background:#c92a2a;padding:8px 14px;border-radius:10px;font-weight:900;font-size:13px}
  .mnt{font-size:14px;font-weight:800;color:#ffd43b}
  .banner{background:linear-gradient(90deg,#1a1f5c,#32154e);border:1px solid rgba(255,255,255,.2);border-radius:12px;padding:10px;text-align:center;font-weight:800;margin-bottom:10px}
  .hero-card{background:linear-gradient(160deg,#4454b8,#2c367c);border:1px solid rgba(255,255,255,.2);border-radius:18px;padding:18px 14px;text-align:center}
  .coin{width:54px;height:54px;border-radius:50%;background:#ffd43b;color:#221604;font-weight:900;font-size:24px;display:grid;place-items:center;margin:0 auto 10px}
  .hero-title{font-size:20px;font-weight:900;line-height:1.2;margin-bottom:10px}
  .filters{display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap}
  .chip{border:1px solid rgba(255,255,255,.2);background:#1b1328;color:#fff;border-radius:999px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer}
  .chip.active{background:var(--pink);border-color:var(--pink)}
  .table-item{background:rgba(24,16,36,.95);border:1px solid rgba(201,152,91,.35);border-radius:14px;padding:12px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:8px}
  .table-name{font-weight:800;font-size:14px}
  .table-sub{font-size:12px;color:var(--muted);margin-top:2px}
  .ledger-row{display:flex;justify-content:space-between;font-size:12px;padding:8px 0;border-bottom:1px solid rgba(255,255,255,.08)}
  .chat-log{max-height:320px;overflow:auto;display:flex;flex-direction:column;gap:6px;margin-bottom:10px}
  .msg{background:rgba(255,255,255,.06);border-radius:10px;padding:8px 10px;font-size:13px}
  .row-inp{display:flex;gap:6px}
  .row-inp input{flex:1;background:#110c19;border:1px solid rgba(255,255,255,.2);border-radius:10px;color:#fff;padding:10px}
  .hidden{display:none}
</style>
</head>
<body>
<div class="app">
  <div class="card-box">
    <div class="profile-top">
      <div class="brand">POKER-ONLINE</div>
      <div class="user-box">
        <div>Олигарх · #86254747</div>
        <div class="stars">★★★★★</div>
      </div>
    </div>
    <div class="kass-row">
      <button class="kass-pill" onclick="switchTab('cashier')">КАСС</button>
      <div class="mnt" id="balanceText">MNT 0</div>
      <button class="chip" onclick="switchTab('tables')">Rake: ${env.RAKE_BPS || "0"} bps</button>
    </div>
    <div class="banner">· АДМИНТАЙ ХОЛБОГДОХ ·</div>
  </div>

  <section id="tab-home">
    <div class="hero-card">
      <div class="coin">₮</div>
      <div class="hero-title">БЭЛЭН МӨНГӨНИЙ<br/>ШИРЭЭ</div>
      <div style="font-size:13px;opacity:.9;margin-bottom:14px">Game Group: All · Бооцооны төрөл: Аль ч</div>
      <button class="btn-red" style="width:100%" onclick="switchTab('tables')">ШИРЭЭНҮҮДИЙГ ХАРУУЛАХ</button>
    </div>
  </section>

  <section id="tab-tables" class="hidden">
    <div class="filters">
      <button class="chip active" data-game="ALL" onclick="filterTables('ALL', this)">ALL</button>
      <button class="chip" data-game="HOLDEM" onclick="filterTables('HOLDEM', this)">HOLDEM</button>
      <button class="chip" data-game="OMAHA" onclick="filterTables('OMAHA', this)">OMAHA</button>
    </div>
    <div id="tableList"></div>
  </section>

  <section id="tab-cashier" class="hidden">
    <div class="card-box">
      <div style="font-weight:800;margin-bottom:6px">D1 Ledger (Buy-in / Cash-out түүх)</div>
      <div id="ledgerList">Ачааллаж байна...</div>
    </div>
  </section>

  <section id="tab-chat" class="hidden">
    <div class="card-box">
      <div class="chat-log" id="chatLog"></div>
      <div class="row-inp">
        <input id="chatInput" placeholder="Мессеж бичих..." />
        <button class="btn-gold" onclick="sendChat()">Илгээх</button>
      </div>
    </div>
  </section>

  <section id="tab-menu" class="hidden">
    <div class="card-box">
      <div style="font-weight:800;margin-bottom:8px">Системийн мэдээлэл</div>
      <div style="font-size:13px;color:var(--muted);line-height:1.6">
        • Cloudflare Workers + D1 (poker_db) + Durable Objects (PokerRoom)<br/>
        • Шинэ өрөөний төлөв хоосон board-оор эхэлнэ<br/>
        • Ширээ цэвэрлэх: <code>POST /api/reset?room=lexus-570</code>
      </div>
    </div>
  </section>
</div>

<nav class="nav">
  <button id="nav-home" onclick="switchTab('home')"><span>⌂</span>Үндсэн</button>
  <button id="nav-cashier" onclick="switchTab('cashier')"><span>$</span>Касс</button>
  <button id="nav-tables" onclick="switchTab('tables')"><span>♠</span>Ширээнүүд</button>
  <button id="nav-chat" onclick="switchTab('chat')"><span>✉</span>Чат</button>
  <button id="nav-menu" onclick="switchTab('menu')"><span>☰</span>Цэс</button>
</nav>

<script>
const TABLES = ${tablesJson};
let activeGame = 'ALL';

function switchTab(tab) {
  for (const id of ['home','tables','cashier','chat','menu']) {
    document.getElementById('tab-' + id).classList.toggle('hidden', id !== tab);
    document.getElementById('nav-' + id).classList.toggle('active', id === tab);
  }
  if (tab === 'tables') renderTables();
  if (tab === 'cashier') loadLedger();
  if (tab === 'chat') loadChat();
}

function filterTables(game, btn) {
  activeGame = game;
  document.querySelectorAll('.filters .chip').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  renderTables();
}

function renderTables() {
  const list = TABLES.filter(t => activeGame === 'ALL' || t.game === activeGame);
  document.getElementById('tableList').innerHTML = list.map(t =>
    '<div class="table-item">' +
      '<div>' +
        '<div class="table-name">' + t.name + '</div>' +
        '<div class="table-sub">' + t.game + ' · ' + t.limitType + ' · Stakes ' + t.stakes + ' · ' + t.seatsMax + '-max</div>' +
      '</div>' +
      '<a class="btn-gold" href="/table/' + t.id + '">Орох</a>' +
    '</div>'
  ).join('');
}

async function loadLedger() {
  const r = await fetch('/api/ledger').then(x => x.json()).catch(() => null);
  if (!r) return;
  document.getElementById('balanceText').textContent = 'MNT ' + Number(r.balance || 0).toLocaleString();
  document.getElementById('ledgerList').innerHTML = (r.rows || []).length
    ? r.rows.map(row =>
        '<div class="ledger-row"><span>#' + row.id + ' ' + (row.player_name || '') + ' (' + row.kind + ')</span><b>' + Number(row.amount || 0).toLocaleString() + '</b></div>'
      ).join('')
    : '<div style="color:var(--muted)">Бичлэг алга</div>';
}

async function loadChat() {
  const r = await fetch('/api/state?room=lexus-570').then(x => x.json()).catch(() => null);
  const chat = (r && r.state && r.state.chat) || [];
  document.getElementById('chatLog').innerHTML = chat.length
    ? chat.map(m => '<div class="msg"><b>' + m.author + '</b> <small style="opacity:.6">' + m.at + '</small><div>' + m.text + '</div></div>').join('')
    : '<div style="color:var(--muted)">Чат хоосон байна.</div>';
}

async function sendChat() {
  const inp = document.getElementById('chatInput');
  const text = inp.value.trim();
  if (!text) return;
  inp.value = '';
  await fetch('/api/chat?room=lexus-570', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ author: 'Олигарх', text })
  });
  loadChat();
}

loadLedger();
switchTab('${initialTab}');
</script>
</body>
</html>`;
}

function renderTableHtml(env = {}, meta = TABLES[0]) {
  return `<!doctype html>
<html lang="mn">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>${meta.name}</title>
<style>
  ${sharedShellStyles()}
  .topbar{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 2px}
  .top-left,.top-right{display:flex;align-items:center;gap:6px}
  .icon-btn{width:34px;height:34px;border-radius:10px;border:1.5px solid rgba(255,255,255,.65);background:rgba(20,14,28,.7);color:#fff;display:grid;place-items:center;font-weight:700;cursor:pointer;text-decoration:none}
  .pill-btn{height:32px;padding:0 12px;border-radius:999px;border:2px solid var(--pink);background:rgba(45,10,45,.75);color:#fff;font-weight:700;cursor:pointer}
  .meta-row{display:flex;justify-content:space-between;align-items:flex-start;font-size:11px;margin:4px 2px 6px}
  .hand-id{color:var(--muted)}
  .badbeat{text-align:right;line-height:1.15}
  .badbeat b{color:#ffd43b;font-size:11px}
  .badbeat span{display:block;font-size:13px;font-weight:700}
  .table-wrap{position:relative;width:100%;height:530px;margin:2px auto 8px}
  .rail{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:330px;height:490px;border-radius:170px;background:linear-gradient(180deg,#d8aa6c 0%,#8d5d2d 48%,#5a3716 100%);box-shadow:0 18px 40px rgba(0,0,0,.7);padding:16px}
  .felt{width:100%;height:100%;border-radius:156px;background:radial-gradient(circle at 50% 42%, var(--felt-top), var(--felt-bot) 78%);border:2px solid rgba(255,220,165,.28);position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:18px}
  .pot-pill{background:rgba(15,12,10,.72);border:1px solid rgba(255,215,140,.35);padding:4px 14px;border-radius:999px;font-size:13px;font-weight:700;margin-bottom:10px}
  .wm{opacity:.22;font-weight:900;letter-spacing:2px;font-size:28px;color:#f3d299;margin-bottom:8px}
  .board{display:flex;gap:6px;justify-content:center;margin:6px 0 12px;min-height:66px}
  .card{width:48px;height:68px;border-radius:7px;background:#fff;color:#111;border:1px solid #d0d7de;display:flex;flex-direction:column;justify-content:space-between;padding:4px 5px;font-weight:800}
  .card.red{color:#d92d20}
  .card .rank{font-size:14px;line-height:1}
  .card .suit{font-size:18px;align-self:center;line-height:1}
  .table-info{font-size:11px;color:rgba(255,245,230,.72);line-height:1.35;max-width:230px}
  .seat{position:absolute;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:3px;cursor:pointer;z-index:3}
  .seat-empty{width:56px;height:56px;border-radius:50%;background:rgba(25,22,28,.85);border:1.5px solid rgba(255,255,255,.35);display:grid;place-items:center;font-size:11px;font-weight:800}
  .seat-box{display:flex;flex-direction:column;align-items:center;position:relative}
  .avatar{width:50px;height:50px;border-radius:50%;border:2px solid #f0c27b;background:linear-gradient(135deg,#3b4252,#1f2430);display:grid;place-items:center;font-weight:800;font-size:15px}
  .dealer{position:absolute;right:-6px;bottom:16px;width:20px;height:20px;border-radius:50%;background:#fff;color:#111;font-size:11px;font-weight:900;display:grid;place-items:center;border:1px solid #111}
  .tag{margin-top:-6px;background:var(--panel);border:1px solid rgba(240,194,123,.65);border-radius:8px;padding:2px 8px;min-width:72px;text-align:center;line-height:1.15}
  .tag .name{font-size:11px;font-weight:700}
  .tag .stack{font-size:11px;color:#ffd43b;font-weight:700}
  .seat.active .avatar{box-shadow:0 0 0 3px var(--pink),0 0 18px var(--pink)}
  .s0{left:50%;top:93%}.s1{left:22%;top:83%}.s2{left:11%;top:57%}.s3{left:13%;top:29%}.s4{left:28%;top:10%}
  .s5{left:72%;top:10%}.s6{left:87%;top:29%}.s7{left:89%;top:57%}.s8{left:78%;top:83%}
  .controls{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;background:rgba(12,10,16,.92);border:1px solid rgba(255,255,255,.14);padding:8px;border-radius:14px}
  .act{border:0;border-radius:10px;padding:10px 6px;font-weight:800;font-size:13px;color:#fff;cursor:pointer}
  .fold{background:#c92a2a}.check{background:#343a40}.call{background:#2b8a3e}.raise{background:#d97706}
  .raise-row{display:flex;gap:6px;margin-top:6px}
  .raise-row input{flex:1;border-radius:10px;border:1px solid rgba(255,255,255,.2);background:#16131c;color:#fff;padding:8px 10px;font-weight:700}
  .modal{position:fixed;inset:0;background:rgba(0,0,0,.72);display:none;align-items:center;justify-content:center;z-index:40;padding:16px}
  .modal.open{display:flex}
  .modal-card{width:100%;max-width:340px;background:#1b1522;border:1px solid var(--gold);border-radius:16px;padding:16px}
  .modal-card input{width:100%;padding:10px;border-radius:10px;border:1px solid #444;background:#110d16;color:#fff;margin-bottom:10px}
</style>
</head>
<body>
<div class="app">
  <div class="topbar">
    <div class="top-left">
      <a class="icon-btn" href="/">⌂</a>
      <a class="pill-btn" href="/lobby" style="display:inline-flex;align-items:center">Ширээнүүд</a>
    </div>
    <div class="top-right">
      <button class="icon-btn" onclick="resetRoom()">↺</button>
      <button class="icon-btn" onclick="location.reload()">↻</button>
    </div>
  </div>
  <div class="meta-row">
    <div class="hand-id" id="handId">Hand #...</div>
    <div class="badbeat"><b>BADBEAT</b><span>7,052.94</span></div>
  </div>
  <div class="table-wrap">
    <div class="rail">
      <div class="felt">
        <div class="pot-pill" id="potText">Пот: 0</div>
        <div class="wm">POKER</div>
        <div class="board" id="board"></div>
        <div class="table-info">
          <div>${meta.name}</div>
          <div>${meta.game} ${meta.limitType} · Stakes: ${meta.stakes} · Rake: ${env.RAKE_BPS || "0"} bps</div>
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
    <button class="btn-red" onclick="openCashOut()">Cash-out</button>
  </div>
</div>

<div class="modal" id="buyModal">
  <div class="modal-card">
    <h3 id="modalTitle" style="margin:0 0 10px">Buy-in</h3>
    <input id="playerName" type="text" placeholder="Нэр" maxlength="16" />
    <input id="buyAmount" type="number" value="5000" min="100" step="100" />
    <div style="display:flex;gap:8px;justify-content:flex-end">
      <button class="act check" onclick="closeModal()">Болих</button>
      <button class="act call" onclick="confirmBuyIn()">Суух</button>
    </div>
  </div>
</div>

<nav class="nav">
  <button onclick="location.href='/'"><span>⌂</span>Үндсэн</button>
  <button onclick="location.href='/cashier'"><span>$</span>Касс</button>
  <button class="active" onclick="location.href='/lobby'"><span>♠</span>Ширээнүүд</button>
  <button onclick="location.href='/chat'"><span>✉</span>Чат</button>
  <button onclick="location.href='/menu'"><span>☰</span>Цэс</button>
</nav>

<script>
const ROOM_ID = ${JSON.stringify(meta.id)};
let selectedSeat = null;
let state = { pot: 0, handId: 0, dealer: 0, turn: null, board: [], seats: Array.from({length:9},()=>null) };

function renderBoard(cards) {
  document.getElementById('board').innerHTML = (cards || []).map(c => {
    const red = c.includes('♥') || c.includes('♦');
    return '<div class="card ' + (red?'red':'') + '"><span class="rank">' + c.slice(0,-1) + '</span><span class="suit">' + c.slice(-1) + '</span></div>';
  }).join('');
}

function renderSeats() {
  document.getElementById('seats').innerHTML = state.seats.map((p, i) => {
    const active = state.turn === i ? 'active' : '';
    if (!p) return '<div class="seat s' + i + '" onclick="openBuyIn(' + i + ')"><div class="seat-empty">СУУХ</div></div>';
    return '<div class="seat s' + i + ' ' + active + '" onclick="selectedSeat=' + i + '">' +
      '<div class="seat-box"><div class="avatar">' + (p.name||'P').slice(0,2).toUpperCase() + '</div>' +
      (state.dealer===i?'<div class="dealer">D</div>':'') +
      '<div class="tag"><div class="name">' + p.name + '</div><div class="stack">' + Number(p.stack||0).toLocaleString() + '</div></div></div></div>';
  }).join('');
}

function applyState(next) {
  state = { ...state, ...next };
  document.getElementById('potText').textContent = 'Пот: ' + Number(state.pot||0).toLocaleString();
  document.getElementById('handId').textContent = 'Hand #' + (state.handId || '');
  renderBoard(state.board);
  renderSeats();
}

function openBuyIn(i) { selectedSeat = i; document.getElementById('modalTitle').textContent = 'Суудал ' + (i+1) + ' — Buy-in'; document.getElementById('buyModal').classList.add('open'); }
function closeModal() { document.getElementById('buyModal').classList.remove('open'); }

async function confirmBuyIn() {
  const name = (document.getElementById('playerName').value || 'Player').trim();
  const amount = Number(document.getElementById('buyAmount').value || 5000);
  closeModal();
  const r = await fetch('/api/buy-in?room=' + encodeURIComponent(ROOM_ID), { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({seat:selectedSeat,name,amount}) }).then(x=>x.json()).catch(()=>null);
  if (r && r.state) applyState(r.state);
}

async function sendAction(type, amount) {
  const r = await fetch('/api/action?room=' + encodeURIComponent(ROOM_ID), { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({seat:selectedSeat,type,amount}) }).then(x=>x.json()).catch(()=>null);
  if (r && r.state) applyState(r.state);
}
function sendRaise() { sendAction('raise', Number(document.getElementById('raiseAmt').value || 2000)); }

async function openCashOut() {
  if (selectedSeat === null) return;
  const r = await fetch('/api/cash-out?room=' + encodeURIComponent(ROOM_ID), { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({seat:selectedSeat}) }).then(x=>x.json()).catch(()=>null);
  if (r && r.state) applyState(r.state);
}

async function resetRoom() {
  const r = await fetch('/api/reset?room=' + encodeURIComponent(ROOM_ID), { method:'POST' }).then(x=>x.json()).catch(()=>null);
  if (r && r.state) applyState(r.state);
}

function connectWs() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(proto + '//' + location.host + '/ws?room=' + encodeURIComponent(ROOM_ID));
  ws.onmessage = (ev) => { try { const m = JSON.parse(ev.data); if (m.state) applyState(m.state); } catch(_){} };
  ws.onclose = () => setTimeout(connectWs, 2500);
}

fetch('/api/state?room=' + encodeURIComponent(ROOM_ID)).then(r=>r.ok?r.json():null).then(d=>{ if(d&&d.state) applyState(d.state); }).catch(()=>{});
renderSeats();
connectWs();
</script>
</body>
</html>`;
}
