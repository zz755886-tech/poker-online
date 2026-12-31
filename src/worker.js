const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const encoder = new TextEncoder();

function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomHex(bytes = 16) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return hex(arr);
}

async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: encoder.encode(saltHex), iterations: 100000, hash: "SHA-256" },
    key,
    256
  );
  return hex(bits);
}

function jsonRes(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders },
  });
}

function parseCookies(req) {
  const raw = req.headers.get("cookie") || "";
  const out = {};
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

async function getSessionUser(env, req) {
  const cookies = parseCookies(req);
  const auth = req.headers.get("authorization") || "";
  const token = cookies.poker_session || (auth.startsWith("Bearer ") ? auth.slice(7).trim() : "");
  if (!token) return null;
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    "SELECT u.id, u.username, u.balance FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?"
  )
    .bind(token, now)
    .first();
  return row ? { ...row, token } : null;
}

function shuffleDeck() {
  const ranks = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];
  const suits = ["s", "h", "d", "c"];
  const deck = [];
  for (const s of suits) for (const r of ranks) deck.push(r + s);
  for (let i = deck.length - 1; i > 0; i--) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const j = buf[0] % (i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

const RANK_VAL = { "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9, T: 10, J: 11, Q: 12, K: 13, A: 14 };

function eval5(cards) {
  const vals = cards.map((c) => RANK_VAL[c[0]]).sort((a, b) => b - a);
  const suits = cards.map((c) => c[1]);
  const flush = suits.every((s) => s === suits[0]);
  const counts = {};
  for (const v of vals) counts[v] = (counts[v] || 0) + 1;
  const groups = Object.entries(counts)
    .map(([v, n]) => [Number(v), n])
    .sort((a, b) => b[1] - a[1] || b[0] - a[0]);

  let straightHigh = 0;
  const uniq = [...new Set(vals)];
  if (uniq.length === 5) {
    if (uniq[0] - uniq[4] === 4) straightHigh = uniq[0];
    else if (uniq[0] === 14 && uniq[1] === 5 && uniq[4] === 2) straightHigh = 5;
  }

  if (flush && straightHigh) return [8, straightHigh];
  if (groups[0][1] === 4) return [7, groups[0][0], groups[1][0]];
  if (groups[0][1] === 3 && groups[1][1] === 2) return [6, groups[0][0], groups[1][0]];
  if (flush) return [5, ...vals];
  if (straightHigh) return [4, straightHigh];
  if (groups[0][1] === 3) return [3, groups[0][0], ...groups.slice(1).map((g) => g[0])];
  if (groups[0][1] === 2 && groups[1][1] === 2) return [2, groups[0][0], groups[1][0], groups[2][0]];
  if (groups[0][1] === 2) return [1, groups[0][0], ...groups.slice(1).map((g) => g[0])];
  return [0, ...vals];
}

function compareScore(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x - y;
  }
  return 0;
}

function bestHand7(cards) {
  let best = null;
  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      const five = cards.filter((_, idx) => idx !== i && idx !== j);
      const score = eval5(five);
      if (!best || compareScore(score, best) > 0) best = score;
    }
  }
  return best;
}

