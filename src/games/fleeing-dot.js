"use strict";
/* CAPTCHA 1 - "Fleeing dot". N plain dots; one of them runs away from the player's cursor, the others wander.
   The player must click the runaway dot before time runs out.
   Server keeps: which dot is the runner, the TRUE positions, the cursor. The browser receives only the DRAWN
   positions (true position + tremor) and the time left. A click is checked against the true positions of the
   last 0.3 s, which also absorbs normal network latency. */
const F = require("../../engine/fleeing-dot-core.js");
const { DOT } = require("../config");

const A = F.A,
  PAD_OUT = 60;
function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}
function num(v) {
  return typeof v === "number" && Number.isFinite(v);
}

class FleeingDotGame {
  constructor(opts, seed) {
    this.opts = opts;
    this.seed = seed;
    const so = JSON.parse(JSON.stringify(F.PRESETS[opts.profile].so));
    so.limit = opts.time;
    so.teasers = 0;
    so.n = opts.dots;
    so.jit = DOT.tremor[opts.tremor] || null;
    so.weave = DOT.weave;
    this.so = so;
    this.sc = F.makeScene(seed, so); // preview scene (cursor assumed in the centre), rebuilt at start like the original game
    this.run = F.newRun(this.sc);
    this.phase = "ready";
    this.ptr = { x: A.W / 2, y: A.H / 2 };
    this.click = null;
  }
  view() {
    return {
      kind: "dot",
      arena: { w: A.W, h: A.H },
      dotR: A.R,
      clickR: A.SEL_R,
      limit: this.so.limit,
      dots: this.sc.N,
    };
  }
  /* messages from the browser: {t:'start',x,y} {t:'p',x,y} {t:'c',x,y} */
  onMessage(m) {
    if (!num(m.x) || !num(m.y)) return;
    const x = clamp(m.x, -PAD_OUT, A.W + PAD_OUT),
      y = clamp(m.y, -PAD_OUT, A.H + PAD_OUT);
    if (m.t === "start" && this.phase === "ready") {
      const so = Object.assign({}, this.so, {
        cx0: clamp(x, 0, A.W),
        cy0: clamp(y, 0, A.H),
      }); // the cursor starts where the pointer is
      this.sc = F.makeScene(this.seed, so);
      this.run = F.newRun(this.sc);
      this.ptr = { x, y };
      this.phase = "play";
      return "started";
    }
    if (this.phase !== "play") return;
    if (m.t === "p") {
      this.ptr.x = x;
      this.ptr.y = y;
    } else if (m.t === "c") {
      this.ptr.x = x;
      this.ptr.y = y;
      if (!this.click) this.click = { x, y };
    }
  }
  tick() {
    const c = this.click;
    this.click = null;
    F.step(this.run, this.ptr.x, this.ptr.y, c);
    if (this.run.done) this.phase = "done";
  }
  frame() {
    const r = this.run,
      q = new Array(this.sc.N * 2);
    for (let i = 0; i < this.sc.N; i++) {
      q[2 * i] = Math.round(r.qx[i] * 10) / 10;
      q[2 * i + 1] = Math.round(r.qy[i] * 10) / 10;
    }
    return JSON.stringify({
      t: "f",
      ph: this.phase,
      tl: Math.max(0, Math.round((this.sc.limit - r.t) * 10) / 10),
      q,
    });
  }
  passed() {
    return F.result(this.run).pass;
  }
  playTime() {
    return this.run.pickT != null ? this.run.pickT : this.run.t;
  }
}

module.exports = { FleeingDotGame, DT: A.DT };
