import { Chess } from "https://cdn.jsdelivr.net/npm/chess.js@1/+esm";

// Уровни: Stockfish (если загрузился) + запасной встроенный движок
export const LEVELS = {
  easy:   { skill: 0,  depth: 1,  movetime: 100,  random: 0.30, own: { depth: 1, time: 800,  noise: 160 } },
  medium: { skill: 8,  depth: 6,  movetime: 500,  random: 0.04, own: { depth: 2, time: 1500, noise: 20 } },
  hard:   { skill: 20, depth: 14, movetime: 1200, random: 0,    own: { depth: 4, time: 3000, noise: 0 } }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- Stockfish через Web Worker (из CDN) ---------- */
const SF_URL = "https://cdnjs.cloudflare.com/ajax/libs/stockfish.js/10.0.2/stockfish.js";
let sf = null, sfState = "idle";

class SF {
  waitFor(pred, timeout) {
    return new Promise((res, rej) => {
      const to = setTimeout(() => { this.w.removeEventListener("message", h); rej(new Error("timeout")); }, timeout);
      const h = e => {
        const line = typeof e.data === "string" ? e.data : String(e.data);
        if (pred(line)) { clearTimeout(to); this.w.removeEventListener("message", h); res(line); }
      };
      this.w.addEventListener("message", h);
    });
  }
  send(c) { this.w.postMessage(c); }
  async init() {
    const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 7000);
    const code = await (await fetch(SF_URL, { signal: ac.signal })).text(); clearTimeout(tm);
    this.w = new Worker(URL.createObjectURL(new Blob([code], { type: "application/javascript" })));
    let p = this.waitFor(l => l === "uciok", 8000); this.send("uci"); await p;
    p = this.waitFor(l => l === "readyok", 8000); this.send("isready"); await p;
  }
  async best(fen, L) {
    this.send("ucinewgame");
    this.send(`setoption name Skill Level value ${L.skill}`);
    this.send(`position fen ${fen}`);
    const p = this.waitFor(l => l.startsWith("bestmove"), 20000);
    this.send(`go depth ${L.depth} movetime ${L.movetime}`);
    return (await p).split(" ")[1];
  }
}
export function preloadEngine() {
  if (sfState !== "idle") return;
  sfState = "loading"; sf = new SF();
  sf.init().then(() => sfState = "ready")
    .catch(e => { console.warn("Stockfish недоступен, используется встроенный движок", e); sfState = "failed"; });
}

/* ---------- Встроенный движок (минимакс + альфа-бета) ---------- */
const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const TIMEOUT = Symbol("timeout");

function evalWhite(ch) {
  let s = 0; const b = ch.board();
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = b[r][c]; if (!p) continue;
    let v = VAL[p.type];
    const cd = 3.5 - Math.abs(c - 3.5), rd = 3.5 - Math.abs(r - 3.5);
    v += (cd + rd) * (p.type === "p" ? 5 : p.type === "n" || p.type === "b" ? 5 : p.type === "k" ? 0 : 1.5);
    if (p.type === "p") v += (p.color === "w" ? 6 - r : r - 1) * 4;
    s += p.color === "w" ? v : -v;
  }
  return s;
}
const evalSide = ch => evalWhite(ch) * (ch.turn() === "w" ? 1 : -1);
const order = ms => ms.map(m => [m, (m.captured ? 10 * VAL[m.captured] - VAL[m.piece] : 0) + (m.promotion ? 800 : 0)])
  .sort((a, b) => b[1] - a[1]).map(x => x[0]);
const mk = m => ({ from: m.from, to: m.to, promotion: m.promotion });

function quiesce(ch, alpha, beta, st, qd) {
  if (Date.now() > st.deadline) throw TIMEOUT;
  const stand = evalSide(ch);
  if (qd <= 0 || stand >= beta) return Math.max(stand, stand >= beta ? beta : stand);
  if (stand > alpha) alpha = stand;
  for (const m of order(ch.moves({ verbose: true }).filter(m => m.captured))) {
    ch.move(mk(m)); const sc = -quiesce(ch, -beta, -alpha, st, qd - 1); ch.undo();
    if (sc >= beta) return beta; if (sc > alpha) alpha = sc;
  }
  return alpha;
}
function search(ch, depth, alpha, beta, ply, st) {
  if (Date.now() > st.deadline) throw TIMEOUT;
  const moves = ch.moves({ verbose: true });
  if (!moves.length) return ch.inCheck() ? -99000 + ply : 0;
  if (depth <= 0) return quiesce(ch, alpha, beta, st, 4);
  for (const m of order(moves)) {
    ch.move(mk(m)); const sc = -search(ch, depth - 1, -beta, -alpha, ply + 1, st); ch.undo();
    if (sc >= beta) return beta; if (sc > alpha) alpha = sc;
  }
  return alpha;
}
function ownBest(fen, { depth, time, noise }) {
  const ch = new Chess(fen), st = { deadline: Date.now() + time };
  let moves = order(ch.moves({ verbose: true })), best = moves[0];
  for (let d = 1; d <= depth; d++) {
    try {
      let bm = null, bs = -Infinity, alpha = -Infinity;
      for (const m of moves) {
        ch.move(mk(m));
        const sc = -search(ch, d - 1, -Infinity, -alpha, 1, st) + (noise ? (Math.random() - .5) * noise : 0);
        ch.undo();
        if (sc > bs) { bs = sc; bm = m; } if (sc > alpha) alpha = sc;
      }
      if (bm) { best = bm; moves = [bm, ...moves.filter(x => x !== bm)]; }
    } catch (e) { if (e !== TIMEOUT) throw e; break; }
  }
  return best;
}

/* ---------- Публичная функция ---------- */
export async function getBotMove(fen, level) {
  const L = LEVELS[level] || LEVELS.medium;
  const legal = new Chess(fen).moves({ verbose: true });
  if (!legal.length) return null;
  if (Math.random() < L.random) return mk(legal[Math.floor(Math.random() * legal.length)]);
  preloadEngine();
  for (let i = 0; i < 60 && sfState === "loading"; i++) await sleep(100);
  if (sfState === "ready") {
    try {
      const u = await sf.best(fen, L);
      if (u && u !== "(none)") return { from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] };
    } catch (e) { console.warn(e); sfState = "failed"; }
  }
  await sleep(30);
  return mk(ownBest(fen, L.own));
}