export class PokerRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sockets = new Map();
    this.table = null;
    this.timer = null;
  }

  async loadTable() {
    if (this.table) return this.table;
    const saved = await this.state.storage.get("table");
    this.table = saved || {
      id: "main",
      smallBlind: 500,
      bigBlind: 1000,
      seats: Array.from({ length: 6 }, (_, i) => ({ seat: i, userId: null, username: null, stack: 0, folded: false, allIn: false, bet: 0, cards: [], acted: false })),
      dealer: 0,
      stage: "WAITING",
      deck: [],
      community: [],
      pot: 0,
      currentBet: 0,
      minRaise: 1000,
      turnSeat: -1,
      deadline: 0,
      lastWinner: null,
    };
    return this.table;
  }

  async saveTable() {
    await this.state.storage.put("table", this.table);
  }

  broadcast() {
    const payload = JSON.stringify({ type: "state", table: this.publicTable() });
    for (const [ws] of this.sockets) {
      try {
        ws.send(payload);
      } catch {}
    }
  }

  publicTable() {
    const t = this.table;
    return {
      id: t.id,
      smallBlind: t.smallBlind,
      bigBlind: t.bigBlind,
      stage: t.stage,
      community: t.community,
      pot: t.pot,
      currentBet: t.currentBet,
      turnSeat: t.turnSeat,
      deadline: t.deadline,
      lastWinner: t.lastWinner,
      seats: t.seats.map((s) => ({
        seat: s.seat,
        userId: s.userId,
        username: s.username,
        stack: s.stack,
        folded: s.folded,
        allIn: s.allIn,
        bet: s.bet,
        cards: t.stage === "SHOWDOWN" ? s.cards : s.cards.length ? ["??", "??"] : [],
      })),
    };
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (req.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();
      await this.loadTable();
      this.sockets.set(server, { userId: null });
      server.send(JSON.stringify({ type: "state", table: this.publicTable() }));
      server.addEventListener("message", async (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          await this.handleMessage(server, msg);
        } catch (e) {
          server.send(JSON.stringify({ type: "error", message: e.message || "Invalid message" }));
        }
      });
      server.addEventListener("close", () => this.sockets.delete(server));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname.endsWith("/state")) {
      await this.loadTable();
      return jsonRes({ table: this.publicTable() });
    }

    if (url.pathname.endsWith("/buyin") && req.method === "POST") {
      const body = await req.json();
      const res = await this.buyIn(body.userId, body.username, Number(body.amount || 0), body.seat);
      return jsonRes(res, res.ok ? 200 : 400);
    }

    if (url.pathname.endsWith("/cashout") && req.method === "POST") {
      const body = await req.json();
      const res = await this.cashOut(body.userId);
      return jsonRes(res, res.ok ? 200 : 400);
    }

    return jsonRes({ error: "Not found" }, 404);
  }

  async buyIn(userId, username, amount, preferredSeat) {
    await this.loadTable();
    if (!Number.isFinite(amount) || amount < this.table.bigBlind * 5) {
      return { ok: false, error: "Хамгийн бага buy-in " + (this.table.bigBlind * 5) };
    }
    const existing = this.table.seats.find((s) => s.userId === userId);
    if (existing) return { ok: false, error: "Та аль хэдийн ширээнд суусан байна" };

    let target = this.table.seats[preferredSeat];
    if (!target || target.userId !== null) {
      target = this.table.seats.find((s) => s.userId === null);
    }
    if (!target) return { ok: false, error: "Сул суудал алга" };

    const debit = await this.env.DB.prepare(
      "UPDATE users SET balance = balance - ? WHERE id = ? AND balance >= ?"
    )
      .bind(amount, userId, amount)
      .run();
    if ((debit.meta?.changes || 0) === 0) return { ok: false, error: "Баланс хүрэлцэхгүй байна" };

    await this.env.DB.prepare(
      "INSERT INTO transactions (user_id, type, amount, status, note) VALUES (?, 'BUY_IN', ?, 'APPROVED', 'Table buy-in')"
    )
      .bind(userId, amount)
      .run();

    target.userId = userId;
    target.username = username;
    target.stack = amount;
    target.folded = false;
    target.allIn = false;
    target.bet = 0;
    target.cards = [];
    target.acted = false;

    await this.saveTable();
    this.maybeStartHand();
    this.broadcast();
    return { ok: true, seat: target.seat, stack: target.stack };
  }

  async cashOut(userId) {
    await this.loadTable();
    const seat = this.table.seats.find((s) => s.userId === userId);
    if (!seat) return { ok: false, error: "Ширээнд суугаагүй байна" };
    if (this.table.stage !== "WAITING" && this.table.stage !== "SHOWDOWN" && !seat.folded) {
      return { ok: false, error: "Гар дууссаны дараа босно уу" };
    }
    const payout = seat.stack;
    seat.userId = null;
    seat.username = null;
    seat.stack = 0;
    seat.folded = false;
    seat.allIn = false;
    seat.bet = 0;
    seat.cards = [];
    seat.acted = false;

    if (payout > 0) {
      await this.env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(payout, userId).run();
      await this.env.DB.prepare(
        "INSERT INTO transactions (user_id, type, amount, status, note) VALUES (?, 'CASH_OUT', ?, 'APPROVED', 'Table cash-out')"
      )
        .bind(userId, payout)
        .run();
    }
    await this.saveTable();
    this.broadcast();
    return { ok: true, payout };
  }

  activeSeats() {
    return this.table.seats.filter((s) => s.userId !== null && s.stack > 0);
  }

  maybeStartHand() {
    const t = this.table;
    if (t.stage !== "WAITING" && t.stage !== "SHOWDOWN") return;
    const players = this.activeSeats();
    if (players.length < 2) {
      t.stage = "WAITING";
      return;
    }

    t.deck = shuffleDeck();
    t.community = [];
    t.pot = 0;
    t.currentBet = t.bigBlind;
    t.minRaise = t.bigBlind;
    t.lastWinner = null;

    for (const s of t.seats) {
      s.folded = s.userId === null || s.stack <= 0;
      s.allIn = false;
      s.bet = 0;
      s.cards = s.folded ? [] : [t.deck.pop(), t.deck.pop()];
      s.acted = false;
    }

    const n = t.seats.length;
    let d = t.dealer;
    for (let i = 1; i <= n; i++) {
      const idx = (d + i) % n;
      if (!t.seats[idx].folded) {
        t.dealer = idx;
        break;
      }
    }

    const sbSeat = this.nextOccupied(t.dealer);
    const bbSeat = this.nextOccupied(sbSeat);
    this.postBlind(sbSeat, t.smallBlind);
    this.postBlind(bbSeat, t.bigBlind);

    t.stage = "PREFLOP";
    t.turnSeat = this.nextToAct(bbSeat);
    t.deadline = Date.now() + 25000;
    this.armTimer();
  }

  postBlind(seatIdx, amount) {
    const s = this.table.seats[seatIdx];
    if (!s || s.userId === null) return;
    const pay = Math.min(s.stack, amount);
    s.stack -= pay;
    s.bet += pay;
    this.table.pot += pay;
    if (s.stack === 0) s.allIn = true;
  }

  nextOccupied(from) {
    const n = this.table.seats.length;
    for (let i = 1; i <= n; i++) {
      const idx = (from + i) % n;
      if (this.table.seats[idx].userId !== null && this.table.seats[idx].stack > 0) return idx;
    }
    return -1;
  }

  nextToAct(from) {
    const n = this.table.seats.length;
    for (let i = 1; i <= n; i++) {
      const idx = (from + i) % n;
      const s = this.table.seats[idx];
      if (s.userId !== null && !s.folded && !s.allIn) return idx;
    }
    return -1;
  }

  armTimer() {
    if (this.timer) clearTimeout(this.timer);
    if (this.table.turnSeat < 0) return;
    this.timer = setTimeout(async () => {
      const s = this.table.seats[this.table.turnSeat];
      if (s && s.userId !== null) await this.applyAction(s.userId, "fold", 0);
    }, 26000);
  }

  async handleMessage(ws, msg) {
    if (msg.type === "auth") {
      const user = await getSessionUser(this.env, new Request("https://local", {
        headers: { cookie: "poker_session=" + (msg.token || "") },
      }));
      if (user) this.sockets.set(ws, { userId: user.id });
      ws.send(JSON.stringify({ type: "state", table: this.publicTable() }));
      return;
    }
    if (msg.type === "action") {
      const meta = this.sockets.get(ws);
      const userId = meta?.userId || msg.userId;
      if (!userId) return;
      await this.applyAction(userId, msg.action, Number(msg.amount || 0));
    }
  }

  async applyAction(userId, action, amount) {
    await this.loadTable();
    const t = this.table;
    const seat = t.seats[t.turnSeat];
    if (!seat || seat.userId !== userId) return;

    if (action === "fold") {
      seat.folded = true;
      seat.acted = true;
    } else if (action === "check") {
      if (seat.bet < t.currentBet) return;
      seat.acted = true;
    } else if (action === "call") {
      const need = Math.min(seat.stack, t.currentBet - seat.bet);
      seat.stack -= need;
      seat.bet += need;
      t.pot += need;
      if (seat.stack === 0) seat.allIn = true;
      seat.acted = true;
    } else if (action === "raise") {
      const targetBet = Math.max(t.currentBet + t.minRaise, amount);
      const need = Math.min(seat.stack, targetBet - seat.bet);
      seat.stack -= need;
      seat.bet += need;
      t.pot += need;
      if (seat.bet > t.currentBet) {
        t.minRaise = seat.bet - t.currentBet;
        t.currentBet = seat.bet;
        for (const s of t.seats) if (s.seat !== seat.seat && !s.folded) s.acted = false;
      }
      if (seat.stack === 0) seat.allIn = true;
      seat.acted = true;
    }

    const alive = t.seats.filter((s) => s.userId !== null && !s.folded);
    if (alive.length === 1) {
      alive[0].stack += t.pot;
      t.lastWinner = { username: alive[0].username, amount: t.pot, hand: "Fold win" };
      t.stage = "SHOWDOWN";
      t.turnSeat = -1;
      await this.saveTable();
      this.broadcast();
      setTimeout(() => this.maybeStartHand(), 3000);
      return;
    }

    const pending = alive.filter((s) => !s.allIn && (!s.acted || s.bet < t.currentBet));
    if (pending.length === 0) {
      await this.advanceStreet();
    } else {
      t.turnSeat = this.nextToAct(t.turnSeat);
      t.deadline = Date.now() + 25000;
      this.armTimer();
    }

    await this.saveTable();
    this.broadcast();
  }

  async advanceStreet() {
    const t = this.table;
    for (const s of t.seats) {
      s.bet = 0;
      s.acted = false;
    }
    t.currentBet = 0;
    t.minRaise = t.bigBlind;

    if (t.stage === "PREFLOP") {
      t.stage = "FLOP";
      t.community.push(t.deck.pop(), t.deck.pop(), t.deck.pop());
    } else if (t.stage === "FLOP") {
      t.stage = "TURN";
      t.community.push(t.deck.pop());
    } else if (t.stage === "TURN") {
      t.stage = "RIVER";
      t.community.push(t.deck.pop());
    } else {
      t.stage = "SHOWDOWN";
      const contenders = t.seats.filter((s) => s.userId !== null && !s.folded);
      let bestSeat = contenders[0];
      let bestScore = bestHand7([...bestSeat.cards, ...t.community]);
      for (const s of contenders.slice(1)) {
        const sc = bestHand7([...s.cards, ...t.community]);
        if (compareScore(sc, bestScore) > 0) {
          bestScore = sc;
          bestSeat = s;
        }
      }
      bestSeat.stack += t.pot;
      t.lastWinner = { username: bestSeat.username, amount: t.pot, hand: "Tier " + bestScore[0] };
      t.turnSeat = -1;
      await this.saveTable();
      this.broadcast();
      setTimeout(() => this.maybeStartHand(), 4000);
      return;
    }

    t.turnSeat = this.nextToAct(t.dealer);
    t.deadline = Date.now() + 25000;
    this.armTimer();
  }
}

