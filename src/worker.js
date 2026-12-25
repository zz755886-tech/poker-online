const ADMIN_PASS = "admin123"; // Заавал өөрийн нууц үгээр солиорой

const BANK_INFO = {
  bank: "ХААН БАНК",
  holder: "П.Бат-Эрдэнэ",
  branch: "СОЁЛБААТАР",
  account: "5314473318",
  iban: "18000500",
  minAmount: 5000,
  usdtRate: 3619.6843
};

const AUTO_DEAL_DELAY_MS = 4500;
const TURN_TIMEOUT_MS = 18000;
const BADBEAT_JACKPOT = 53180.32;

const BOT_NAMES = [
  "Orlogo242", "punch11", "Mantuu111", "poni", "Uugii0703",
  "lerryxen", "Baganashdee", "Vjin9911", "Temuulen", "Nomin_E",
  "Khulan88", "Batbold_M", "Saruul_7", "Tuvshin", "Zorigoo_99",
  "Enkhjin_24", "Munkhbayar", "Anujin_K", "Boldoo88", "Suren_M"
];

const SEED_TABLES = [
  { id: "BAD209", name: '"БАДМААРАГ" $209', group: "holdem", mode: "texas", betType: "no-limit", currency: "MNT", maxPlayers: 9, sb: 2500, bb: 5000, buyIn: "75,000 / 750,000", theme: "card-dark", badges: ["NLH", "BJP", "MJP"], avgPot: 79030, pin: "" },
  { id: "OMA200", name: 'ОМАХА "БАДМААРАГ" $200', group: "omaha", mode: "omaha", betType: "pot-limit", currency: "MNT", maxPlayers: 9, sb: 2500, bb: 5000, buyIn: "75,000 / 750,000", theme: "card-red", badges: ["PLO", "BJP"], avgPot: 131581, pin: "" },
  { id: "HASH210", name: '6 card "ХАШ" $210', group: "omaha", mode: "omaha6", betType: "pot-limit", currency: "MNT", maxPlayers: 9, sb: 500, bb: 1000, buyIn: "15,000 / 150,000", theme: "card-green", badges: ["6 O"], avgPot: 20155, pin: "" },
  { id: "SUVD101", name: '6 Card "СУВД" $101', group: "omaha", mode: "omaha6", betType: "pot-limit", currency: "CGP", maxPlayers: 9, sb: 20000, bb: 40000, buyIn: "600,000 / 6,000,000", theme: "card-yellow", badges: ["6 O", "BJP"], avgPot: 0, pin: "" },
  { id: "SHUR101", name: '"ШҮР" $101', group: "holdem", mode: "texas", betType: "no-limit", currency: "MNT", maxPlayers: 9, sb: 10000, bb: 20000, buyIn: "300,000 / 3,000,000", theme: "card-dark", badges: ["NLH", "BJP", "MJP"], avgPot: 249423, pin: "" },
  { id: "OCHIR100", name: 'ОМАХА "ОЧИР-ЭРДЭНЭ" $100', group: "omaha", mode: "omaha", betType: "pot-limit", currency: "MNT", maxPlayers: 9, sb: 15000, bb: 30000, buyIn: "450,000 / 4,500,000", theme: "card-red", badges: ["PLO", "BJP"], avgPot: 0, pin: "" }
];

