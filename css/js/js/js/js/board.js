export const pieceUrl = (set, key) =>
  `https://cdn.jsdelivr.net/gh/lichess-org/lila@master/public/piece/${set}/${key}.svg`;
const FILES = "abcdefgh";

export function miniBoard(fen, set) {
  let h = '<div class="mini">';
  fen.split(" ")[0].split("/").forEach((row, r) => {
    let c = 0;
    const cell = p => { h += `<i class="${(r + c) % 2 ? "d" : "l"}">${p ? `<img src="${pieceUrl(set, p)}" alt="">` : ""}</i>`; c++; };
    for (const ch of row) {
      if (/\d/.test(ch)) for (let i = 0; i < +ch; i++) cell(null);
      else cell((ch === ch.toUpperCase() ? "w" : "b") + ch.toUpperCase());
    }
  });
  return h + "</div>";
}

export class Board {
  constructor(el, opts) {
    this.el = el; this.opts = opts; this.chess = null;
    this.orientation = "w"; this.pieceSet = "cburnett";
    this.sel = null; this.targets = new Map(); this.drag = null;
    el.addEventListener("pointerdown", e => this.down(e));
    window.addEventListener("pointermove", e => this.move(e));
    window.addEventListener("pointerup", e => this.up(e));
  }
  pos(sq) {
    const f = FILES.indexOf(sq[0]), rk = +sq[1] - 1;
    return this.orientation === "w" ? { c: f, r: 7 - rk } : { c: 7 - f, r: rk };
  }
  render(anim = false) {
    const ch = this.chess; if (!ch) return;
    const b = ch.board(), hist = ch.history({ verbose: true }), last = hist[hist.length - 1];
    let kingSq = null;
    if (ch.inCheck()) for (const row of b) for (const p of row) if (p && p.type === "k" && p.color === ch.turn()) kingSq = p.square;
    let h = "";
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const f = this.orientation === "w" ? c : 7 - c, rk = this.orientation === "w" ? 7 - r : r;
      const sq = FILES[f] + (rk + 1), p = b[7 - rk][f], light = (f + rk) % 2 === 1;
      let cls = "sq " + (light ? "l" : "d");
      if (last && (last.from === sq || last.to === sq)) cls += " last";
      if (sq === this.sel) cls += " sel";
      if (sq === kingSq) cls += " check";
      if (this.targets.has(sq)) cls += this.targets.get(sq) ? " cap" : " tgt";
      h += `<div class="${cls}" data-sq="${sq}">` +
        (p ? `<img class="pc" draggable="false" alt="" src="${pieceUrl(this.pieceSet, p.color + p.type.toUpperCase())}">` : "") +
        (c === 0 ? `<i class="co r">${rk + 1}</i>` : "") + (r === 7 ? `<i class="co f">${FILES[f]}</i>` : "") + "</div>";
    }
    this.el.innerHTML = h;
    if (anim && last) {
      const img = this.el.querySelector(`[data-sq="${last.to}"] .pc`);
      if (img) {
        const a = this.pos(last.from), z = this.pos(last.to);
        img.style.transition = "none";
        img.style.transform = `translate(${(a.c - z.c) * 100}%,${(a.r - z.r) * 100}%)`;
        img.style.zIndex = 6; img.offsetWidth;
        img.style.transition = "transform .18s ease-out"; img.style.transform = "";
      }
    }
  }
  select(sq) {
    this.sel = sq;
    this.targets = new Map(this.chess.moves({ square: sq, verbose: true }).map(m => [m.to, !!m.captured]));
    this.render();
  }
  deselect() { this.sel = null; this.targets = new Map(); this.render(); }
  clear() { this.sel = null; this.targets = new Map(); }
  down(e) {
    if (e.button > 0 || !this.chess) return;
    const sqEl = e.target.closest(".sq"); if (!sqEl) return;
    const sq = sqEl.dataset.sq, my = this.opts.canMove();
    if (!my) return;
    if (this.sel && this.targets.has(sq)) { this.attempt(this.sel, sq, true); return; }
    const p = this.chess.get(sq);
    if (p && p.color === my && p.color === this.chess.turn()) {
      this.select(sq);
      const img = this.el.querySelector(`[data-sq="${sq}"] .pc`);
      if (img) { this.drag = { from: sq, img, ghost: null, sx: e.clientX, sy: e.clientY }; e.preventDefault(); }
    } else if (this.sel) this.deselect();
  }
  move(e) {
    const d = this.drag; if (!d) return;
    if (!d.ghost) {
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 6) return;
      const g = d.img.cloneNode(); g.className = "drag-ghost";
      const w = d.img.getBoundingClientRect().width; g.style.width = g.style.height = w + "px";
      document.body.appendChild(g); d.ghost = g; d.img.style.opacity = ".25";
    }
    d.ghost.style.left = e.clientX + "px"; d.ghost.style.top = e.clientY + "px";
  }
  up(e) {
    const d = this.drag; if (!d) return; this.drag = null;
    if (!d.ghost) return;
    d.ghost.remove(); d.img.style.opacity = "";
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const sqEl = under && under.closest && under.closest(".sq");
    if (sqEl && this.el.contains(sqEl)) {
      const to = sqEl.dataset.sq;
      if (to !== d.from && this.targets.has(to)) this.attempt(d.from, to, false);
    }
  }
  async attempt(from, to, anim) {
    const mv = this.chess.moves({ square: from, verbose: true }).filter(m => m.to === to);
    if (!mv.length) { this.deselect(); return; }
    let promo;
    if (mv[0].promotion) {
      promo = await this.askPromo(this.chess.turn());
      if (!promo) { this.deselect(); return; }
    }
    this.clear();
    const ok = await this.opts.onMove(from, to, promo, anim);
    if (!ok) this.render();
  }
  askPromo(color) {
    return new Promise(res => {
      const o = document.createElement("div"); o.className = "promo";
      o.innerHTML = ["q", "n", "r", "b"].map(p =>
        `<button data-p="${p}"><img src="${pieceUrl(this.pieceSet, color + p.toUpperCase())}" alt=""></button>`).join("");
      o.addEventListener("click", e => { const b = e.target.closest("button"); o.remove(); res(b ? b.dataset.p : null); });
      this.el.parentElement.appendChild(o);
    });
  }
}