const HTML_PAGE = `<!doctype html>
<html lang="mn">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"/>
<title>Poker Online</title>
<style>
  body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0b1210;color:#eef5f2}
  .wrap{max-width:720px;margin:0 auto;padding:14px}
  .card{background:#13211d;border:1px solid #233c34;border-radius:14px;padding:14px;margin-bottom:12px}
  .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  input,select,button{padding:10px 12px;border-radius:10px;border:1px solid #2e4d43;background:#0e1815;color:#fff;font-size:14px}
  button{background:#1f9d68;border:none;font-weight:600;cursor:pointer}
  button.sec{background:#253832}
  button.warn{background:#b93838}
  .table{background:radial-gradient(circle,#195c3f,#0d3222);border:3px solid #5d4024;border-radius:999px;padding:22px;text-align:center;margin:12px 0}
  .seats{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
  .seat{background:#101c18;border:1px solid #284239;border-radius:12px;padding:10px}
  .turn{border-color:#f5c542;box-shadow:0 0 0 1px #f5c542}
  .muted{color:#9ab5ab;font-size:13px}
  .hidden{display:none}
</style>
</head>
<body>
<div class="wrap">
  <div class="card" id="authBox">
    <h3>Нэвтрэх / Бүртгүүлэх</h3>
    <div class="row">
      <input id="user" placeholder="Нэр"/>
      <input id="pass" type="password" placeholder="Нууц үг"/>
      <button onclick="auth('register')">Бүртгүүлэх</button>
      <button class="sec" onclick="auth('login')">Нэвтрэх</button>
    </div>
    <div id="authMsg" class="muted" style="margin-top:8px"></div>
  </div>

  <div id="appBox" class="hidden">
    <div class="card row" style="justify-content:space-between">
      <div><b id="meName"></b> — Баланс: <b id="meBal">0</b>₮</div>
      <div class="row">
        <a href="/admin" style="color:#7ce0b2;font-size:13px">Admin</a>
        <button class="sec" onclick="logout()">Гарах</button>
      </div>
    </div>

    <div class="card">
      <div class="row">
        <input id="buyAmt" type="number" value="5000" step="1000"/>
        <button onclick="buyIn()">Buy-in</button>
        <button class="warn" onclick="cashOut()">Cash-out</button>
      </div>
      <div class="table">
        <div class="muted" id="stageText">WAITING</div>
        <div style="font-size:20px;margin:6px 0">Pot: <b id="potText">0</b>₮</div>
        <div id="commText" style="font-size:18px;letter-spacing:4px"></div>
        <div class="muted" id="winText"></div>
      </div>
      <div class="seats" id="seatsBox"></div>
      <div class="row" style="margin-top:12px">
        <button class="warn" onclick="act('fold')">Fold</button>
        <button class="sec" onclick="act('check')">Check</button>
        <button onclick="act('call')">Call</button>
        <input id="raiseAmt" type="number" value="2000" step="1000" style="width:100px"/>
        <button onclick="act('raise')">Raise</button>
      </div>
    </div>

    <div class="card">
      <h4>Цэнэглэх / Татах хүсэлт</h4>
      <div class="row">
        <select id="txType"><option value="DEPOSIT">DEPOSIT</option><option value="WITHDRAW">WITHDRAW</option></select>
        <input id="txAmt" type="number" placeholder="Дүн" step="1000"/>
        <input id="txRef" placeholder="Гүйлгээний утга / Ref"/>
        <button onclick="createTx()">Илгээх</button>
      </div>
      <div id="txList" class="muted" style="margin-top:8px"></div>
    </div>

    <div class="card">
      <h4>Банкны данс</h4>
      <div class="row">
        <input id="bankName" placeholder="Банк"/>
        <input id="accNo" placeholder="Дансны дугаар"/>
        <input id="holder" placeholder="Эзэмшигч"/>
        <button onclick="addBank()">Нэмэх</button>
      </div>
      <div id="bankList" class="muted" style="margin-top:8px"></div>
    </div>
  </div>
</div>
<script>
let me = null, ws = null, sessionToken = "";
const api = (p, opt={}) => fetch(p, {headers:{"content-type":"application/json"}, ...opt}).then(r=>r.json());

async function auth(mode){
  const res = await api("/api/auth/"+mode, {method:"POST", body:JSON.stringify({username:user.value, password:pass.value})});
  if(res.error){ authMsg.textContent = res.error; return; }
  sessionToken = res.token || "";
  await refreshMe();
}
async function logout(){ await api("/api/auth/logout",{method:"POST"}); location.reload(); }

async function refreshMe(){
  const d = await api("/api/me");
  if(!d.user){ authBox.classList.remove("hidden"); appBox.classList.add("hidden"); return; }
  me = d.user;
  authBox.classList.add("hidden"); appBox.classList.remove("hidden");
  meName.textContent = me.username;
  meBal.textContent = me.balance;
  loadTx(); loadBanks(); connectWs();
}
function connectWs(){
  if(ws) ws.close();
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(proto + "//" + location.host + "/ws");
  ws.onopen = () => ws.send(JSON.stringify({type:"auth", token:sessionToken}));
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if(msg.type === "state") renderTable(msg.table);
  };
}
function renderTable(t){
  stageText.textContent = t.stage;
  potText.textContent = t.pot;
  commText.textContent = (t.community||[]).join(" ") || "-";
  winText.textContent = t.lastWinner ? ("Ялагч: " + t.lastWinner.username + " (+" + t.lastWinner.amount + "₮)") : "";
  seatsBox.innerHTML = t.seats.map(s =>
    '<div class="seat ' + (t.turnSeat===s.seat?"turn":"") + '">' +
      '<div><b>Суудал ' + (s.seat+1) + '</b>: ' + (s.username || "Сул") + '</div>' +
      '<div class="muted">Stack: ' + s.stack + '₮ | Bet: ' + s.bet + '₮ ' + (s.folded?"| Fold":"") + '</div>' +
      '<div>' + (s.cards||[]).join(" ") + '</div>' +
    '</div>'
  ).join("");
}
async function buyIn(){ const r = await api("/api/table/buyin",{method:"POST",body:JSON.stringify({amount:Number(buyAmt.value)})}); if(r.error) alert(r.error); refreshMe(); }
async function cashOut(){ const r = await api("/api/table/cashout",{method:"POST"}); if(r.error) alert(r.error); refreshMe(); }
function act(action){ ws && ws.send(JSON.stringify({type:"action", action, amount:Number(raiseAmt.value)})); }
async function createTx(){
  const r = await api("/api/transactions",{method:"POST",body:JSON.stringify({type:txType.value, amount:Number(txAmt.value), ref_id:txRef.value||null})});
  if(r.error) alert(r.error); else loadTx();
}
async function loadTx(){
  const d = await api("/api/transactions");
  txList.innerHTML = (d.items||[]).map(x=>"#" + x.id + " " + x.type + " " + x.amount + "₮ [" + x.status + "]").join("<br>");
}
async function addBank(){
  await api("/api/bank-accounts",{method:"POST",body:JSON.stringify({bank_name:bankName.value, account_no:accNo.value, holder_name:holder.value})});
  loadBanks();
}
async function loadBanks(){
  const d = await api("/api/bank-accounts");
  bankList.innerHTML = (d.items||[]).map(x=>"#" + x.id + " " + x.bank_name + " " + x.account_no + " (" + x.holder_name + ') <button class="sec" onclick="delBank(' + x.id + ')">x</button>').join("<br>");
}
async function delBank(id){ await api("/api/bank-accounts/"+id,{method:"DELETE"}); loadBanks(); }
refreshMe();
</script>
</body>
</html>`;

