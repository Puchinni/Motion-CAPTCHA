"use strict";
/* CAPTCHA 2 - "Dodge in the noise". The whole field is colour noise; the player's ring, the hunters and the mines are
   made of the same noise, so a still object is invisible and only motion reveals it. The ring is NOT under the
   pointer: it is offset and slightly rotated, and only the movement of the hand matters. Survive 8 s without
   touching a ball or the dashed fence.
   Server keeps everything; the browser receives only the frames (200x150 cells, colour index 0..7). */
const D = require("../../engine/dodge-core.js");
const NB = require("../../engine/noise-render.js");
const { NOISE } = require("../config");

D.A.R = 14; // ball radius used by this game (as in the original page)
const A = D.A,
  GW = NB.GW,
  GH = NB.GH,
  NC = GW * GH;
const MAX_STEP = 50; // hand movement applied per tick (arena px); bursts that arrive together are spread over ticks
function num(v) {
  return typeof v === "number" && Number.isFinite(v);
}

class DodgeNoiseGame {
  constructor(opts, seed) {
    this.opts = opts;
    this.seed = seed;
    const L = NOISE.levels[opts.level],
      r = D.rngFrom(seed * 3 + 7),
      cx0 = 80 + r() * 240,
      cy0 = 70 + r() * 160;
    this.sc = D.makeScene(
      seed,
      Object.assign({}, D.PRESETS.flee.so, {
        mode: "avoid",
        limit: NOISE.limit,
        n: L.n,
        hunters: L.hunters,
        smart: 2,
        huntV: L.huntV,
        sprint: NOISE.sprint,
        ringV: NOISE.ringV,
        wall: NOISE.wall,
        spread: true,
        minStart: 90,
        cx0,
        cy0,
      }),
    );
    this.run = D.newRun(this.sc);
    this.rend = NB.makeRender(this.sc, { noise: opts.flicker, ring: true });
    this.rend.render(this.run);
    this.map = NB.makeCursorMap(seed, { start: [this.run.cx, this.run.cy] });
    this.ptr = { x: 200, y: 150 };
    this.pend = { x: 0, y: 0 };
    this.phase = "ready";
    this.sent = null; // last frame sent to the browser (deltas are computed against it)
  }
  view() {
    return {
      kind: "noise",
      grid: { w: GW, h: GH },
      arena: { w: A.W, h: A.H },
      wall: NOISE.wall,
      limit: this.sc.limit,
    };
  }
  /* messages from the browser: {t:'go'} {t:'m',dx,dy} (hand movement in arena px) */
  onMessage(m) {
    if (m.t === "go" && this.phase === "ready") {
      this.phase = "play";
      this.pend.x = 0;
      this.pend.y = 0;
      return "started";
    } // hand movement before the start does not count
    if (
      m.t === "m" &&
      (this.phase === "ready" || this.phase === "play") &&
      num(m.dx) &&
      num(m.dy)
    ) {
      this.pend.x = Math.max(-400, Math.min(400, this.pend.x + m.dx));
      this.pend.y = Math.max(-400, Math.min(400, this.pend.y + m.dy));
    }
  }
  tick() {
    const p = this.pend,
      l = Math.hypot(p.x, p.y),
      k = l > MAX_STEP ? MAX_STEP / l : 1;
    this.ptr.x += p.x * k;
    this.ptr.y += p.y * k;
    p.x -= p.x * k;
    p.y -= p.y * k;
    const d = this.map.step(this.ptr.x, this.ptr.y);
    D.step(this.run, d[0], d[1], null);
    this.rend.render(this.run);
    if (this.run.done) this.phase = "done";
  }
  /* Binary frame: [kind u8: 1 full | 2 delta][phase u8][time left, centiseconds u16 LE] + payload
     full : 15000 bytes, two cells per byte (low nibble = even cell)
     delta: u16 count + count x (u16 cell index LE, u8 value) - changes since the previous frame sent */
  frame() {
    const f = this.rend.frame,
      ph = this.phase === "ready" ? 0 : this.phase === "play" ? 1 : 2;
    const tl = Math.max(0, Math.round((this.sc.limit - this.run.t) * 100));
    let changed = 0;
    if (this.sent)
      for (let i = 0; i < NC; i++) if (f[i] !== this.sent[i]) changed++;
    let buf;
    if (this.sent && 6 + changed * 3 < 4 + NC / 2) {
      buf = Buffer.allocUnsafe(6 + changed * 3);
      buf[0] = 2;
      buf.writeUInt16LE(changed, 4);
      let o = 6;
      for (let i = 0; i < NC; i++)
        if (f[i] !== this.sent[i]) {
          buf.writeUInt16LE(i, o);
          buf[o + 2] = f[i];
          o += 3;
        }
    } else {
      buf = Buffer.allocUnsafe(4 + NC / 2);
      buf[0] = 1;
      for (let i = 0, o = 4; i < NC; i += 2, o++)
        buf[o] = f[i] | (f[i + 1] << 4);
    }
    buf[1] = ph;
    buf.writeUInt16LE(tl, 2);
    if (!this.sent) this.sent = new Uint8Array(NC);
    this.sent.set(f);
    return buf;
  }
  passed() {
    return D.result(this.run).pass;
  }
  playTime() {
    return this.run.t;
  }
}

module.exports = { DodgeNoiseGame, DT: A.DT };