const SEED_TOURNAMENTS = [
  { id: "T1", title: "12-р сарын 26 21:00", subtitle: "500K FREEROLL", status: "БҮРТГЭЖ БАЙГАА", fee: "FREE", players: 7, prize: "500,000", mode: "NLH" },
  { id: "T2", title: "12-р сарын 26 17:00", subtitle: "1,000,000 ТЭМЦЭЭН", status: "БҮРТГЭЖ БАЙГАА", fee: "3,000", players: 14, prize: "1,000,000", mode: "PLO6" },
  { id: "T3", title: "12-р сарын 25 05:00", subtitle: "100K FREEROLL", status: "АМЖИЛТТАЙ", fee: "АМЖИЛТТАЙ", players: 521, prize: "100,000", mode: "NLH" }
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    if (url.pathname === "/admin") {
      return new Response(ADMIN_HTML, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    if (url.pathname === "/api/bootstrap") {
      await ensureSeeded(env.POKER_DB);
      const tables = await getAllTables(env.POKER_DB);
      const chat = (await env.POKER_DB.get("chat:main", "json")) || [
        { from: "Admin-b", text: "АНХААР ШИНЭ ДАНС: " + BANK_INFO.bank + " " + BANK_INFO.account + " (" + BANK_INFO.holder + ") IBAN " + BANK_INFO.iban + ". ГҮЙЛГЭЭНИЙ УТГА ДЭЭР ТОГЛОГЧИЙН НЭРЭЭ БИЧЭЭД ХИЙНЭ ҮҮ.", time: "06:30" }
      ];
      const tournaments = (await env.POKER_DB.get("tournaments:list", "json")) || SEED_TOURNAMENTS;
      return Response.json({ ok: true, bank: BANK_INFO, tables, chat, tournaments }, { headers: cors });
    }

    if (url.pathname === "/api/auth" && request.method === "POST") {
      const body = await request.json();
      const username = (body.username || "").trim();
      const password = (body.password || "").trim();
      if (!username || !password) return jsonErr("Нэр болон нууц үг оруулна уу", cors);

      const key = "user:" + username.toLowerCase();
      let user = await env.POKER_DB.get(key, "json");

      if (body.mode === "register") {
        if (user) return jsonErr("Энэ нэр бүртгэлтэй байна", cors);
        user = {
          username,
          password,
          email: (body.email || "").trim(),
          phone: (body.phone || "").trim(),
          bankName: (body.bankName || BANK_INFO.bank).trim(),
          bankAccount: (body.bankAccount || "").trim(),
          stars: 2,
          title: "MEMBER",
          chips: 0,
          inPlay: 0,
          history: [],
          gameHistory: []
        };
        await env.POKER_DB.put(key, JSON.stringify(user));
        return Response.json({ ok: true, user: sanitizeUser(user) }, { headers: cors });
      }

      if (!user || user.password !== password) return jsonErr("Нэр эсвэл нууц үг буруу байна", cors);
      return Response.json({ ok: true, user: sanitizeUser(user) }, { headers: cors });
    }

    if (url.pathname === "/api/deposit/request" && request.method === "POST") {
      const body = await request.json();
      const username = (body.username || "").trim();
      const amount = Number(body.amount) || 0;
      const method = body.method || "BANK";
      if (!username || amount < BANK_INFO.minAmount) {
        return jsonErr("Гүйлгээ хийх доод дүн " + BANK_INFO.minAmount.toLocaleString() + "₮", cors);
      }
      const reqItem = { id: genId(), username, amount, method, note: "Утга: " + username, status: "pending", date: nowLabel() };
      const pending = (await env.POKER_DB.get("deposits:pending", "json")) || [];
      pending.unshift(reqItem);
      await env.POKER_DB.put("deposits:pending", JSON.stringify(pending.slice(0, 150)));

      const uKey = "user:" + username.toLowerCase();
      const user = await env.POKER_DB.get(uKey, "json");
      if (user) {
        user.history = user.history || [];
        user.history.unshift({ id: reqItem.id, type: method === "CRYPTO" ? "Crypto Цэнэглэлт" : "Мөнгө Оруулах", amount, status: "Хүлээгдэж буй", note: "Утга: " + username, date: reqItem.date });
        await env.POKER_DB.put(uKey, JSON.stringify(user));
      }
      return Response.json({ ok: true, request: reqItem }, { headers: cors });
    }

    if (url.pathname === "/api/admin/deposits" && request.method === "POST") {
      const body = await request.json();
      if (body.adminPass !== ADMIN_PASS) return jsonErr("Админ нууц үг буруу", cors);
      let pending = (await env.POKER_DB.get("deposits:pending", "json")) || [];
      if (body.action === "approve") {
        const item = pending.find(x => x.id === body.id);
        if (!item) return jsonErr("Хүсэлт олдсонгүй", cors);
        pending = pending.filter(x => x.id !== body.id);
        const uKey = "user:" + item.username.toLowerCase();
        const user = await env.POKER_DB.get(uKey, "json");
        if (user) {
          user.chips = (Number(user.chips) || 0) + Number(item.amount);
          user.history = (user.history || []).map(h => h.id === item.id ? { ...h, status: "Гүйцэтгэгдсэн" } : h);
          await env.POKER_DB.put(uKey, JSON.stringify(user));
        }
        await env.POKER_DB.put("deposits:pending", JSON.stringify(pending));
      } else if (body.action === "reject") {
        const item = pending.find(x => x.id === body.id);
        pending = pending.filter(x => x.id !== body.id);
        if (item) {
          const uKey = "user:" + item.username.toLowerCase();
          const user = await env.POKER_DB.get(uKey, "json");
          if (user) {
            user.history = (user.history || []).map(h => h.id === item.id ? { ...h, status: "Татгалзсан" } : h);
            await env.POKER_DB.put(uKey, JSON.stringify(user));
          }
        }
        await env.POKER_DB.put("deposits:pending", JSON.stringify(pending));
      }
      return Response.json({ ok: true, pending }, { headers: cors });
    }

    if (url.pathname === "/api/admin/transfer" && request.method === "POST") {
      const body = await request.json();
      if (body.adminPass !== ADMIN_PASS) return jsonErr("Админ нууц үг буруу", cors);
      const username = (body.username || "").trim();
      const amount = Number(body.amount) || 0;
      if (!username || amount <= 0) return jsonErr("Тоглогчийн нэр болон зөв дүн оруулна уу", cors);
      const uKey = "user:" + username.toLowerCase();
      const user = await env.POKER_DB.get(uKey, "json");
      if (!user) return jsonErr("Хэрэглэгч олдсонгүй", cors);
      user.chips = (Number(user.chips) || 0) + amount;
      user.history = user.history || [];
      user.history.unshift({ id: genId(), type: "Админ Шилжүүлэг (Мод)", amount, status: "Гүйцэтгэгдсэн", note: "Админаас шууд олгосон", date: nowLabel() });
      await env.POKER_DB.put(uKey, JSON.stringify(user));
      return Response.json({ ok: true, username: user.username, chips: user.chips }, { headers: cors });
    }

    if (url.pathname === "/api/admin/add_bot" && request.method === "POST") {
      await ensureSeeded(env.POKER_DB);
      const body = await request.json();
      if (body.adminPass !== ADMIN_PASS) return jsonErr("Админ нууц үг буруу", cors);
      const tableId = (body.tableId || "").trim().toUpperCase();
      const table = await env.POKER_DB.get("table:" + tableId, "json");
      if (!table) return jsonErr("Ширээ олдсонгүй", cors);
      normalizeSeats9(table);

      const freeIdx = table.seats.findIndex(s => !s);
      if (freeIdx === -1) return jsonErr("Ширээ дүүрсэн байна", cors);

      const chosenName = pickBotName(table.seats, freeIdx);
      const buyInChips = Math.max(table.sb * 80, Number(body.chips) || table.sb * 80);
      table.seats[freeIdx] = {
        username: chosenName,
        chips: buyInChips,
        hand: [],
        bet: 0,
        folded: false,
        isBot: true,
        lastMove: "",
        stars: 2 + (freeIdx % 5),
        title: "PRO"
      };
      if (table.stage === "waiting") maybeAutoDeal(table);
      advanceBotTurns(table);
      armTurnTimer(table);
      await env.POKER_DB.put("table:" + tableId, JSON.stringify(table));
      return Response.json({ ok: true, tableId, seat: freeIdx, name: chosenName }, { headers: cors });
    }

    if (url.pathname === "/api/tables" && request.method === "POST") {
      await ensureSeeded(env.POKER_DB);
      const body = await request.json();
      const id = Math.random().toString(36).slice(2, 7).toUpperCase();
      const mode = ["texas", "omaha", "omaha6"].includes(body.mode) ? body.mode : "omaha6";
      const sb = Number(body.sb) || 1000;
      const t = {
        id,
        name: (body.name || (mode === "omaha6" ? '6 card "ШИРЭЭ" ' + id : "Ширээ #" + id)).slice(0, 32),
        group: mode === "texas" ? "holdem" : "omaha",
        mode,
        betType: body.betType || "pot-limit",
        currency: body.currency || "MNT",
        maxPlayers: 9,
        sb,
        bb: sb * 2,
        buyIn: (sb * 30).toLocaleString() + " / " + (sb * 300).toLocaleString(),
        theme: mode === "omaha6" ? "card-green" : (mode === "omaha" ? "card-red" : "card-dark"),
        badges: mode === "omaha6" ? ["6 O"] : (mode === "omaha" ? ["PLO", "BJP"] : ["NLH", "BJP"]),
        avgPot: 0,
        pin: (body.pin || "").trim(),
        dealerIdx: 0, pot: 0, community: [], deck: [], stage: "waiting", turnIdx: 0, autoDealAt: 0, turnExpiresAt: 0,
        actedMask: Array(9).fill(false),
        lastAction: "",
        handId: Math.floor(80000000 + Math.random() * 9000000),
        seats: Array(9).fill(null)
      };
      await env.POKER_DB.put("table:" + id, JSON.stringify(t));
      return Response.json({ ok: true, tableId: id }, { headers: cors });
    }

    if (url.pathname.startsWith("/api/table/") && request.method === "POST") {
      const id = url.pathname.split("/").pop().toUpperCase();
      const table = await env.POKER_DB.get("table:" + id, "json");
      if (!table) return jsonErr("Ширээ олдсонгүй", cors);
      normalizeSeats9(table);

      const body = await request.json();
      const username = (body.username || "Тоглогч").trim();
      const seat = Number(body.seat);
      let dirty = false;

      if (body.action === "sync") {
        if (table.pin && table.pin !== (body.pin || "").trim()) return jsonErr("PIN код буруу", cors);
        if (maybeAutoDeal(table)) {
          advanceBotTurns(table);
          armTurnTimer(table);
          dirty = true;
        } else if (checkTurnTimeout(table)) {
          dirty = true;
        } else if (advanceBotTurns(table)) {
          armTurnTimer(table);
          dirty = true;
        } else if (table.stage !== "waiting" && table.stage !== "showdown" && !table.turnExpiresAt) {
          armTurnTimer(table);
          dirty = true;
        }
      }

      if (body.action === "sit") {
        if (table.pin && table.pin !== (body.pin || "").trim()) return jsonErr("PIN код буруу", cors);
        if (seat < 0 || seat > 8 || table.seats[seat]) return jsonErr("Суудал сул биш байна", cors);
        const uKey = "user:" + username.toLowerCase();
        const user = await env.POKER_DB.get(uKey, "json");
        if (!user || (Number(user.chips) || 0) <= 0) {
          return jsonErr("Үлдэгдэл 0 байна. Эхлээд Касс хэсгээр цэнэглүүлнэ үү.", cors);
        }
        const buyInAmt = Math.min(Number(body.buyIn) || table.sb * 60, user.chips);
        user.chips -= buyInAmt;
        user.inPlay = (user.inPlay || 0) + buyInAmt;
        await env.POKER_DB.put(uKey, JSON.stringify(user));
        table.seats[seat] = {
          username,
          chips: buyInAmt,
          hand: [],
          bet: 0,
          folded: false,
          isBot: false,
          lastMove: "",
          stars: user.stars || 3,
          title: user.title || "PRO"
        };
        if (table.stage === "waiting") maybeAutoDeal(table);
        advanceBotTurns(table);
        armTurnTimer(table);
        dirty = true;
      }

      if (body.action === "stand_up") {
        const idx = table.seats.findIndex(s => s && s.username === username && !s.isBot);
        if (idx === -1) return jsonErr("Та ширээнд суугаагүй байна", cors);
        const p = table.seats[idx];
        const uKey = "user:" + username.toLowerCase();
        const user = await env.POKER_DB.get(uKey, "json");
        if (user) {
          const returnAmt = Number(p.chips) || 0;
          user.chips = (Number(user.chips) || 0) + returnAmt;
          user.inPlay = Math.max(0, (Number(user.inPlay) || 0) - returnAmt);
          await env.POKER_DB.put(uKey, JSON.stringify(user));
        }
        table.seats[idx] = null;
        if (table.seats.filter(s => s && s.chips > 0).length < 2) {
          table.stage = "waiting";
          table.pot = 0;
          table.community = [];
          table.autoDealAt = 0;
          table.turnExpiresAt = 0;
        } else {
          armTurnTimer(table);
        }
        dirty = true;
      }

      if (body.action === "player_action") {
        if (table.stage === "waiting" || table.stage === "showdown") {
          return jsonErr("Одоо нүүдэл хийх шат биш байна", cors);
        }
        const idx = table.seats.findIndex(s => s && s.username === username && !s.isBot);
        if (idx === -1) return jsonErr("Та ширээнд суугаагүй байна", cors);
        if (table.turnIdx !== idx) return jsonErr("Одоо таны ээлж биш байна", cors);

        const move = body.move === "fold" ? "fold" : (body.move === "raise" ? "raise" : "call");
        applyMoveToSeat(table, idx, move, body.amount);
        stepTurnOrStage(table);
        advanceBotTurns(table);
        armTurnTimer(table);
        dirty = true;
      }

      if (dirty) await env.POKER_DB.put("table:" + id, JSON.stringify(table));
      return Response.json({ ok: true, table: sanitizeTable(table, username) }, { headers: cors });
    }

    if (url.pathname === "/api/chat" && request.method === "POST") {
      const body = await request.json();
      const chat = (await env.POKER_DB.get("chat:main", "json")) || [];
      chat.push({ from: (body.from || "Тоглогч").slice(0, 20), text: (body.text || "").slice(0, 240), time: new Date().toTimeString().slice(0, 5) });
      await env.POKER_DB.put("chat:main", JSON.stringify(chat.slice(-80)));
      return Response.json({ ok: true, chat }, { headers: cors });
    }

    if (url.pathname === "/api/user/refresh" && request.method === "POST") {
      const body = await request.json();
      const uKey = "user:" + (body.username || "").toLowerCase();
      const user = await env.POKER_DB.get(uKey, "json");
      return Response.json({ ok: true, user: user ? sanitizeUser(user) : null }, { headers: cors });
    }

    return new Response(HTML, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
};

function jsonErr(error, cors) { return Response.json({ ok: false, error }, { status: 400, headers: cors }); }
function genId() { return String(Math.floor(10000000 + Math.random() * 89999999)); }
function nowLabel() { const d = new Date(); return (d.getMonth() + 1) + "-р сарын " + d.getDate() + " " + d.toTimeString().slice(0, 5); }
function sanitizeUser(u) { const { password, ...rest } = u; return rest; }

function normalizeSeats9(table) {
  if (!Array.isArray(table.seats) || table.seats.length < 9) {
    const old = table.seats || [];
    table.seats = Array(9).fill(null);
    for (let i = 0; i < Math.min(old.length, 9); i++) table.seats[i] = old[i];
  }
  table.maxPlayers = 9;
}

function pickBotName(seats, fallbackIdx) {
  const used = new Set((seats || []).filter(Boolean).map(s => (s.username || "").toLowerCase()));
  const pool = BOT_NAMES.filter(n => !used.has(n.toLowerCase()));
  if (pool.length > 0) return pool[Math.floor(Math.random() * pool.length)];
  return "Player_" + (fallbackIdx + 1) + "_" + Math.floor(10 + Math.random() * 89);
}

async function ensureSeeded(kv) {
  const existing = await kv.list({ prefix: "table:" });
  if (existing.keys.length === 0) {
    for (const t of SEED_TABLES) {
      await kv.put("table:" + t.id, JSON.stringify({
        ...t, dealerIdx: 0, pot: 0, community: [], deck: [], stage: "waiting", turnIdx: 0, autoDealAt: 0, turnExpiresAt: 0,
        actedMask: Array(9).fill(false), lastAction: "",
        handId: Math.floor(80000000 + Math.random() * 9000000), seats: Array(9).fill(null)
      }));
    }
  }
  if (!(await kv.get("tournaments:list"))) await kv.put("tournaments:list", JSON.stringify(SEED_TOURNAMENTS));
}

async function getAllTables(kv) {
  const list = await kv.list({ prefix: "table:" });
  const out = [];
  for (const k of list.keys) {
    const t = await kv.get(k.name, "json");
    if (t) {
      out.push({
        id: t.id, name: t.name, group: t.group, mode: t.mode, betType: t.betType,
        currency: t.currency, maxPlayers: 9, sb: t.sb, bb: t.bb,
        buyIn: t.buyIn, theme: t.theme, badges: t.badges, avgPot: t.avgPot,
        hasPin: !!t.pin, playersCount: (t.seats || []).filter(Boolean).length, stage: t.stage
      });
    }
  }
  return out;
}

function createDeck() {
  const suits = ["♠", "♥", "♦", "♣"], ranks = ["2","3","4","5","6","7","8","9","10","J","Q","K","A"], deck = [];
  for (const s of suits) for (const r of ranks) deck.push(r + s);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function nextOccupied(seats, from) {
  const n = seats.length;
  for (let k = 1; k <= n; k++) {
    const idx = (from + k) % n;
    if (seats[idx] && !seats[idx].folded && seats[idx].chips > 0) return idx;
  }
  return from;
}

function nextSeatIdx(seats, fromIdx) {
  const n = seats.length;
  for (let k = 1; k <= n; k++) {
    const idx = (fromIdx + k) % n;
    const s = seats[idx];
    if (s && !s.folded && s.chips > 0) return idx;
  }
  return -1;
}

function getMaxBet(table) {
  return Math.max(0, ...table.seats.filter(Boolean).map(s => Number(s.bet) || 0));
}

function resetRoundBets(table) {
  for (const s of table.seats) if (s) s.bet = 0;
  table.actedMask = Array(9).fill(false);
}

function isRoundComplete(table) {
  const active = table.seats.map((s, i) => ({ s, i })).filter(x => x.s && !x.s.folded && x.s.chips > 0);
  if (active.length <= 1) return true;
  const maxBet = getMaxBet(table);
  const acted = table.actedMask || Array(9).fill(false);
  return active.every(({ s, i }) => acted[i] && (Number(s.bet) || 0) === maxBet);
}

function postBlind(table, idx, amt) {
  const p = table.seats[idx];
  if (!p) return;
  const pay = Math.min(p.chips, amt);
  p.chips -= pay; p.bet = pay; table.pot += pay;
}

function dealHand(table) {
  const deck = createDeck();
  const cardCount = table.mode === "omaha6" ? 6 : (table.mode === "omaha" ? 4 : 2);
  table.handId = (table.handId || 89000000) + 1;
  table.community = [];
  table.pot = 0;
  table.stage = "preflop";
  table.autoDealAt = 0;
  table.turnExpiresAt = 0;
  table.actedMask = Array(9).fill(false);
  table.lastAction = "Шинэ гар эхэллээ";
  table.dealerIdx = nextOccupied(table.seats, table.dealerIdx || 0);
  for (const s of table.seats) {
    if (!s) continue;
    s.hand = deck.splice(0, cardCount);
    s.bet = 0;
    s.folded = false;
    s.lastMove = "";
  }
  const sbIdx = nextOccupied(table.seats, table.dealerIdx);
  const bbIdx = nextOccupied(table.seats, sbIdx);
  postBlind(table, sbIdx, table.sb);
  postBlind(table, bbIdx, table.bb);
  const firstTurn = nextSeatIdx(table.seats, bbIdx);
  table.turnIdx = firstTurn === -1 ? 0 : firstTurn;
  table.deck = deck;
}

function maybeAutoDeal(table) {
  const active = table.seats.filter(s => s && s.chips > 0);
  if (active.length < 2) {
    if (table.stage === "showdown") { table.stage = "waiting"; table.autoDealAt = 0; table.turnExpiresAt = 0; return true; }
    return false;
  }
  if (table.stage === "waiting" || (table.stage === "showdown" && (!table.autoDealAt || Date.now() >= table.autoDealAt))) {
    dealHand(table);
    return true;
  }
  return false;
}

function armTurnTimer(table) {
  if (!table || table.stage === "waiting" || table.stage === "showdown") {
    table.turnExpiresAt = 0;
    return;
  }
  const seat = table.seats[table.turnIdx];
  table.turnExpiresAt = (seat && !seat.isBot) ? (Date.now() + TURN_TIMEOUT_MS) : 0;
}

function checkTurnTimeout(table) {
  if (!table || table.stage === "waiting" || table.stage === "showdown") return false;
  if (!table.turnExpiresAt || Date.now() < table.turnExpiresAt) return false;
  const idx = table.turnIdx;
  const seat = table.seats[idx];
  if (!seat || seat.folded || seat.isBot) {
    table.turnExpiresAt = 0;
    return false;
  }
  const toCall = Math.max(0, getMaxBet(table) - (Number(seat.bet) || 0));
  applyMoveToSeat(table, idx, toCall === 0 ? "call" : "fold", 0);
  table.lastAction = seat.username + (toCall === 0 ? " Check (хугацаа)" : " Fold (хугацаа)");
  stepTurnOrStage(table);
  advanceBotTurns(table);
  armTurnTimer(table);
  return true;
}

function applyMoveToSeat(table, idx, move, raiseAmount) {
  const p = table.seats[idx];
  if (!p || p.folded) return;
  const maxBet = getMaxBet(table);
  table.actedMask = table.actedMask || Array(9).fill(false);

  if (move === "fold") {
    p.folded = true; p.lastMove = "Fold"; table.actedMask[idx] = true; table.lastAction = p.username + " Fold"; return;
  }
  if (move === "call") {
    const need = Math.min(p.chips, Math.max(0, maxBet - (Number(p.bet) || 0)));
    p.chips -= need; p.bet = (Number(p.bet) || 0) + need; table.pot += need;
    p.lastMove = need === 0 ? "Check" : "Call"; table.actedMask[idx] = true; table.lastAction = p.username + " " + p.lastMove; return;
  }
  if (move === "raise") {
    const add = Math.min(p.chips, Math.max(table.bb, Number(raiseAmount) || table.bb * 2));
    p.chips -= add; p.bet = (Number(p.bet) || 0) + add; table.pot += add;
    p.lastMove = "Raise"; table.actedMask = Array(9).fill(false); table.actedMask[idx] = true;
    table.lastAction = p.username + " Raise +" + add.toLocaleString();
  }
}

function stepTurnOrStage(table) {
  const alive = table.seats.filter(s => s && !s.folded);
  if (alive.length === 1) {
    alive[0].chips += table.pot;
    table.lastAction = alive[0].username + " потыг авлаа (" + table.pot.toLocaleString() + ")";
    table.pot = 0; table.stage = "showdown"; table.autoDealAt = Date.now() + AUTO_DEAL_DELAY_MS; table.turnExpiresAt = 0; return;
  }
  if (!isRoundComplete(table)) {
    const nextIdx = nextSeatIdx(table.seats, table.turnIdx ?? table.dealerIdx ?? 0);
    if (nextIdx !== -1) table.turnIdx = nextIdx;
    return;
  }
  resetRoundBets(table);
  if (table.stage === "preflop") { table.community = table.deck.splice(0, 3); table.stage = "flop"; }
  else if (table.stage === "flop") { table.community.push(...table.deck.splice(0, 1)); table.stage = "turn"; }
  else if (table.stage === "turn") { table.community.push(...table.deck.splice(0, 1)); table.stage = "river"; }
  else {
    table.stage = "showdown";
    const winner = alive[Math.floor(Math.random() * alive.length)];
    winner.chips += table.pot;
    table.lastAction = winner.username + " хожлоо (" + table.pot.toLocaleString() + ")";
    table.pot = 0; table.autoDealAt = Date.now() + AUTO_DEAL_DELAY_MS; table.turnExpiresAt = 0; return;
  }
  const firstToAct = nextSeatIdx(table.seats, table.dealerIdx ?? 0);
  if (firstToAct !== -1) table.turnIdx = firstToAct;
}

function advanceBotTurns(table) {
  if (!table || table.stage === "waiting" || table.stage === "showdown") return false;
  let changed = false, safety = 0;
  while (safety < 36) {
    safety++;
    const alive = table.seats.filter(s => s && !s.folded);
    if (alive.length <= 1) { stepTurnOrStage(table); changed = true; break; }
    const idx = table.turnIdx, seat = table.seats[idx];
    if (!seat || seat.folded || seat.chips <= 0) {
      const nextIdx = nextSeatIdx(table.seats, idx ?? 0);
      if (nextIdx === -1) break;
      table.turnIdx = nextIdx; changed = true; continue;
    }
    if (!seat.isBot) break;
    const toCall = Math.max(0, getMaxBet(table) - (Number(seat.bet) || 0));
    const r = Math.random();
    if (toCall > table.bb * 4 && r < 0.25) applyMoveToSeat(table, idx, "fold", 0);
    else if (r > 0.85 && seat.chips > table.bb * 3) applyMoveToSeat(table, idx, "raise", table.bb);
    else applyMoveToSeat(table, idx, "call", 0);
    stepTurnOrStage(table);
    changed = true;
    if (table.stage === "showdown") break;
  }
  return changed;
}

function sanitizeTable(table, viewer) {
  return {
    ...table, deck: undefined, serverNow: Date.now(), badbeat: BADBEAT_JACKPOT,
    seats: table.seats.map(s => !s ? null : {
      username: s.username,
      chips: s.chips,
      bet: s.bet,
      folded: s.folded,
      lastMove: s.lastMove,
      stars: s.stars,
      title: s.title,
      hand: (s.username === viewer || table.stage === "showdown") ? s.hand : s.hand.map(() => "🂠")
    })
  };
}

const ADMIN_HTML = `<!doctype html>
<html lang="mn">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>WIN PEARL — ADMIN</title>
<style>
  body { margin:0; font-family:system-ui,sans-serif; background:#141221; color:#fff; padding:16px; }
  .box { max-width:520px; margin:0 auto; background:#221f36; padding:16px; border-radius:12px; margin-bottom:14px; }
  input, select { width:100%; padding:11px; border-radius:8px; border:1px solid #3f3b5c; background:#141221; color:#fff; margin:8px 0; box-sizing:border-box; }
  .btn { border:none; border-radius:8px; padding:10px 14px; font-weight:700; cursor:pointer; color:#fff; }
  .btn-red { background:#c62828; }
  .btn-gold { background:#e5b222; color:#111; }
  .item { background:#181529; padding:12px; border-radius:10px; margin-top:10px; border-left:3px solid #e5b222; }
</style>
</head>
<body>
<div class="box">
  <h2 style="margin:0 0 8px">Админ цэнэглэлт баталгаажуулалт</h2>
  <input id="pass" type="password" placeholder="Админ нууц үг">
  <button class="btn btn-red" style="width:100%" onclick="loadReq()">ХҮСЭЛТҮҮД ТАТАХ</button>
  <div id="list"></div>
</div>
<div class="box">
  <h3 style="margin:0 0 8px">Тоглогч руу шууд мод (чип) шилжүүлэх</h3>
  <input id="tUser" placeholder="Тоглогчийн нэр (жишээ: purwee123)">
  <input id="tAmt" type="number" placeholder="Дүн (жишээ: 50000)">
  <button class="btn btn-gold" style="width:100%" onclick="sendTransfer()">ШИЛЖҮҮЛЭХ</button>
  <div id="tMsg" style="margin-top:8px;font-size:13px;color:#9ef0b8"></div>
</div>
<div class="box">
  <h3 style="margin:0 0 8px">Ширээнд тоглогч суулгах</h3>
  <select id="bTable">
    <option value="OMA200">ОМАХА "БАДМААРАГ" $200 (OMA200)</option>
    <option value="HASH210">6 card "ХАШ" $210 (HASH210)</option>
    <option value="BAD209">"БАДМААРАГ" $209 (BAD209)</option>
    <option value="SUVD101">6 Card "СУВД" $101 (SUVD101)</option>
    <option value="SHUR101">"ШҮР" $101 (SHUR101)</option>
    <option value="OCHIR100">ОМАХА "ОЧИР-ЭРДЭНЭ" $100 (OCHIR100)</option>
  </select>
  <input id="bChips" type="number" placeholder="Эхлэх чип (хоосон бол автоматаар)">
  <button class="btn btn-red" style="width:100%" onclick="addAdminBot()">ШИРЭЭНД СУУЛГАХ</button>
  <div id="bMsg" style="margin-top:8px;font-size:13px;color:#9ef0b8"></div>
</div>
<script>
async function loadReq() {
  const res = await fetch("/api/admin/deposits", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({action:"list",adminPass:pass.value}) });
  const d = await res.json(); if (!d.ok) return alert(d.error);
  list.innerHTML = (d.pending || []).map(p => '<div class="item"><b>' + p.username + '</b> — ' + Number(p.amount).toLocaleString() + '₮ <small>(' + p.date + ')</small><br><button class="btn btn-gold" style="margin-top:8px" onclick="act(\\'' + p.id + '\\',\\'approve\\')">Батлах</button> <button class="btn btn-red" style="margin-top:8px" onclick="act(\\'' + p.id + '\\',\\'reject\\')">Татгалзах</button></div>').join("") || "<p style='opacity:.7;margin-top:12px'>Хүлээгдэж буй хүсэлт алга.</p>";
}
async function act(id, action) {
  const res = await fetch("/api/admin/deposits", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({action,id,adminPass:pass.value}) });
  const d = await res.json(); if (!d.ok) return alert(d.error); loadReq();
}
async function sendTransfer() {
  const res = await fetch("/api/admin/transfer", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({adminPass:pass.value,username:tUser.value,amount:Number(tAmt.value)}) });
  const d = await res.json(); tMsg.innerText = d.ok ? (d.username + " хэрэглэгчийн үлдэгдэл " + Number(d.chips).toLocaleString() + "₮ боллоо.") : d.error;
}
async function addAdminBot() {
  const res = await fetch("/api/admin/add_bot", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({adminPass:pass.value,tableId:bTable.value,chips:Number(bChips.value)||0}) });
  const d = await res.json(); bMsg.innerText = d.ok ? (d.name + " нэртэй тоглогч " + d.tableId + " ширээний #" + (d.seat+1) + " суудалд суулаа.") : d.error;
}
</script>
</body>
</html>`;

const HTML = `<!doctype html>
<html lang="mn">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>WIN PEARL — Omaha & Texas</title>
<style>
  :root { --bg:#191729; --card:#252238; --red:#c62828; --blue:#3d448f; --gold:#e5b222; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:system-ui,sans-serif; background:var(--bg); color:#fff; padding-bottom:84px; }
  .topbar { display:flex; justify-content:space-between; align-items:center; padding:10px 12px; background:#1f1c33; border-bottom:1px solid #353054; }
  .brand { font-weight:900; line-height:1; font-size:19px; letter-spacing:1px; }
  .btn { border:none; border-radius:8px; padding:9px 12px; font-weight:700; cursor:pointer; color:#fff; }
  .btn-red { background:var(--red); }
  .btn-blue { background:var(--blue); }
  .btn-gold { background:var(--gold); color:#111; }
  .wrap { padding:10px; max-width:520px; margin:0 auto; }
  .panel { background:var(--card); border-radius:12px; padding:12px; margin-bottom:10px; }
  input, select { width:100%; padding:10px; border-radius:8px; border:1px solid #3f3b5c; background:#181629; color:#fff; margin:6px 0; font-size:14px; }
  .hero-card { background:linear-gradient(180deg,#484ea8,#33387d); border-radius:14px; padding:18px; text-align:center; margin-top:10px; }
  .t-card { display:flex; justify-content:space-between; align-items:center; border-radius:10px; margin-bottom:10px; overflow:hidden; cursor:pointer; border-left:18px solid #3c6dd6; background:#2b2742; }
  .t-card.card-red { border-left-color:#e5b222; background:#b71c1c; }
  .t-card.card-green { border-left-color:#e5b222; background:#2e7d32; }
  .t-card.card-yellow { border-left-color:#e5b222; background:#d4a000; color:#111; }
  .t-body { padding:10px 12px; flex:1; }
  .t-right { background:rgba(0,0,0,.28); padding:10px; text-align:center; min-width:125px; font-size:12px; color:#fff; }
  .badge { display:inline-block; font-size:10px; padding:2px 5px; border:1px solid rgba(255,255,255,.45); border-radius:4px; margin-right:4px; }

  /* 25958_5 ширээний дээд цэс */
  .g-topbar { display:flex; justify-content:space-between; align-items:center; padding:6px 4px 2px; gap:8px; }
  .g-top-left { display:flex; align-items:center; gap:10px; }
  .g-top-right { display:flex; align-items:center; gap:10px; }
  .g-icon { background:none; border:none; color:#fff; font-size:21px; line-height:1; cursor:pointer; padding:4px; }
  .g-pill-btn { width:64px; height:32px; border-radius:16px; border:2.5px solid #fff; background:transparent; cursor:pointer; }
  .g-plus { width:32px; height:32px; border-radius:50%; border:2.5px solid #fff; background:transparent; color:#fff; font-size:20px; font-weight:700; display:flex; align-items:center; justify-content:center; cursor:pointer; }
  .g-bb-box { text-align:right; line-height:1.15; }
  .g-bb-lbl { font-size:11px; font-weight:800; letter-spacing:.5px; color:#fff; }
  .g-bb-val { font-size:13px; font-weight:700; color:#e6e3f5; }
  .g-hand-id { font-size:12px; color:#c8c4dc; padding:0 6px 4px; }
  .drop-menu { background:#2a263f; border:1px solid #524b7a; border-radius:12px; padding:10px; margin:6px 0; }
  .drop-grid { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; }

  /* 25958_5 зууван ширээ */
  .felt { position:relative; margin:14px auto 10px; width:100%; max-width:410px; height:565px; border-radius:205px; background:radial-gradient(circle at 50% 45%,#328f4e,#184f2c); border:11px solid #d4a62a; box-shadow:0 0 0 5px #191729 inset; padding:16px; }
  .center-hud { position:absolute; top:205px; left:50%; transform:translateX(-50%); text-align:center; width:96%; pointer-events:none; }
  .pot-pill { background:rgba(0,0,0,.45); display:inline-block; padding:4px 12px; border-radius:10px; font-size:12px; color:#e8f5e9; }
  .comm-cards { display:flex; justify-content:center; gap:4px; margin-top:10px; flex-wrap:nowrap; }
  .comm-cards .card { position:relative; background:#fff; color:#111; border-radius:7px; width:56px; height:78px; padding:4px 6px; font-weight:900; box-shadow:0 4px 10px rgba(0,0,0,.45); display:flex; flex-direction:column; justify-content:space-between; }
  .comm-cards .card .c-top { font-size:17px; line-height:1; text-align:left; }
  .comm-cards .card .c-suit { font-size:32px; line-height:1; text-align:center; margin-top:-4px; }
  .card.red { color:#c62828; }

  .chip-stack-wrap { display:flex; justify-content:center; align-items:center; gap:6px; margin-top:14px; }
  .chip-disc { position:relative; width:28px; height:28px; border-radius:50%; background:radial-gradient(circle,#e53935 55%,#b71c1c 100%); border:3px dashed #fff; box-shadow:0 3px 6px rgba(0,0,0,.5); display:inline-flex; align-items:center; justify-content:center; font-size:10px; font-weight:900; color:#fff; }
  .chip-amt-txt { font-size:12px; font-weight:800; color:#fff; text-shadow:0 1px 3px #000; }

  .t-title-main { font-size:14px; font-weight:800; color:#ff9e64; margin-top:6px; letter-spacing:.3px; }
  .t-title-sub { font-size:13px; font-weight:600; color:#a5d6a7; margin-top:2px; }
  .t-stakes { font-size:13px; color:#d7e8dc; margin-top:2px; }
  .t-timer { font-size:11px; color:#ffd54f; margin-top:4px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }

  /* Суудлууд (25958_5 хэв маяг) */
  .seat { position:absolute; width:108px; text-align:center; transform:translate(-50%,-50%); font-size:10px; }
  .seat-btn { width:64px; height:64px; border-radius:50%; border:2px solid #8d87ab; background:rgba(66,61,94,.78); color:#e4e2f0; font-weight:700; font-size:11px; cursor:pointer; }
  .seat-card { position:relative; background:rgba(20,18,32,.92); border-radius:10px; padding:5px 6px; border:1px solid #484266; }
  .seat-card.turn { border-color:#4ef08a; box-shadow:0 0 12px rgba(78,240,138,.85); }
  .avatar-wrap { position:relative; width:46px; height:46px; margin:0 auto 3px; }
  .avatar-circle { width:46px; height:46px; border-radius:50%; background:linear-gradient(135deg,#3d448f,#1f1c33); border:2px solid #9fa8da; display:flex; align-items:center; justify-content:center; font-size:16px; font-weight:900; color:#fff; }
  .fold-overlay { position:absolute; inset:0; border-radius:50%; background:rgba(0,0,0,.62); color:#eee; font-size:10px; font-weight:800; display:flex; align-items:center; justify-content:center; }
  .hand-stack { position:absolute; left:-18px; top:4px; display:flex; }
  .mini-back { width:13px; height:22px; border-radius:2px; background:linear-gradient(135deg,#3f51b5,#1a237e); border:1px solid #cfd8dc; margin-left:-7px; }
  .dealer-chip { position:absolute; right:-4px; bottom:-2px; width:19px; height:19px; border-radius:50%; background:#fff; color:#111; font-weight:900; font-size:11px; display:flex; align-items:center; justify-content:center; border:1.5px solid #222; }
  .seat-name { font-size:11px; font-weight:700; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .seat-chips { font-size:11px; color:#d0cde0; }
  .stars { color:#ff6b6b; font-size:9px; letter-spacing:-1px; line-height:1; margin-top:1px; }
  .cards { display:flex; justify-content:center; gap:2px; flex-wrap:wrap; max-width:96px; margin:3px auto 0; }
  .card.mini { background:#fff; color:#111; border-radius:3px; padding:1px 3px; font-weight:800; font-size:9px; }

  /* Доод булангийн товчнууд & нүүдэл */
  .action-bar { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-top:6px; }
  .corner-btn { position:fixed; bottom:66px; z-index:25; width:44px; height:36px; border-radius:8px; border:none; font-weight:800; cursor:pointer; color:#fff; font-size:16px; }
  .doc-badge { position:relative; }
  .doc-count { position:absolute; top:-6px; right:-6px; background:#3d448f; color:#fff; font-size:10px; font-weight:800; padding:1px 4px; border-radius:6px; }
  .sit-hint { text-align:center; color:#c8c4dc; font-size:13px; line-height:1.35; margin:14px 0 6px; }

  .tabs { display:grid; grid-template-columns:repeat(4,1fr); gap:4px; background:#141221; padding:6px; border-radius:10px; margin-bottom:10px; }
  .tab { padding:8px 4px; text-align:center; border-radius:8px; font-size:11px; font-weight:700; cursor:pointer; background:#26233b; }
  .tab.active { background:var(--gold); color:#111; }
  .bank-box { background:#fff; color:#111; border-radius:14px; padding:14px; text-align:center; margin:12px 0; }
  .bank-dark { background:#111; color:#fff; border-radius:12px; padding:12px; margin-top:8px; }
  .bottom-nav { position:fixed; bottom:0; left:0; right:0; display:grid; grid-template-columns:repeat(5,1fr); background:#181529; border-top:1px solid #353054; z-index:20; }
  .nav-item { padding:8px 4px; text-align:center; font-size:11px; cursor:pointer; color:#b8b4d4; }
  .nav-item.active { background:#353054; color:#fff; font-weight:700; }
  .drawer { position:fixed; top:0; right:0; bottom:0; width:84%; max-width:340px; background:#29263d; z-index:50; padding:16px; overflow:auto; box-shadow:-10px 0 30px rgba(0,0,0,.6); }
  .menu-row { padding:13px 6px; border-bottom:1px solid #3c3857; cursor:pointer; font-weight:600; }
  .modal-bg { position:fixed; inset:0; background:rgba(0,0,0,.75); z-index:60; display:flex; align-items:center; justify-content:center; padding:14px; }
  .modal-card { width:100%; max-width:440px; background:#1e1b30; border:1px solid #443f66; border-radius:14px; padding:16px; max-height:90vh; overflow:auto; }
  .hidden { display:none; }
  .chat-msg { background:#1d1a30; padding:10px; border-radius:10px; margin-bottom:8px; border-left:3px solid var(--gold); font-size:14px; }
</style>
</head>
<body>
<div class="topbar" id="mainTopbar">
  <div><div class="brand">WIN<br>PEARL</div><small style="color:#9ef0b8">● 98 &nbsp; ◉ 156</small></div>
  <div id="topUserBox"><button class="btn btn-red" onclick="openAuth('login')">НЭВТРЭХ</button></div>
</div>

<div id="authModal" class="modal-bg hidden">
  <div class="modal-card">
    <div style="display:flex;justify-content:space-between;align-items:center">
      <h3 id="authTitle" style="margin:0">НЭВТРЭХ</h3>
      <button class="btn btn-blue" onclick="closeAuth()">✕</button>
    </div>
    <div id="loginForm">
      <input id="lUser" placeholder="нэр">
      <input id="lPass" type="password" placeholder="Нууц үг">
      <button class="btn btn-red" style="width:100%" onclick="doAuth('login')">НЭВТРЭХ</button>
      <button class="btn btn-blue" style="width:100%;margin-top:8px" onclick="switchAuth('register')">БҮРТГҮҮЛЭХ</button>
      <button class="btn btn-blue" style="width:100%;margin-top:8px" onclick="closeAuth()">ЦУЦЛАХ</button>
    </div>
    <div id="regForm" class="hidden">
      <input id="rUser" placeholder="Тоглох нэр *">
      <input id="rEmail" placeholder="Цахим шуудан *">
      <input id="rPass" type="password" placeholder="Нууц үг *">
      <input id="rPhone" placeholder="+976-__-__-____">
      <input id="rBankAcc" placeholder="Банкны дансны дугаар *">
      <label style="display:flex;align-items:center;gap:8px;margin:8px 0;font-size:14px"><input id="age18" type="checkbox" style="width:auto"> 18+ настай *</label>
      <button class="btn btn-red" style="width:100%" onclick="doAuth('register')">БҮРТГҮҮЛЭХ</button>
      <button class="btn btn-blue" style="width:100%;margin-top:8px" onclick="switchAuth('login')">БУЦАХ</button>
    </div>
  </div>
</div>

<div id="view-home" class="wrap">
  <div class="panel" style="display:flex;justify-content:space-between;align-items:center">
    <button class="btn btn-red" onclick="goTab('cash')">КАСС</button>
    <div><b id="balMNT">0</b> MNT</div>
    <button class="btn btn-blue" onclick="goTab('tables')">›</button>
  </div>
  <div class="hero-card">
    <h3 style="margin:0">💼 БЭЛЭН МӨНГӨНИЙ ШИРЭЭ</h3>
    <p style="margin:8px 0;font-size:14px">Game Group: All • Валют: MNT • Бооцооны төрөл: Аль ч</p>
    <button class="btn btn-red" style="width:100%" onclick="goTab('tables')">ШИРЭЭНҮҮДИЙГ ХАРУУЛАХ</button>
  </div>
  <div class="hero-card" style="background:linear-gradient(180deg,#3a3f85,#26295c)">
    <h3 style="margin:0">🏆 ТЭМЦЭЭН</h3>
    <button class="btn btn-red" style="width:100%;margin-top:8px" onclick="goTab('tournaments')">ТЭМЦЭЭНҮҮДИЙГ ХАРУУЛАХ</button>
  </div>
</div>

<div id="view-tables" class="wrap hidden">
  <div class="panel">
    <div style="display:flex;gap:6px">
      <input id="tSearch" placeholder="Хайх" oninput="renderTables()" style="margin:0">
      <button class="btn btn-gold" onclick="createTableModal()">+ Шинэ</button>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:6px">
      <select id="fGroup" onchange="renderTables()"><option value="all">Group: All</option><option value="holdem">ХОЛДЭМ</option><option value="omaha">Omaha</option></select>
      <select id="fCurrency" onchange="renderTables()"><option value="all">Валют: Аль ч</option><option value="MNT">MNT</option><option value="CGP">CGP</option></select>
    </div>
  </div>
  <div id="tablesList"></div>
</div>

<div id="view-game" class="wrap hidden">
  <div class="g-topbar">
    <div class="g-top-left">
      <button class="g-icon" title="Лобби" onclick="goTab('tables')">⌂</button>
      <button class="g-pill-btn" title="Ширээ сэлгэх" onclick="goTab('tables')"></button>
      <button class="g-plus" title="Шинэ ширээ" onclick="createTableModal()">+</button>
    </div>
    <div class="g-top-right">
      <button class="g-icon" title="Мэдээлэл" onclick="alert(gName.innerText + '\\n' + gStakes.innerText)">ⓘ</button>
      <button class="g-icon" title="Касс" onclick="goTab('cash')">⚙</button>
      <button class="g-icon" title="Цэс" onclick="toggleTableMenu()">☰</button>
      <div class="g-bb-box">
        <div class="g-bb-lbl">BADBEAT</div>
        <div class="g-bb-val" id="gBadbeat">53,180.32</div>
      </div>
    </div>
  </div>
  <div class="g-hand-id" id="gMeta">Hand #89099264</div>

  <div id="tableMenu" class="drop-menu hidden">
    <div class="drop-grid">
      <button class="btn btn-red" onclick="tableCmd('stand_up');toggleTableMenu(false)">Суудлаас босох</button>
      <button class="btn btn-blue" onclick="goTab('tables');toggleTableMenu(false)">Лобби</button>
      <button class="btn btn-gold" onclick="goTab('cash');toggleTableMenu(false)">Касс</button>
    </div>
  </div>

  <div class="felt">
    <div class="center-hud">
      <div class="pot-pill">Пот: <b id="gPot">10,000</b></div>
      <div class="comm-cards" id="gComm"></div>
      <div class="chip-stack-wrap">
        <span class="chip-disc"></span>
        <span class="chip-disc" style="margin-left:-14px"></span>
        <span class="chip-amt-txt" id="gChipPot">7.5K / 10K</span>
      </div>
      <div class="t-title-main" id="gName">🔥 ОМАХА "БАДМААРАГ" $200</div>
      <div class="t-title-sub" id="gTitleLine">Омаха Пот лимит</div>
      <div class="t-stakes" id="gStakes">Stakes: 2,500/5,000</div>
      <div class="t-timer" id="gTimer"></div>
    </div>
    <div id="seatsLayer"></div>
  </div>

  <div class="action-bar">
    <button class="btn btn-blue" onclick="playerMove('fold')">Fold</button>
    <button class="btn btn-blue" onclick="playerMove('call')">Call / Check</button>
    <button class="btn btn-red" onclick="playerMove('raise')">Raise</button>
  </div>
  <div class="sit-hint">СУУХ гэсэн дээр<br>дарж сууна уу</div>

  <button class="corner-btn" style="left:12px;bottom:112px;background:#c62828" onclick="goTab('chat')">💬</button>
  <button class="corner-btn doc-badge" style="left:12px;bottom:66px;background:#3d448f" onclick="goTab('cash')">📄<span class="doc-count">2</span></button>
  <button class="corner-btn" style="right:12px;bottom:66px;background:#3d448f" onclick="toggleTableMenu()">✓</button>
</div>

<div id="view-cash" class="wrap hidden">
  <div class="tabs">
    <div class="tab active" id="tab-dep" onclick="cashTab('dep')">BANK<br>DEPOSIT</div>
    <div class="tab" id="tab-crypto" onclick="cashTab('crypto')">CRYPTO<br>DEPOSIT</div>
    <div class="tab" id="tab-hist" onclick="cashTab('hist')">ТҮҮХ</div>
    <div class="tab" id="tab-stat" onclick="cashTab('stat')">ТӨЛӨВ</div>
  </div>
  <div id="cash-dep" class="panel" style="background:#0e0e0e">
    <div class="bank-box">
      <b>ЦЭНЭГ ХИЙХ ДАНС</b>
      <div class="bank-dark">
        <div>ХААН БАНК - (СОЁЛБААТАР) • доод дүн 5,000₮</div>
        <div style="font-size:24px;font-weight:900;margin:6px 0" id="bankAccTxt"></div>
        <button class="btn btn-blue" onclick="copyTxt(STATE.bank.account)">Хуулах</button>
      </div>
      <div class="bank-dark">IBAN: <b id="bankIbanTxt"></b></div>
    </div>
    <p style="font-size:13px;text-align:center;color:#ffd54f">Гүйлгээний утга дээр зөвхөн өөрийн <b>Тоглогчийн нэрийг</b> бичнэ үү.</p>
    <input id="depAmt" type="number" placeholder="Дүн (жишээ: 10000)">
    <button class="btn btn-gold" style="width:100%" onclick="sendDeposit('BANK')">ЦЭНЭГЛЭЛТ ИЛГЭЭХ</button>
    <div id="depMsg" style="margin-top:8px;font-size:13px;color:#9ef0b8"></div>
  </div>
  <div id="cash-crypto" class="panel hidden" style="background:#0e0e0e">
    <input id="cryAmt" type="number" placeholder="Орлого хийх дүн (MNT)">
    <button class="btn btn-red" style="width:100%" onclick="sendDeposit('CRYPTO')">ЦЭНЭГЛЭЛТ</button>
  </div>
  <div id="cash-hist" class="panel hidden"></div>
  <div id="cash-stat" class="panel hidden"></div>
</div>

<div id="view-tournaments" class="wrap hidden"><div id="tourList"></div></div>
<div id="view-chat" class="wrap hidden">
  <div class="panel" style="display:flex;gap:6px">
    <input id="chatInp" placeholder="Мессеж бичих..." style="margin:0">
    <button class="btn btn-gold" onclick="sendChat()">➤</button>
  </div>
  <div id="chatBox"></div>
</div>

<div id="drawer" class="drawer hidden">
  <div style="display:flex;justify-content:space-between;align-items:center"><b>← БУЦАХ</b><button class="btn btn-blue" onclick="toggleDrawer(false)">✕</button></div>
  <div class="menu-row" onclick="goTab('tables');toggleDrawer(false)">💼 БЭЛЭН МӨНГӨНИЙ ШИРЭЭ</div>
  <div class="menu-row" onclick="goTab('tournaments');toggleDrawer(false)">🏆 ТЭМЦЭЭН</div>
  <div class="menu-row" onclick="goTab('cash');cashTab('hist');toggleDrawer(false)">🕒 Тоглолтын түүх</div>
  <div class="menu-row" onclick="location.href='/admin'">🛡️ Админ самбар (/admin)</div>
  <div class="menu-row" style="color:#ff8a80" onclick="logout()">↪ Системээс гарах</div>
</div>

<div class="bottom-nav">
  <div class="nav-item active" data-tab="home" onclick="goTab('home')">Үндсэн<br>дэлгэц</div>
  <div class="nav-item" data-tab="cash" onclick="goTab('cash')">Мөнгөний<br>Касс</div>
  <div class="nav-item" data-tab="tables" onclick="goTab('tables')">Ширээнүүд</div>
  <div class="nav-item" data-tab="chat" onclick="goTab('chat')">Чат</div>
  <div class="nav-item" onclick="toggleDrawer(true)">Цэс</div>
</div>

<script>
let STATE = { user:null, tables:[], chat:[], tournaments:[], currentTable:null, currentTableObj:null, bank:null, clockOffset:0 };
const SEAT_POS = [
  {left:"50%",top:"96%"}, {left:"22%",top:"83%"}, {left:"14%",top:"63%"},
  {left:"14%",top:"35%"}, {left:"22%",top:"14%"}, {left:"78%",top:"14%"},
  {left:"86%",top:"35%"}, {left:"86%",top:"63%"}, {left:"78%",top:"83%"}
];

async function bootstrap() {
  const d = await (await fetch("/api/bootstrap")).json();
  STATE.tables=d.tables||[]; STATE.chat=d.chat||[]; STATE.tournaments=d.tournaments||[]; STATE.bank=d.bank;
  bankAccTxt.innerText=d.bank.account; bankIbanTxt.innerText=d.bank.iban;
  const saved=localStorage.getItem("wp_user"); if(saved){ STATE.user=JSON.parse(saved); refreshUser(); }
  renderTopUser(); renderTables(); renderChat(); renderTournaments();
}
function renderTopUser() {
  if(STATE.user){
    topUserBox.innerHTML='<span style="margin-right:8px"><b>' + STATE.user.username + '</b></span><button class="btn btn-blue" onclick="goTab(\\'cash\\')">' + Number(STATE.user.chips||0).toLocaleString() + '</button>';
    balMNT.innerText=Number(STATE.user.chips||0).toLocaleString();
  } else {
    topUserBox.innerHTML='<button class="btn btn-red" onclick="openAuth(\\'login\\')">НЭВТРЭХ</button>';
    balMNT.innerText="0";
  }
}
function openAuth(m){ authModal.classList.remove("hidden"); switchAuth(m); }
function closeAuth(){ authModal.classList.add("hidden"); }
function switchAuth(m){ authTitle.innerText=m==="register"?"БҮРТГҮҮЛЭХ":"НЭВТРЭХ"; loginForm.classList.toggle("hidden",m!=="login"); regForm.classList.toggle("hidden",m!=="register"); }
async function doAuth(mode){
  if(mode==="register" && !age18.checked) return alert("18+ настай эсэхээ баталгаажуулна уу.");
  const payload = mode==="register" ? {mode:"register",username:rUser.value,email:rEmail.value,password:rPass.value,phone:rPhone.value,bankAccount:rBankAcc.value} : {mode:"login",username:lUser.value,password:lPass.value};
  const d = await (await fetch("/api/auth",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)})).json();
  if(!d.ok) return alert(d.error);
  STATE.user=d.user; localStorage.setItem("wp_user",JSON.stringify(d.user)); closeAuth(); renderTopUser();
}
function logout(){ STATE.user=null; localStorage.removeItem("wp_user"); toggleDrawer(false); renderTopUser(); }
function copyTxt(t){ if(navigator.clipboard) navigator.clipboard.writeText(String(t)); alert("Хуулагдлаа: "+t); }
function goTab(tab){
  ["home","tables","game","cash","tournaments","chat"].forEach(v=>document.getElementById("view-"+v).classList.toggle("hidden",v!==tab));
  mainTopbar.classList.toggle("hidden", tab==="game");
  document.querySelectorAll(".nav-item").forEach(el=>el.classList.toggle("active",el.dataset.tab===tab));
  if(tab==="cash") renderCashTabs();
}
function toggleDrawer(s){ drawer.classList.toggle("hidden",!s); }
function toggleTableMenu(force){ if(typeof force==="boolean") tableMenu.classList.toggle("hidden",!force); else tableMenu.classList.toggle("hidden"); }
function fmtShort(n){ n=Number(n||0); if(n>=1000000) return (n/1000000).toFixed(1)+"M"; if(n>=1000) return (n/1000).toFixed(1).replace(/\\.0$/,"")+"K"; return String(n); }
function fmtMoney2(n){ return Number(n||0).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2}); }

function renderTables(){
  const q=(tSearch.value||"").toLowerCase(), grp=fGroup.value, cur=fCurrency.value;
  tablesList.innerHTML=STATE.tables.filter(t=>(!q||t.name.toLowerCase().includes(q))&&(grp==="all"||t.group===grp)&&(cur==="all"||t.currency===cur)).map(function(t){
    return '<div class="t-card ' + (t.theme||"") + '" onclick="enterTable(\\'' + t.id + '\\',' + t.hasPin + ')">'
      + '<div class="t-body"><b>' + t.name + '</b><br><small>Avg.Pot: ' + Number(t.avgPot||0).toLocaleString() + ' • ' + t.playersCount + '/' + t.maxPlayers + '</small><br>'
      + '<div style="margin-top:5px">' + (t.badges||[]).map(function(b){ return '<span class="badge">' + b + '</span>'; }).join("") + '</div></div>'
      + '<div class="t-right"><div>BLINDS</div><b>' + t.sb.toLocaleString() + '/' + t.bb.toLocaleString() + '</b><div style="margin-top:4px">BUY IN: ' + t.buyIn + '</div></div></div>';
  }).join("");
}
async function createTableModal(){
  const name=prompt("Ширээний нэр:",'6 card "НАЙЗУУД"'); if(!name) return;
  const mode=prompt("Горим: omaha6 / omaha / texas","omaha6")||"omaha6";
  const pin=prompt("PIN код (хоосон байж болно):","")||"";
  const d=await (await fetch("/api/tables",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name,mode,pin,sb:1000})})).json();
  if(d.ok){ await bootstrap(); enterTable(d.tableId,false,pin); }
}
async function enterTable(id,hasPin,presetPin=""){
  if(!STATE.user) return openAuth("login");
  const pin=presetPin||(hasPin?prompt("PIN код:"):"");
  const d=await (await fetch("/api/table/"+id,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"sync",username:STATE.user.username,pin})})).json();
  if(!d.ok) return alert(d.error);
  STATE.currentTable=id; goTab("game"); renderTable(d.table);
}
function renderTable(t){
  STATE.currentTableObj=t;
  if(t.serverNow) STATE.clockOffset = t.serverNow - Date.now();

  gName.innerText="🔥 " + t.name;
  gMeta.innerText="Hand #" + t.handId;
  gBadbeat.innerText=fmtMoney2(t.badbeat||53180.32);
  gPot.innerText=Number(t.pot||0).toLocaleString();
  const potNum = Number(t.pot||0);
  gChipPot.innerText = potNum > 0 ? (fmtShort(potNum*0.75) + " / " + fmtShort(potNum)) : "0";
  gTitleLine.innerText=(t.mode==="texas"?"Холдэм":"Омаха Пот лимит");
  gStakes.innerText="Stakes: " + t.sb.toLocaleString() + "/" + t.bb.toLocaleString();
  updateCountdownText();
  gComm.innerHTML=(t.community||[]).map(commCardHtml).join("");

  seatsLayer.innerHTML=(t.seats||[]).slice(0,9).map(function(s,i){
    const pos=SEAT_POS[i];
    if(!s) return '<div class="seat" style="left:' + pos.left + ';top:' + pos.top + '"><button class="seat-btn" onclick="sit(' + i + ')">СУУХ</button></div>';
    const hasHidden = (s.hand||[]).some(c => c === "🂠");
    const isTurn = (t.stage !== "waiting" && t.stage !== "showdown" && i === t.turnIdx && !s.folded);
    const stars = "★".repeat(Math.max(1, Math.min(6, Number(s.stars)||3)));
    const initials = (s.username||"P").slice(0,2).toUpperCase();
    const backCount = Math.min(4, (s.hand||[]).length || 4);
    const stackHtml = hasHidden ? '<div class="hand-stack">' + Array.from({length:backCount}).map(()=>'<span class="mini-back"></span>').join("") + '</div>' : '';
    const openCardsHtml = !hasHidden ? '<div class="cards">' + (s.hand||[]).map(c=>'<span class="card mini ' + ((c.includes("♥")||c.includes("♦"))?'red':'') + '">' + c + '</span>').join("") + '</div>' : '';
    return '<div class="seat" style="left:' + pos.left + ';top:' + pos.top + '">'
      + '<div class="seat-card ' + (isTurn?'turn':'') + '">'
      + '<div class="avatar-wrap">'
      + stackHtml
      + '<div class="avatar-circle">' + initials + '</div>'
      + (s.folded ? '<div class="fold-overlay">Fold</div>' : '')
      + (i===t.dealerIdx ? '<div class="dealer-chip">D</div>' : '')
      + '</div>'
      + '<div class="seat-name">' + s.username + '</div>'
      + '<div class="seat-chips">' + fmtMoney2(s.chips) + '</div>'
      + '<div class="stars">' + stars + '</div>'
      + openCardsHtml
      + '</div></div>';
  }).join("");
}
function updateCountdownText(){
  const t = STATE.currentTableObj;
  if(!t){ gTimer.innerText=""; return; }
  const now = Date.now() + STATE.clockOffset;
  if(t.stage === "showdown" && t.autoDealAt){
    const leftSec = Math.max(0, Math.ceil((t.autoDealAt - now) / 1000));
    gTimer.innerText = leftSec > 0 ? ("Дараагийн гар " + leftSec + "с") : "";
    return;
  }
  if(t.stage !== "waiting" && t.turnExpiresAt){
    const leftSec = Math.max(0, Math.ceil((t.turnExpiresAt - now) / 1000));
    const turnSeat = (t.seats || [])[t.turnIdx];
    const isMine = STATE.user && turnSeat && turnSeat.username === STATE.user.username;
    gTimer.innerText = isMine ? ("Ээлж: " + leftSec + "с") : (t.lastAction || "");
    return;
  }
  gTimer.innerText = t.lastAction || "";
}
function commCardHtml(c){
  const suit = c.slice(-1);
  const rank = c.slice(0, -1);
  const red = suit === "♥" || suit === "♦";
  return '<span class="card ' + (red?'red':'') + '"><span class="c-top">' + rank + '</span><span class="c-suit">' + suit + '</span></span>';
}
async function sit(seat){ const d=await (await fetch("/api/table/"+STATE.currentTable,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"sit",username:STATE.user.username,seat})})).json(); if(!d.ok) return alert(d.error); renderTable(d.table); refreshUser(); }
async function tableCmd(action){ const d=await (await fetch("/api/table/"+STATE.currentTable,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,username:STATE.user.username})})).json(); if(!d.ok) return alert(d.error); renderTable(d.table); if(action==="stand_up") refreshUser(); }
async function playerMove(move){ const d=await (await fetch("/api/table/"+STATE.currentTable,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"player_action",move,amount:2000,username:STATE.user.username})})).json(); if(!d.ok) return alert(d.error); renderTable(d.table); refreshUser(); }
function cashTab(name){ ["dep","crypto","hist","stat"].forEach(k=>{ document.getElementById("tab-"+k).classList.toggle("active",k===name); document.getElementById("cash-"+k).classList.toggle("hidden",k!==name); }); renderCashTabs(); }
function renderCashTabs(){
  const u=STATE.user, hist=(u&&u.history)||[];
  document.getElementById("cash-hist").innerHTML=hist.length?hist.map(function(h){ return '<div class="chat-msg"><b>+ ' + h.type + '</b> • ' + Number(h.amount).toLocaleString() + '₮<br><small>ID: ' + h.id + ' • ' + h.date + ' • ' + h.status + '</small></div>'; }).join(""):"Түүх хоосон.";
  const avail=u?Number(u.chips||0):0, inPlay=u?Number(u.inPlay||0):0;
  document.getElementById("cash-stat").innerHTML='<table style="width:100%;font-size:14px"><tr><th>Валют</th><th>Боломжит</th><th>Тоглож буй</th><th>Нийт</th></tr><tr><td>MNT</td><td>' + avail.toLocaleString() + '</td><td>' + inPlay.toLocaleString() + '</td><td>' + (avail+inPlay).toLocaleString() + '</td></tr></table>';
}
async function sendDeposit(method){
  if(!STATE.user) return openAuth("login");
  const amount=Number(method==="CRYPTO"?cryAmt.value:depAmt.value);
  const d=await (await fetch("/api/deposit/request",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username:STATE.user.username,amount,method})})).json();
  depMsg.innerText=d.ok?"Хүсэлт илгээгдлээ (ID: " + d.request.id + "). Админ батлахад чип орно.":d.error;
  refreshUser();
}
async function refreshUser(){ if(!STATE.user) return; const d=await (await fetch("/api/user/refresh",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username:STATE.user.username})})).json(); if(d.user){ STATE.user=d.user; localStorage.setItem("wp_user",JSON.stringify(d.user)); renderTopUser(); renderCashTabs(); } }
function renderTournaments(){ tourList.innerHTML=STATE.tournaments.map(function(t){ return '<div class="t-card ' + (t.status==='БҮРТГЭЖ БАЙГАА'?'card-green':'card-dark') + '"><div class="t-body"><b>' + t.title + '</b><br><small>' + t.subtitle + ' • ' + t.mode + '</small></div><div class="t-right"><b>' + t.fee + '</b><br><small>🏆 ' + t.prize + '</small></div></div>'; }).join(""); }
function renderChat(){ chatBox.innerHTML=STATE.chat.slice().reverse().map(function(m){ return '<div class="chat-msg"><b>' + m.from + ':</b> ' + m.text + ' <small style="opacity:.6">' + (m.time||"") + '</small></div>'; }).join(""); }
async function sendChat(){ const text=chatInp.value.trim(); if(!text) return; const d=await (await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({from:STATE.user?STATE.user.username:"Зочин",text})})).json(); if(d.ok){ STATE.chat=d.chat; chatInp.value=""; renderChat(); } }
setInterval(updateCountdownText, 1000);
setInterval(async function(){ if(STATE.currentTable){ const d=await (await fetch("/api/table/"+STATE.currentTable,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"sync",username:STATE.user?STATE.user.username:""})})).json(); if(d.table) renderTable(d.table); } },2500);
bootstrap();
</script>
</body>
</html>`;