const ADMIN_PAGE = `<!doctype html>
<html lang="mn">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Admin</title></head>
<body style="font-family:system-ui;background:#111;color:#eee;padding:16px">
  <h3>Admin Panel</h3>
  <input id="key" placeholder="X-Admin-Key" style="padding:8px"/>
  <button onclick="load()">Load PENDING</button>
  <div id="list" style="margin-top:12px"></div>
<script>
async function load(){
  const r = await fetch("/api/admin/transactions?status=PENDING",{headers:{"X-Admin-Key":key.value}});
  const d = await r.json();
  if(d.error) return alert(d.error);
  list.innerHTML = (d.items||[]).map(x =>
    '<div style="border:1px solid #333;padding:8px;margin:6px 0">' +
      '#' + x.id + ' user=' + x.username + ' ' + x.type + ' <b>' + x.amount + '₮</b> ref=' + (x.ref_id||"-") +
      ' <button onclick="decide(' + x.id + ",'approve')\">Approve</button>" +
      ' <button onclick="decide(' + x.id + ",'reject')\">Reject</button>" +
    '</div>'
  ).join("");
}
async function decide(id, action){
  const r = await fetch("/api/admin/transactions/" + id + "/" + action,{method:"POST",headers:{"X-Admin-Key":key.value}});
  const d = await r.json();
  if(d.error) alert(d.error); else load();
}
</script>
</body>
</html>`;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path === "/") return new Response(HTML_PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });
    if (path === "/admin") return new Response(ADMIN_PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });

    if (path === "/ws") {
      const id = env.POKER_ROOM.idFromName("main");
      return env.POKER_ROOM.get(id).fetch(req);
    }

    if (path === "/api/auth/register" && req.method === "POST") {
      const { username, password } = await req.json();
      if (!username || !password || password.length < 4) return jsonRes({ error: "Нэр эсвэл нууц үг буруу" }, 400);
      const salt = randomHex(16);
      const hash = await hashPassword(password, salt);
      try {
        const ins = await env.DB.prepare(
          "INSERT INTO users (username, pass_hash, pass_salt, balance) VALUES (?, ?, ?, 0)"
        )
          .bind(username.trim(), hash, salt)
          .run();
        const userId = ins.meta.last_row_id;
        const token = randomHex(24);
        const exp = Math.floor(Date.now() / 1000) + 86400 * 7;
        await env.DB.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)").bind(token, userId, exp).run();
        return jsonRes({ ok: true, token }, 200, {
          "set-cookie": "poker_session=" + token + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" + (86400 * 7),
        });
      } catch {
        return jsonRes({ error: "Хэрэглэгчийн нэр бүртгэлтэй байна" }, 409);
      }
    }

    if (path === "/api/auth/login" && req.method === "POST") {
      const { username, password } = await req.json();
      const row = await env.DB.prepare("SELECT id, pass_hash, pass_salt FROM users WHERE username = ?").bind(username).first();
      if (!row) return jsonRes({ error: "Нэвтрэх мэдээлэл буруу" }, 401);
      const hash = await hashPassword(password, row.pass_salt);
      if (hash !== row.pass_hash) return jsonRes({ error: "Нэвтрэх мэдээлэл буруу" }, 401);
      const token = randomHex(24);
      const exp = Math.floor(Date.now() / 1000) + 86400 * 7;
      await env.DB.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)").bind(token, row.id, exp).run();
      return jsonRes({ ok: true, token }, 200, {
        "set-cookie": "poker_session=" + token + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" + (86400 * 7),
      });
    }

    if (path === "/api/auth/logout" && req.method === "POST") {
      const user = await getSessionUser(env, req);
      if (user?.token) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(user.token).run();
      return jsonRes({ ok: true }, 200, { "set-cookie": "poker_session=; Path=/; Max-Age=0" });
    }

    const user = await getSessionUser(env, req);

    if (path === "/api/me") return jsonRes({ user: user ? { id: user.id, username: user.username, balance: user.balance } : null });

    if (path.startsWith("/api/") && !path.startsWith("/api/admin/")) {
      if (!user) return jsonRes({ error: "Нэвтэрнэ үү" }, 401);
    }

    if (path === "/api/table/buyin" && req.method === "POST") {
      const body = await req.json();
      const room = env.POKER_ROOM.get(env.POKER_ROOM.idFromName("main"));
      return room.fetch(new Request("https://room/buyin", {
        method: "POST",
        body: JSON.stringify({ userId: user.id, username: user.username, amount: body.amount, seat: body.seat }),
      }));
    }

    if (path === "/api/table/cashout" && req.method === "POST") {
      const room = env.POKER_ROOM.get(env.POKER_ROOM.idFromName("main"));
      return room.fetch(new Request("https://room/cashout", {
        method: "POST",
        body: JSON.stringify({ userId: user.id }),
      }));
    }

    if (path === "/api/bank-accounts" && req.method === "GET") {
      const rows = await env.DB.prepare("SELECT * FROM bank_accounts WHERE user_id = ? ORDER BY id DESC").bind(user.id).all();
      return jsonRes({ items: rows.results || [] });
    }

    if (path === "/api/bank-accounts" && req.method === "POST") {
      const { bank_name, account_no, holder_name } = await req.json();
      await env.DB.prepare(
        "INSERT INTO bank_accounts (user_id, bank_name, account_no, holder_name) VALUES (?, ?, ?, ?)"
      )
        .bind(user.id, bank_name, account_no, holder_name)
        .run();
      return jsonRes({ ok: true });
    }

    if (path.startsWith("/api/bank-accounts/") && req.method === "DELETE") {
      const id = Number(path.split("/").pop());
      await env.DB.prepare("DELETE FROM bank_accounts WHERE id = ? AND user_id = ?").bind(id, user.id).run();
      return jsonRes({ ok: true });
    }

    if (path === "/api/transactions" && req.method === "GET") {
      const rows = await env.DB.prepare("SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 30").bind(user.id).all();
      return jsonRes({ items: rows.results || [] });
    }

    if (path === "/api/transactions" && req.method === "POST") {
      const { type, amount, ref_id, note } = await req.json();
      if (!["DEPOSIT", "WITHDRAW"].includes(type) || !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
        return jsonRes({ error: "Хүсэлтийн утга буруу" }, 400);
      }
      const amt = Math.floor(Number(amount));
      if (type === "WITHDRAW") {
        const upd = await env.DB.prepare("UPDATE users SET balance = balance - ? WHERE id = ? AND balance >= ?").bind(amt, user.id, amt).run();
        if ((upd.meta?.changes || 0) === 0) return jsonRes({ error: "Баланс хүрэлцэхгүй байна" }, 400);
      }
      try {
        await env.DB.prepare(
          "INSERT INTO transactions (user_id, type, amount, ref_id, status, note) VALUES (?, ?, ?, ?, 'PENDING', ?)"
        )
          .bind(user.id, type, amt, ref_id || null, note || null)
          .run();
        return jsonRes({ ok: true });
      } catch {
        return jsonRes({ error: "Давхардсан ref_id" }, 409);
      }
    }

    if (path.startsWith("/api/admin/")) {
      const adminKey = req.headers.get("X-Admin-Key") || "";
      if (!env.ADMIN_KEY || adminKey !== env.ADMIN_KEY) return jsonRes({ error: "Unauthorized" }, 401);

      if (path === "/api/admin/transactions" && req.method === "GET") {
        const status = url.searchParams.get("status") || "PENDING";
        const rows = await env.DB.prepare(
          "SELECT t.*, u.username FROM transactions t JOIN users u ON u.id = t.user_id WHERE t.status = ? ORDER BY t.id DESC LIMIT 100"
        )
          .bind(status)
          .all();
        return jsonRes({ items: rows.results || [] });
      }

      const m = path.match(/^\/api\/admin\/transactions\/(\d+)\/(approve|reject)$/);
      if (m && req.method === "POST") {
        const id = Number(m[1]);
        const decision = m[2];
        const tx = await env.DB.prepare("SELECT * FROM transactions WHERE id = ?").bind(id).first();
        if (!tx) return jsonRes({ error: "Олдсонгүй" }, 404);
        if (tx.status !== "PENDING") return jsonRes({ error: "Шийдвэрлэгдсэн байна" }, 400);

        if (decision === "approve") {
          if (tx.type === "DEPOSIT") {
            await env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(tx.amount, tx.user_id).run();
          }
          await env.DB.prepare("UPDATE transactions SET status = 'APPROVED' WHERE id = ?").bind(id).run();
        } else {
          if (tx.type === "WITHDRAW") {
            await env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(tx.amount, tx.user_id).run();
          }
          await env.DB.prepare("UPDATE transactions SET status = 'REJECTED' WHERE id = ?").bind(id).run();
        }
        return jsonRes({ ok: true });
      }
    }

    return jsonRes({ error: "Not found" }, 404);
  },
};
