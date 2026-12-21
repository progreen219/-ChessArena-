import { Chess } from "https://cdn.jsdelivr.net/npm/chess.js@1/+esm";
import { Board, miniBoard, pieceUrl } from "./board.js";
import { getBotMove, preloadEngine } from "./engine.js";
import { t, setLang, applyI18n } from "./i18n.js";
import { sound } from "./sound.js";
import { configured, auth, db, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged,
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, orderBy,
  limit, limitToLast, onSnapshot, runTransaction, serverTimestamp, increment } from "./firebase.js";

/* ============ утилиты ============ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmt = ms => { ms = Math.max(0, ms); if (ms > 0 && ms < 10000) return (ms / 1000).toFixed(1); const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
function toast(msg) { const el = $("#toast"); el.textContent = msg; el.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("show"), 3200); }
const openModal = id => $("#" + id).classList.add("open");
const closeModal = id => $("#" + id).classList.remove("open");
const hexRgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255].join(","); };

/* ============ настройки ============ */
const BOARDS = { classic: ["#eeeed2", "#769656"], wood: ["#f0d9b5", "#b58863"], ice: ["#dee3e6", "#8ca2ad"], violet: ["#e8dff5", "#8b6bb8"], night: ["#aab4c8", "#47557a"], coral: ["#fbe5d3", "#d9776a"] };
const BGS = { midnight: ["#0b1020", "#1a1f45"], forest: ["#07140e", "#123826"], wine: ["#16080f", "#3a1328"], graphite: ["#0c0c0e", "#23232a"], ocean: ["#03141c", "#0b3a52"] };
const ACCENTS = ["#f5c542", "#4ade80", "#38bdf8", "#f472b6", "#a78bfa", "#fb923c", "#f87171", "#2dd4bf"];
const PIECES = ["cburnett", "merida", "alpha", "staunty", "cardinal"];
const DEF = { accent: "#f5c542", bg: "midnight", board: "classic", pieces: "cburnett", lang: "ru", sound: true, volume: 0.6 };
let S = { ...DEF };
try { S = { ...DEF, ...JSON.parse(localStorage.getItem("ca_settings") || "{}") }; } catch (e) {}

/* ============ состояние ============ */
let user = null, profile = null, G = null, live = [], curView = "home", unsubProfile = null, search = null;
let resolveAuth; const authReady = new Promise(r => resolveAuth = r);

const board = new Board($("#board"), {
  canMove: () => (G && G.status === "active" && G.my && !G.thinking) ? G.my : null,
  onMove: (f, to, p, a) => userMove(f, to, p, a)
});

/* ============ применение настроек ============ */
function setCssColors() {
  const r = document.documentElement.style;
  r.setProperty("--accent", S.accent); r.setProperty("--accent-rgb", hexRgb(S.accent));
}
function applySettings() {
  const r = document.documentElement.style;
  setCssColors();
  const [b1, b2] = BGS[S.bg] || BGS.midnight; r.setProperty("--bg1", b1); r.setProperty("--bg2", b2);
  const [l, d] = BOARDS[S.board] || BOARDS.classic; r.setProperty("--sql", l); r.setProperty("--sqd", d);
  setLang(S.lang); document.documentElement.lang = S.lang;
  sound.enabled = S.sound; sound.volume = S.volume; board.pieceSet = S.pieces;
  refreshUI();
}
function refreshUI() {
  applyI18n(); updateNav();
  $("#langBtn").textContent = S.lang.toUpperCase(); $("#soundBtn").textContent = S.sound ? "🔊" : "🔇";
  if (curView === "home") renderHome();
  if (curView === "watch") renderLive();
  if (curView === "leaders") renderLeaders();
  if (curView === "profile") renderProfile();
  if (G) renderAll();
}
let saveT;
function saveSettings() {
  localStorage.setItem("ca_settings", JSON.stringify(S));
  if (user && configured) { clearTimeout(saveT); saveT = setTimeout(() => updateDoc(doc(db, "users", user.uid), { settings: S }).then(() => toast(t("saved"))).catch(() => {}), 600); }
}

/* ============ навигация / вид ============ */
function showView(v) {
  curView = v;
  $$(".view").forEach(x => x.classList.toggle("active", x.id === "view-" + v));
  $$("[data-nav]").forEach(a => a.classList.toggle("active", a.dataset.nav === (v === "game" ? "play" : v)));
  window.scrollTo(0, 0);
}
function updateNav() {
  const box = $("#userBox");
  if (user) {
    const n = profile?.name || user.displayName || "Player";
    box.innerHTML = `<a class="user-chip" href="#/profile">${avatar({ photo: profile?.photo || user.photoURL, name: n }, "sm")}<span>${esc(n)}</span><em>${profile?.rating ?? 1200}</em></a>`;
  } else box.innerHTML = `<button class="btn small primary" id="loginBtn">${t("login")}</button>`;
}
function avatar(p, size = "") {
  if (p.photo) return `<img class="av ${size}" referrerpolicy="no-referrer" src="${esc(p.photo)}" alt="">`;
  return `<div class="av ph ${size}">${p.bot ? "🤖" : esc((p.name || "?")[0].toUpperCase())}</div>`;
}

async function route() {
  const [page, arg] = location.hash.replace(/^#\/?/, "").split("/");
  const p = page || "home";
  if (p !== "game" && p !== "bot") leaveGame();
  switch (p) {
    case "play": showView("play"); preloadEngine(); break;
    case "watch": showView("watch"); renderLive(); break;
    case "leaders": showView("leaders"); renderLeaders(); break;
    case "profile": showView("profile"); renderProfile(); break;
    case "bot": if (G && G.mode === "bot") mountGame(); else location.hash = "#/home"; break;
    case "game": await enterGame(arg); break;
    default: showView("home"); renderHome();
  }
}
window.addEventListener("hashchange", route);

/* ============ ГЛАВНАЯ ============ */
function renderHome() {
  $("#heroBoard").innerHTML = miniBoard("r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4", S.pieces);
  const id = localStorage.getItem("ca_active");
  $("#resumeBox").innerHTML = id && user ? `<a class="btn ghost resume" href="#/game/${esc(id)}">${t("resume")}</a>` : "";
  renderLiveBits();
}

/* ============ ЖИВЫЕ ПАРТИИ ============ */
function liveList() {
  const now = Date.now();
  return live.filter(g => now - (g.updatedAt || 0) < g.timeControl * 60000 + 120000)
    .sort((a, b) => (b.white.rating + b.black.rating) - (a.white.rating + a.black.rating));
}
function renderLiveBits() {
  $("#liveCount").textContent = configured ? t("live_n", { n: liveList().length }) : t("no_firebase");
  if (curView === "watch") renderLive();
}
function renderLive() {
  const box = $("#liveList"), list = liveList();
  if (!configured) { box.innerHTML = `<div class="empty">${t("no_firebase")}</div>`; return; }
  if (!list.length) { box.innerHTML = `<div class="empty">♟<br>${t("no_live")}</div>`; return; }
  box.innerHTML = list.map(g => `
    <a class="live-card card" href="#/game/${g.id}">
      <span class="live-tag"><i class="pulse"></i>LIVE</span>
      ${miniBoard(g.fen, S.pieces)}
      <div class="lc-p"><i class="dot w"></i><b>${esc(g.white.name)}</b><em>${g.white.rating}</em></div>
      <div class="lc-p"><i class="dot b"></i><b>${esc(g.black.name)}</b><em>${g.black.rating}</em></div>
      <div class="lc-meta"><span>⏱ ${g.timeControl} ${t("min")}</span><span>${t("moves_n", { n: Math.ceil(g.moves.length / 2) })}</span></div>
      <span class="btn small primary">👁 ${t("watch_btn")}</span>
    </a>`).join("");
}
if (configured) {
  onSnapshot(query(collection(db, "games"), where("status", "==", "active"), limit(50)), s => {
    live = s.docs.map(d => ({ id: d.id, ...d.data() })); renderLiveBits();
  }, e => console.warn(e));
}
setInterval(() => { if (curView === "watch" || curView === "home") renderLiveBits(); }, 30000);

/* ============ ЛИДЕРЫ ============ */
async function renderLeaders() {
  const box = $("#leadBody");
  if (!configured) { box.innerHTML = `<div class="empty">${t("no_firebase")}</div>`; return; }
  box.innerHTML = '<div class="empty"><div class="dots"></div></div>';
  try {
    const s = await getDocs(query(collection(db, "users"), orderBy("rating", "desc"), limit(100)));
    const medals = ["🥇", "🥈", "🥉"];
    box.innerHTML = `<table class="lead"><thead><tr><th>${t("th_rank")}</th><th>${t("th_player")}</th><th>${t("th_rating")}</th><th>${t("th_games")}</th><th>${t("th_wld")}</th></tr></thead><tbody>` +
      s.docs.map((d, i) => { const u = d.data();
        return `<tr class="${user && u.uid === user.uid ? "me" : ""}"><td>${medals[i] || i + 1}</td><td class="pl">${avatar({ photo: u.photo, name: u.name }, "sm")}<span>${esc(u.name)}</span></td><td><b>${u.rating}</b></td><td>${u.games || 0}</td><td>${u.wins || 0} / ${u.draws || 0} / ${u.losses || 0}</td></tr>`; }).join("") + "</tbody></table>";
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ============ ПРОФИЛЬ ============ */
function renderProfile() {
  const box = $("#profileBox");
  if (!configured) { box.innerHTML = `<div class="panel empty">${t("no_firebase")}</div>`; return; }
  if (!user) { box.innerHTML = `<div class="panel empty">👤<br><p>${t("p_login_need")}</p><button class="btn big primary" data-act="login">${t("login_google")}</button></div>`; return; }
  const p = profile || { name: user.displayName, rating: 1200 };
  const stat = (k, v) => `<div class="stat"><b>${v ?? 0}</b><span>${t(k)}</span></div>`;
  const sw = (arr, cur, attr, fn) => arr.map(k => `<button class="sw ${k === cur ? "on" : ""}" data-${attr}="${k}" ${fn(k)}></button>`).join("");
  box.innerHTML = `
    <div class="card prof-head">${avatar({ photo: p.photo, name: p.name }, "lg")}
      <div class="grow"><label>${t("p_nick")}</label><input id="nick" maxlength="20" value="${esc(p.name)}"></div>
      <div class="big-rating"><b>${p.rating ?? 1200}</b><span>${t("p_rating")}</span></div></div>
    <div class="stats-grid">${stat("p_games", p.games)}${stat("p_wins", p.wins)}${stat("p_losses", p.losses)}${stat("p_draws", p.draws)}${stat("p_bot", p.botWins)}</div>
    <div class="panel settings"><h3>🎨 ${t("p_settings")}</h3>
      <div class="set-row"><label>${t("s_accent")}</label><div class="sws">${sw(ACCENTS, S.accent, "accent", k => `style="background:${k}"`)}<input type="color" id="customAccent" value="${S.accent}"></div></div>
      <div class="set-row"><label>${t("s_bg")}</label><div class="sws">${sw(Object.keys(BGS), S.bg, "bg", k => `style="background:linear-gradient(135deg,${BGS[k][0]},${BGS[k][1]})"`)}</div></div>
      <div class="set-row"><label>${t("s_board")}</label><div class="sws">${sw(Object.keys(BOARDS), S.board, "board", k => `style="background:linear-gradient(135deg,${BOARDS[k][0]} 50%,${BOARDS[k][1]} 50%)"`)}</div></div>
      <div class="set-row"><label>${t("s_pieces")}</label><div class="sws">${PIECES.map(k => `<button class="sw pc-sw ${k === S.pieces ? "on" : ""}" data-pieces="${k}"><img src="${pieceUrl(k, "wN")}" alt=""></button>`).join("")}</div></div>
      <div class="set-row"><label>${t("s_lang")}</label><div class="seg"><button data-lang="ru" class="${S.lang === "ru" ? "on" : ""}">RU</button><button data-lang="en" class="${S.lang === "en" ? "on" : ""}">EN</button></div></div>
      <div class="set-row"><label>${t("s_sound")}</label><label class="switch"><input type="checkbox" id="sndToggle" ${S.sound ? "checked" : ""}><i></i></label>
        <label class="vol">${t("s_volume")}<input type="range" id="vol" min="0" max="1" step="0.05" value="${S.volume}"></label></div>
    </div>
    <button class="btn ghost" data-act="logout">⎋ ${t("logout")}</button>`;
}
$("#profileBox").addEventListener("click", e => {
  const b = e.target.closest("[data-accent],[data-bg],[data-board],[data-pieces],[data-lang],[data-act]"); if (!b) return;
  const d = b.dataset;
  if (d.act === "login") return openModal("modalLogin");
  if (d.act === "logout") return signOut(auth);
  if (d.accent) S.accent = d.accent;
  if (d.bg) S.bg = d.bg;
  if (d.board) S.board = d.board;
  if (d.pieces) S.pieces = d.pieces;
  if (d.lang) S.lang = d.lang;
  sound.play("click"); saveSettings(); applySettings();
});
$("#profileBox").addEventListener("input", e => {
  if (e.target.id === "customAccent") { S.accent = e.target.value; setCssColors(); }
  if (e.target.id === "vol") { S.volume = +e.target.value; sound.volume = S.volume; sound.play("move"); saveSettings(); }
});
$("#profileBox").addEventListener("change", e => {
  if (e.target.id === "customAccent") { saveSettings(); applySettings(); }
  if (e.target.id === "sndToggle") { S.sound = e.target.checked; applySettings(); sound.play("notify"); saveSettings(); }
  if (e.target.id === "nick") {
    const name = e.target.value.trim().slice(0, 20); if (!name || !user) return;
    updateDoc(doc(db, "users", user.uid), { name }).then(() => toast(t("saved")));
  }
});

/* ============ АВТОРИЗАЦИЯ ============ */
async function login() {
  if (!configured) return toast(t("no_firebase"));
  try { await signInWithPopup(auth, new GoogleAuthProvider()); closeModal("modalLogin"); }
  catch (e) { if (e.code !== "auth/popup-closed-by-user") toast(e.message); }
}
if (configured) {
  onAuthStateChanged(auth, async u => {
    user = u; unsubProfile?.(); profile = null;
    if (u) {
      const ref = doc(db, "users", u.uid);
      try {
        const s = await getDoc(ref);
        if (!s.exists()) await setDoc(ref, { uid: u.uid, name: (u.displayName || "Player").slice(0, 20), photo: u.photoURL || "", rating: 1200, games: 0, wins: 0, losses: 0, draws: 0, botGames: 0, botWins: 0, settings: S, createdAt: serverTimestamp() });
        else if (s.data().settings) { S = { ...S, ...s.data().settings }; localStorage.setItem("ca_settings", JSON.stringify(S)); applySettings(); }
      } catch (e) { console.warn(e); }
      unsubProfile = onSnapshot(ref, sn => { profile = sn.data(); updateNav(); if (curView === "profile") renderProfile(); });
    }
    updateNav(); if (curView === "profile") renderProfile(); if (curView === "home") renderHome();
    resolveAuth();
  });
} else resolveAuth();

/* ============ ПОИСК СОПЕРНИКА ============ */
async function startSearch(minutes) {
  if (!configured) return toast(t("no_firebase"));
  if (!user) { toast(t("need_login")); return openModal("modalLogin"); }
  await cancelSearch();
  const ref = doc(db, "queue", user.uid), t0 = Date.now();
  const s = { minutes, ref, busy: false, lastTs: Date.now() };
  search = s;
  try {
    await setDoc(ref, { uid: user.uid, name: profile?.name || user.displayName || "Player", photo: profile?.photo || user.photoURL || "", rating: profile?.rating ?? 1200, minutes, status: "waiting", gameId: null, ts: Date.now() });
  } catch (e) { search = null; return toast(e.message); }
  openModal("modalSearch");
  s.unsub = onSnapshot(ref, sn => { const d = sn.data(); if (d?.status === "matched" && d.gameId) finishSearch(d.gameId); });
  s.iv = setInterval(() => {
    const sec = Math.floor((Date.now() - t0) / 1000);
    $("#searchTimer").textContent = `${t("search_wait")}: ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
    if (sec % 2 === 0) tryMatch();
    if (Date.now() - s.lastTs > 12000) { s.lastTs = Date.now(); updateDoc(ref, { ts: Date.now() }).catch(() => {}); }
  }, 1000);
  tryMatch();
}
async function tryMatch() {
  const s = search; if (!s || s.busy) return; s.busy = true;
  try {
    const snap = await getDocs(query(collection(db, "queue"), where("status", "==", "waiting"), limit(30)));
    const now = Date.now(), my = profile?.rating ?? 1200;
    const c = snap.docs.map(d => d.data()).filter(d => d.uid !== user.uid && d.minutes === s.minutes && now - d.ts < 40000)
      .sort((a, b) => Math.abs(a.rating - my) - Math.abs(b.rating - my));
    for (const o of c) { if (search !== s) break; if (await claim(o.uid, s.minutes)) break; }
  } catch (e) { console.warn(e); } finally { s.busy = false; }
}
function claim(oppUid, minutes) {
  const myRef = doc(db, "queue", user.uid), opRef = doc(db, "queue", oppUid), gRef = doc(collection(db, "games"));
  return runTransaction(db, async tx => {
    const [m, o] = await Promise.all([tx.get(myRef), tx.get(opRef)]);
    if (!m.exists() || !o.exists()) return false;
    const md = m.data(), od = o.data();
    if (md.status !== "waiting" || od.status !== "waiting") return false;
    const meW = Math.random() < .5, w = meW ? md : od, b = meW ? od : md, ms = minutes * 60000;
    const pl = x => ({ uid: x.uid, name: x.name, photo: x.photo || "", rating: x.rating });
    tx.set(gRef, { players: [w.uid, b.uid], white: pl(w), black: pl(b), moves: [], fen: new Chess().fen(), turn: "w", status: "active", result: null, reason: null, timeControl: minutes, wTime: ms, bTime: ms, drawOffer: null, applied: {}, createdAt: serverTimestamp(), updatedAt: Date.now() });
    tx.update(myRef, { status: "matched", gameId: gRef.id });
    tx.update(opRef, { status: "matched", gameId: gRef.id });
    return true;
  });
}
async function finishSearch(gameId) {
  const s = search; if (!s) return;
  clearInterval(s.iv); s.unsub?.(); search = null;
  deleteDoc(s.ref).catch(() => {});
  closeModal("modalSearch"); sound.play("notify"); toast(t("matched"));
  location.hash = "#/game/" + gameId;
}
async function cancelSearch() {
  const s = search; if (!s) return;
  clearInterval(s.iv); s.unsub?.(); search = null;
  closeModal("modalSearch");
  try { await deleteDoc(s.ref); } catch (e) {}
}

/* ============ ИГРА: общее ============ */
const gameOver = ch => {
  if (ch.isCheckmate()) return { result: ch.turn() === "w" ? "0-1" : "1-0", reason: "checkmate" };
  if (ch.isStalemate()) return { result: "1/2-1/2", reason: "stalemate" };
  if (ch.isInsufficientMaterial()) return { result: "1/2-1/2", reason: "insufficient" };
  if (ch.isThreefoldRepetition()) return { result: "1/2-1/2", reason: "repetition" };
  if (ch.isDraw()) return { result: "1/2-1/2", reason: "fifty" };
  return null;
};
const eloDelta = (info, result, my) => {
  const score = result === "1/2-1/2" ? .5 : ((result === "1-0") === (my === "w") ? 1 : 0);
  const mine = info[my].rating, opp = info[my === "w" ? "b" : "w"].rating;
  return Math.round(32 * (score - 1 / (1 + 10 ** ((opp - mine) / 400))));
};
function curTimes() {
  if (!G.times) return null;
  const x = { ...G.times };
  if (G.status === "active" && G.running) x[G.running] = Math.max(0, x[G.running] - (performance.now() - G.tick));
  return x;
}
function playMoveSound(mv) { sound.play(mv.san.includes("+") || mv.san.includes("#") ? "check" : mv.captured ? "capture" : "move"); }
function leaveGame() { if (!G) return; clearInterval(G.timer); G.unsubs.forEach(u => u()); G.dead = true; G = null; }

function mountGame() {
  showView("game");
  clearInterval(G.timer); G.timer = setInterval(tick, 200);
  $("#chatPanel").classList.toggle("hidden", !(G.mode === "online" && !G.my));
  renderAll(); sound.play("start");
  if (G.mode === "bot" && G.status === "active" && G.chess.turn() !== G.my) botTurn();
}

/* ============ ИГРА С БОТОМ ============ */
function startBot({ level, color, minutes }) {
  leaveGame();
  const my = color === "r" ? (Math.random() < .5 ? "w" : "b") : color, ms = minutes * 60000;
  G = { mode: "bot", chess: new Chess(), moves: [], my, orient: my, level, status: "active", times: minutes ? { w: ms, b: ms } : null, running: "w", tick: performance.now(), unsubs: [] };
  if (location.hash === "#/bot") route(); else location.hash = "#/bot";
}
async function botTurn() {
  const g = G; if (!g || g.mode !== "bot" || g.status !== "active") return;
  g.thinking = true; renderStatus(); renderControls();
  const t0 = performance.now(); let mv;
  try { mv = await getBotMove(g.chess.fen(), g.level); } catch (e) { console.warn(e); }
  await sleep(Math.max(0, 450 - (performance.now() - t0)));
  if (G !== g || g.status !== "active") return;
  g.thinking = false;
  if (!mv || g.chess.turn() === g.my) { renderStatus(); renderControls(); return; }
  const tm = curTimes(); let m;
  try { m = g.chess.move(mv); } catch (e) { return; }
  commitMove(m, tm, true, false);
}

/* ============ ИГРА ОНЛАЙН ============ */
async function enterGame(id) {
  await authReady;
  if (!configured) { toast(t("no_firebase")); location.hash = "#/home"; return; }
  leaveGame();
  let snap; try { snap = await getDoc(doc(db, "games", id)); } catch (e) { toast(e.message); location.hash = "#/home"; return; }
  if (!snap.exists()) { toast(t("game_not_found")); location.hash = "#/home"; return; }
  const d = snap.data();
  const my = user ? (d.white.uid === user.uid ? "w" : d.black.uid === user.uid ? "b" : null) : null;
  G = { mode: "online", id, chess: new Chess(), moves: [], my, orient: my || "w", status: d.status, times: null, running: null, tick: performance.now(), unsubs: [], info: { w: d.white, b: d.black } };
  mountGame();
  G.unsubs.push(onSnapshot(doc(db, "games", id), onGameSnap));
  if (my && d.status === "active") localStorage.setItem("ca_active", id);
  if (!my) setupChat();
}
function onGameSnap(s) {
  if (!G || G.id !== s.id) return;
  const d = s.data(); if (!d) return;
  const first = !G.synced; let played = null;
  if (d.moves.length > G.moves.length) {
    const n = d.moves.length - G.moves.length;
    for (let i = G.moves.length; i < d.moves.length; i++) {
      const u = d.moves[i];
      try { played = G.chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch (e) { console.warn("bad move", u); }
      G.moves.push(u);
    }
    if (!first && n === 1 && played) playMoveSound(played);
  }
  if (G.moves.length === d.moves.length) { G.times = { w: d.wTime, b: d.bTime }; G.tick = performance.now(); }
  G.doc = d; G.synced = true;
  if (d.status === "finished" && G.status !== "finished") {
    G.status = "finished"; G.result = d.result; G.reason = d.reason; G.running = null;
    onFinished(!first);
  } else if (d.status === "finished" && first) { G.result = d.result; G.reason = d.reason; G.running = null; onFinished(false); }
  else G.running = d.status === "active" ? G.chess.turn() : null;
  if (d.status === "finished" && G.my && !s.metadata.hasPendingWrites && !d.applied?.[user?.uid] && !G.applying) {
    G.applying = true; applyRating(G.id).catch(e => console.warn(e));
  }
  renderAll(!first && !!played);
}
const updateGame = f => updateDoc(doc(db, "games", G.id), { ...f, updatedAt: Date.now() });
async function applyRating(gameId) {
  const gRef = doc(db, "games", gameId), uRef = doc(db, "users", user.uid);
  await runTransaction(db, async tx => {
    const gs = await tx.get(gRef), us = await tx.get(uRef);
    const g = gs.data(), u = us.data();
    if (!g || !u || g.applied?.[user.uid] || g.status !== "finished") return;
    const my = g.white.uid === user.uid ? "w" : "b", res = g.result;
    const delta = eloDelta({ w: g.white, b: g.black }, res, my);
    const win = res !== "1/2-1/2" && (res === "1-0") === (my === "w"), draw = res === "1/2-1/2";
    tx.update(uRef, { rating: Math.max(100, (u.rating ?? 1200) + delta), games: (u.games || 0) + 1, wins: (u.wins || 0) + (win ? 1 : 0), losses: (u.losses || 0) + (!win && !draw ? 1 : 0), draws: (u.draws || 0) + (draw ? 1 : 0) });
    tx.update(gRef, { ["applied." + user.uid]: true });
  });
}

/* ============ ходы ============ */
function userMove(from, to, promo, anim) {
  if (!G || G.status !== "active" || G.chess.turn() !== G.my) return false;
  const tm = curTimes(); let mv;
  try { mv = G.chess.move({ from, to, promotion: promo }); } catch (e) { return false; }
  commitMove(mv, tm, anim, true); return true;
}
function commitMove(mv, tm, anim, mine) {
  G.moves.push(mv.from + mv.to + (mv.promotion || ""));
  if (tm) G.times = tm;
  G.tick = performance.now(); G.running = G.chess.turn();
  playMoveSound(mv);
  const over = gameOver(G.chess);
  if (G.mode === "online" && mine) {
    const f = { moves: [...G.moves], fen: G.chess.fen(), turn: G.chess.turn(), wTime: Math.round(G.times.w), bTime: Math.round(G.times.b), drawOffer: null };
    if (over) Object.assign(f, { status: "finished", result: over.result, reason: over.reason });
    updateGame(f).catch(e => toast(e.message));
  }
  if (over) finishLocal(over);
  board.clear(); renderAll(anim);
  if (!over && G.mode === "bot" && mine) botTurn();
}
function finishLocal(over) {
  G.status = "finished"; G.result = over.result; G.reason = over.reason; G.running = null;
  onFinished(true);
}
function myResult() {
  if (G.result === "1/2-1/2") return "draw";
  return (G.result === "1-0") === (G.my === "w") ? "win" : "loss";
}
function onFinished(modal) {
  localStorage.removeItem("ca_active");
  sound.play("end");
  if (G.mode === "bot" && user && configured && modal)
    updateDoc(doc(db, "users", user.uid), { botGames: increment(1), botWins: increment(myResult() === "win" ? 1 : 0) }).catch(() => {});
  if (modal && G.my) showOver(); else if (modal) toast(resultText());
}
function resultText() {
  if (G.result === "1/2-1/2") return t("res_draw");
  return G.result === "1-0" ? t("res_w") : t("res_b");
}
function showOver() {
  const r = myResult();
  $("#overIcon").textContent = { win: "🏆", loss: "💔", draw: "🤝" }[r];
  $("#overTitle").textContent = t({ win: "over_win", loss: "over_loss", draw: "over_draw" }[r]);
  $("#overReason").textContent = t("r_" + G.reason);
  let d = "";
  if (G.mode === "online" && G.info) { const x = eloDelta(G.info, G.result, G.my); d = `${t("rating_change")}: ${x >= 0 ? "+" : ""}${x}`; }
  $("#overDelta").textContent = d;
  openModal("modalOver");
}

/* ============ часы ============ */
function tick() {
  if (!G) return;
  const tm = curTimes();
  $$(".pbar").forEach(b => {
    const c = b.dataset.color, ck = $(".clock", b); if (!ck) return;
    ck.textContent = tm ? fmt(tm[c]) : "∞"; ck.classList.toggle("low", !!tm && tm[c] < 30000);
    b.classList.toggle("turn", G.status === "active" && G.chess.turn() === c);
  });
  if (!tm || G.status !== "active" || !G.running || tm[G.running] > 0) return;
  const side = G.running, result = side === "w" ? "0-1" : "1-0";
  if (G.mode === "bot") { G.times[side] = 0; finishLocal({ result, reason: "timeout" }); renderAll(); }
  else if (G.my && !G.flagging) {
    G.flagging = true; const x = { ...tm, [side]: 0 };
    updateGame({ status: "finished", result, reason: "timeout", wTime: Math.round(x.w), bTime: Math.round(x.b) }).catch(() => G.flagging = false);
  }
}

/* ============ отрисовка игры ============ */
function playerInfo(c) {
  if (G.mode === "bot") {
    if (c === G.my) return { name: profile?.name || t("you"), rating: profile?.rating, photo: profile?.photo };
    return { name: t("bot") + " · " + t("lvl_" + G.level), bot: true };
  }
  return G.info[c];
}
const START = { p: 8, n: 2, b: 2, r: 2, q: 1 }, MV = { p: 1, n: 3, b: 3, r: 5, q: 9 };
function capturedHtml(color) {
  const cnt = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const row of G.chess.board()) for (const p of row) if (p && p.type !== "k") cnt[p.color][p.type]++;
  const opp = color === "w" ? "b" : "w"; let h = "", mat = { w: 0, b: 0 };
  for (const c of ["w", "b"]) for (const k in MV) mat[c] += cnt[c][k] * MV[k];
  for (const k of ["q", "r", "b", "n", "p"]) for (let i = 0; i < Math.max(0, START[k] - cnt[opp][k]); i++) h += `<img src="${pieceUrl(S.pieces, opp + k.toUpperCase())}" alt="">`;
  const diff = mat[color] - mat[opp];
  return h + (diff > 0 ? `<em>+${diff}</em>` : "");
}
function fillBar(el, c) {
  const p = playerInfo(c);
  el.dataset.color = c;
  el.innerHTML = `${avatar(p, "sm")}<div class="who"><b>${esc(p.name)}</b>${p.rating ? `<small>${p.rating}</small>` : ""}</div><div class="cap">${capturedHtml(c)}</div><div class="clock">∞</div>`;
}
function renderAll(anim = false) {
  if (!G) return;
  board.chess = G.chess; board.orientation = G.orient; board.pieceSet = S.pieces; board.render(anim);
  const bottom = G.orient, top = bottom === "w" ? "b" : "w";
  fillBar($("#pTop"), top); fillBar($("#pBot"), bottom);
  const h = G.chess.history();
  let mh = ""; for (let i = 0; i < h.length; i += 2) mh += `<div class="mv"><span class="n">${i / 2 + 1}.</span><span>${h[i]}</span><span>${h[i + 1] || ""}</span></div>`;
  const mEl = $("#moves"); mEl.innerHTML = mh; mEl.scrollTop = mEl.scrollHeight;
  renderStatus(); renderControls(); tick();
}
function renderStatus() {
  if (!G) return;
  let s, cls = "";
  if (G.status === "finished") { s = `<b>${resultText()}</b><small>${t("r_" + G.reason)}</small>`; cls = "done"; }
  else {
    const turn = G.chess.turn();
    let txt = G.my ? (G.thinking ? t("bot_thinking") : turn === G.my ? t("turn_you") : t("turn_opp")) : t(turn === "w" ? "turn_w" : "turn_b");
    if (G.chess.inCheck()) txt += " · " + t("in_check");
    s = `<b>${txt}</b>` + (!G.my ? `<small>👁 ${t("spectating")}</small>` : "");
    if (G.my && turn === G.my) cls = "mine";
  }
  const el = $("#gStatus"); el.className = "panel status " + cls; el.innerHTML = s;
}
function renderControls() {
  if (!G) return;
  const b = (act, txt, c = "ghost", dis = false) => `<button class="btn small ${c}" data-gact="${act}" ${dis ? "disabled" : ""}>${txt}</button>`;
  let h = b("flip", "⇅ " + t("g_flip"));
  const act = G.status === "active";
  if (act && G.my) {
    h += b("resign", "🏳 " + t("g_resign"), "danger");
    if (G.mode === "bot") h += b("undo", "↶ " + t("g_takeback"), "ghost", G.thinking || G.chess.history().length < 2);
    else {
      const o = G.doc?.drawOffer;
      if (o && o !== G.my) h += `<div class="draw-box">${t("g_draw_got")}<div>${b("acceptDraw", "✔ " + t("g_accept"), "primary")}${b("declineDraw", "✖ " + t("g_decline"))}</div></div>`;
      else h += b("draw", "🤝 " + (o === G.my ? t("g_draw_sent") : t("g_draw")), "ghost", o === G.my);
    }
  }
  if (!act && G.my) h += b("again", "▶ " + t("play_again"), "primary");
  h += b("leave", "⎋ " + t("g_leave"));
  $("#gControls").innerHTML = h;
}
$("#gControls").addEventListener("click", async e => {
  const a = e.target.closest("[data-gact]")?.dataset.gact; if (!a || !G) return;
  const my = G.my;
  if (a === "flip") { G.orient = G.orient === "w" ? "b" : "w"; renderAll(); }
  else if (a === "leave") location.hash = "#/home";
  else if (a === "again") location.hash = "#/play";
  else if (a === "resign") {
    if (!confirm(t("g_resign") + "?")) return;
    const over = { result: my === "w" ? "0-1" : "1-0", reason: "resign" };
    if (G.mode === "bot") { finishLocal(over); renderAll(); }
    else updateGame({ status: "finished", ...over }).catch(e => toast(e.message));
  }
  else if (a === "undo") {
    if (G.thinking) return;
    G.chess.undo(); G.chess.undo(); G.moves.pop(); G.moves.pop();
    G.tick = performance.now(); G.running = G.chess.turn(); board.clear(); renderAll();
  }
  else if (a === "draw") updateGame({ drawOffer: my }).catch(() => {});
  else if (a === "declineDraw") updateGame({ drawOffer: null }).catch(() => {});
  else if (a === "acceptDraw") updateGame({ status: "finished", result: "1/2-1/2", reason: "agreement", drawOffer: null }).catch(() => {});
});

/* ============ чат зрителей ============ */
function setupChat() {
  const list = $("#chatList"); list.innerHTML = "";
  G.unsubs.push(onSnapshot(query(collection(db, "games", G.id, "chat"), orderBy("ts"), limitToLast(100)), s => {
    list.innerHTML = s.docs.map(d => { const m = d.data(); return `<div class="msg ${user && m.uid === user.uid ? "mine" : ""}"><b>${esc(m.name)}</b> ${esc(m.text)}</div>`; }).join("");
    list.scrollTop = list.scrollHeight;
  }, e => console.warn(e)));
}
$("#chatForm").addEventListener("submit", async e => {
  e.preventDefault(); const inp = $("#chatInput"), text = inp.value.trim();
  if (!text || !G) return;
  if (!user) { toast(t("chat_login")); return openModal("modalLogin"); }
  inp.value = "";
  addDoc(collection(db, "games", G.id, "chat"), { uid: user.uid, name: profile?.name || user.displayName || "Player", text: text.slice(0, 200), ts: Date.now() }).catch(e => toast(e.message));
});

/* ============ меню «Играть» ============ */
$("#modeBot").onclick = () => { $("#botSetup").classList.remove("hidden"); $("#pvpSetup").classList.add("hidden"); $("#modeBot").classList.add("sel"); $("#modePvp").classList.remove("sel"); sound.play("click"); preloadEngine(); $("#botSetup").scrollIntoView({ behavior: "smooth", block: "start" }); };
$("#modePvp").onclick = () => { $("#pvpSetup").classList.remove("hidden"); $("#botSetup").classList.add("hidden"); $("#modePvp").classList.add("sel"); $("#modeBot").classList.remove("sel"); sound.play("click"); $("#pvpSetup").scrollIntoView({ behavior: "smooth", block: "start" }); };
$$("#view-play .seg").forEach(seg => seg.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  $$("button", seg).forEach(x => x.classList.toggle("on", x === b));
}));
$("#levels").addEventListener("click", e => { const l = e.target.closest(".level"); if (!l) return; $$(".level").forEach(x => x.classList.toggle("on", x === l)); sound.play("click"); });
const segVal = id => $(`#${id} .on`).dataset.v;
$("#startBot").onclick = () => startBot({ level: $(".level.on").dataset.level, color: segVal("segColor"), minutes: +segVal("segBotTime") });
$("#findGame").onclick = () => startSearch(+segVal("segPvpTime"));
$("#cancelSearch").onclick = cancelSearch;

/* ============ общие обработчики ============ */
document.addEventListener("click", e => {
  if (e.target.closest("#loginBtn")) openModal("modalLogin");
  if (e.target.closest("[data-close]")) e.target.closest(".modal").classList.remove("open");
  if (e.target.classList.contains("modal") && e.target.id !== "modalSearch") e.target.classList.remove("open");
});
$("#googleBtn").onclick = login;
$("#overAgain").onclick = () => { closeModal("modalOver"); location.hash = "#/play"; };
$("#overMenu").onclick = () => { closeModal("modalOver"); location.hash = "#/home"; };
$("#langBtn").onclick = () => { S.lang = S.lang === "ru" ? "en" : "ru"; applySettings(); saveSettings(); };
$("#soundBtn").onclick = () => { S.sound = !S.sound; applySettings(); sound.play("notify"); saveSettings(); };
window.addEventListener("beforeunload", () => { if (search) deleteDoc(search.ref).catch(() => {}); });

/* фоновые летающие фигуры */
(() => {
  const fx = $(".bg-fx"), gl = ["♔", "♕", "♖", "♗", "♘", "♙", "♚", "♛", "♜", "♝", "♞", "♟"];
  for (let i = 0; i < 12; i++) {
    const s = document.createElement("span"); s.className = "fp"; s.textContent = gl[i % gl.length];
    s.style.left = Math.random() * 100 + "%"; s.style.animationDuration = 25 + Math.random() * 30 + "s";
    s.style.animationDelay = -Math.random() * 40 + "s"; s.style.fontSize = 2 + Math.random() * 3 + "rem"; fx.appendChild(s);
  }
})();

applySettings();
route();
