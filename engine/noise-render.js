/* Noise balls: renders a FleeCore scene as a field of colour noise. Every ball is a disc of its own noise texture that moves with the ball;
   the background is frozen noise. "noise" s = share of cells (background and ball textures) re-randomised every frame.
   A still ball is therefore invisible; a moving one is visible only through coherent motion.
   Server-side only: the client receives the rendered frames, never positions or roles. (Simulation bots removed.) */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.NoiseBalls = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var CELL = 2,
    GW = 200,
    GH = 150,
    NC = GW * GH;
  function xs(seed) {
    var x = seed >>> 0 || 1;
    return function () {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return (x >>> 0) / 4294967296;
    };
  }
  function makeRender(sc, o) {
    o = o || {};
    var WA = o.warp || 0,
      RING = !!o.ring,
      raw = new Uint8Array(NC),
      rtex = new Uint8Array(17 * 17),
      rdisc = [],
      wrow = new Float32Array(GH),
      wcol = new Float32Array(GW),
      wd1 = new Float32Array(GW + GH),
      wd2 = new Float32Array(GW + GH),
      wt = 0;
    var s = o.noise || 0,
      sb = o.ballNoise != null ? o.ballNoise : s,
      NP = o.phantoms || 0,
      R = o.R || 14,
      RC = Math.ceil(R / CELL),
      D = 2 * RC + 1,
      rnd = xs(sc.seed * 7919 + 3),
      N = sc.N,
      i,
      k;
    var bg = new Uint8Array(NC),
      frame = new Uint8Array(NC),
      outBuf = frame,
      tex = [],
      disc = [],
      r2 = (R / CELL) * (R / CELL);
    for (i = 0; i < NC; i++) bg[i] = (rnd() * 8) | 0;
    for (i = 0; i < N; i++) {
      var t = new Uint8Array(D * D);
      for (k = 0; k < D * D; k++) t[k] = (rnd() * 8) | 0;
      tex.push(t);
    }
    for (var dy = -RC; dy <= RC; dy++)
      for (var dx = -RC; dx <= RC; dx++)
        if (dx * dx + dy * dy <= r2)
          disc.push(dx, dy, (dy + RC) * D + (dx + RC));
    for (k = 0; k < rtex.length; k++) rtex[k] = (rnd() * 8) | 0;
    var rIn = o.ringSmall ? 2.2 : 4.5,
      rOut = o.ringSmall ? 4.2 : 7.6;
    for (var ry = -8; ry <= 8; ry++)
      for (var rx = -8; rx <= 8; rx++) {
        var rr = Math.hypot(rx, ry);
        if (rr >= rIn && rr <= rOut)
          rdisc.push(rx, ry, (ry + 8) * 17 + (rx + 8));
      }
    var ph1 = rnd() * 6.28,
      ph2 = rnd() * 6.28,
      ph3 = rnd() * 6.28,
      ph4 = rnd() * 6.28;
    function refresh(arr, p) {
      if (p <= 0) return;
      for (var j = 0, n = arr.length; j < n; j++)
        if (rnd() < p) arr[j] = (rnd() * 8) | 0;
    }
    var ph = []; // phantoms: ball-sized discs where the noise "boils" (re-randomised every frame) - no coherent texture, so not a ball
    for (i = 0; i < NP; i++) {
      var h0 = rnd() * 6.2832;
      ph.push({
        x: 40 + rnd() * 320,
        y: 40 + rnd() * 220,
        vx: Math.cos(h0) * 40,
        vy: Math.sin(h0) * 40,
        h: h0,
        sp: 45,
        flee: i === 0 && o.phantomFlee !== false,
        fx: 200,
        fy: 150,
      });
    }
    function movePhantoms(run) {
      var DT = 1 / 60;
      for (var j = 0; j < ph.length; j++) {
        var P = ph[j],
          wx,
          wy;
        P.fx += (run.cx - P.fx) * Math.min(1, DT / 0.12);
        P.fy += (run.cy - P.fy) * Math.min(1, DT / 0.12);
        var dx = P.x - P.fx,
          dy = P.y - P.fy,
          d = Math.hypot(dx, dy) + 1e-9;
        if (P.flee && d < 175) {
          var w = 250 * Math.min(1, Math.max(0.15, 1.2 - d / 175));
          wx = (dx / d) * w;
          wy = (dy / d) * w;
          if (P.x < 45 && wx < 0) {
            wy += (wy >= 0 ? 1 : -1) * -wx;
            wx = 0;
          }
          if (P.x > 355 && wx > 0) {
            wy += (wy >= 0 ? 1 : -1) * wx;
            wx = 0;
          }
          if (P.y < 45 && wy < 0) {
            wx += (wx >= 0 ? 1 : -1) * -wy;
            wy = 0;
          }
          if (P.y > 255 && wy > 0) {
            wx += (wx >= 0 ? 1 : -1) * wy;
            wy = 0;
          }
        } else {
          P.h += (rnd() - 0.5) * 0.25;
          if (rnd() < 0.02) P.sp = 30 + rnd() * 45;
          wx = Math.cos(P.h) * P.sp;
          wy = Math.sin(P.h) * P.sp;
        }
        var kv = DT / 0.3;
        P.vx += (wx - P.vx) * kv;
        P.vy += (wy - P.vy) * kv;
        P.x += P.vx * DT;
        P.y += P.vy * DT;
        if (P.x < R) {
          P.x = R;
          P.h = Math.PI - P.h;
          P.vx = Math.abs(P.vx);
        }
        if (P.x > 400 - R) {
          P.x = 400 - R;
          P.h = Math.PI - P.h;
          P.vx = -Math.abs(P.vx);
        }
        if (P.y < R) {
          P.y = R;
          P.h = -P.h;
          P.vy = Math.abs(P.vy);
        }
        if (P.y > 300 - R) {
          P.y = 300 - R;
          P.h = -P.h;
          P.vy = -Math.abs(P.vy);
        }
      }
    }
    function render(run) {
      refresh(bg, s);
      for (i = 0; i < N; i++) refresh(tex[i], sb);
      frame = WA > 0 ? raw : outBuf;
      frame.set(bg);
      if (ph.length) {
        movePhantoms(run);
        for (var j2 = 0; j2 < ph.length; j2++) {
          var px = Math.round(ph[j2].x / CELL),
            py = Math.round(ph[j2].y / CELL);
          for (var q2 = 0; q2 < disc.length; q2 += 3) {
            var X2 = px + disc[q2],
              Y2 = py + disc[q2 + 1];
            if (X2 >= 0 && X2 < GW && Y2 >= 0 && Y2 < GH)
              frame[Y2 * GW + X2] = (rnd() * 8) | 0;
          }
        }
      }
      for (i = 0; i < N; i++) {
        var cx = Math.round(run.x[i] / CELL),
          cy = Math.round(run.y[i] / CELL),
          T = tex[i];
        for (var q = 0; q < disc.length; q += 3) {
          var X = cx + disc[q],
            Y = cy + disc[q + 1];
          if (X >= 0 && X < GW && Y >= 0 && Y < GH)
            frame[Y * GW + X] = T[disc[q + 2]];
        }
      }
    }
    function finish(run) {
      if (RING) {
        refresh(rtex, sb);
        var qx = Math.round(run.cx / CELL),
          qy = Math.round(run.cy / CELL);
        for (var q3 = 0; q3 < rdisc.length; q3 += 3) {
          var X3 = qx + rdisc[q3],
            Y3 = qy + rdisc[q3 + 1];
          if (X3 >= 0 && X3 < GW && Y3 >= 0 && Y3 < GH)
            frame[Y3 * GW + X3] = rtex[rdisc[q3 + 2]];
        }
      }
      if (WA > 0) {
        // slowly moving ripples: every cell is sampled from a smoothly displaced place (up to ~WA cells)
        wt += 1 / 60;
        var X, Y;
        for (Y = 0; Y < GH; Y++) wrow[Y] = Math.sin(Y * 0.075 + wt * 1.7 + ph1);
        for (X = 0; X < GW; X++) wcol[X] = Math.sin(X * 0.06 - wt * 1.3 + ph2);
        for (X = 0; X < GW + GH; X++) {
          wd1[X] = Math.sin(X * 0.045 + wt * 1.1 + ph3);
          wd2[X] = Math.sin(X * 0.05 - wt * 0.9 + ph4);
        }
        for (Y = 0; Y < GH; Y++)
          for (X = 0; X < GW; X++) {
            var sx = X + Math.round(WA * (0.65 * wrow[Y] + 0.35 * wd1[X + Y])),
              sy =
                Y +
                Math.round(WA * (0.65 * wcol[X] + 0.35 * wd2[X - Y + GH - 1]));
            sx = (sx + GW) % GW;
            sy = (sy + GH) % GH;
            outBuf[Y * GW + X] = raw[sy * GW + sx];
          }
        frame = outBuf;
      }
    }
    var api = { frame: frame, R: R, RC: RC, noise: s, phantoms: ph };
    api.render = function (run) {
      render(run);
      finish(run);
    };
    return api;
  }
  function makeCursorMap(seed, o) {
    o = o || {};
    var rnd = xs(seed * 104729 + 11),
      g = function () {
        return (
          Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(6.2832 * rnd())
        );
      };
    var th0 = ((10 + rnd() * 10) * (rnd() < 0.5 ? -1 : 1) * Math.PI) / 180,
      G = 0.8 + rnd() * 0.45,
      ang0 = rnd() * 6.28,
      off = 40 + rnd() * 40,
      vx = 0,
      vy = 0,
      p0 = null,
      d = null,
      t = 0,
      ph = rnd() * 6.28,
      tj = 2 + rnd() * 1.5;
    return {
      th0: th0,
      G: G,
      step: function (px, py) {
        t += 1 / 60;
        if (o.jumps && t >= tj) {
          tj = t + 2 + rnd() * 1.5;
          th0 += ((20 + rnd() * 15) * (rnd() < 0.5 ? -1 : 1) * Math.PI) / 180;
          th0 = Math.max(-0.7, Math.min(0.7, th0));
          G = Math.max(0.7, Math.min(1.4, G * (0.8 + rnd() * 0.45)));
        } // the hand-to-ring mapping changes every 2-3.5 s
        if (!p0) {
          p0 = [px, py];
          d = o.start
            ? o.start.slice()
            : [
                Math.min(380, Math.max(20, px + Math.cos(ang0) * off)),
                Math.min(280, Math.max(20, py + Math.sin(ang0) * off)),
              ];
          return d.slice();
        } // o.start: the ring starts there (e.g. the centre), the hand can be anywhere
        var dx = px - p0[0],
          dy = py - p0[1];
        p0 = [px, py];
        if (Math.hypot(dx, dy) > 60) {
          dx = 0;
          dy = 0;
        } // pointer re-entered the field: no jump
        var th = th0 + 0.09 * Math.sin(t * 0.9 + ph),
          c = Math.cos(th),
          s = Math.sin(th);
        var DS = o.drift || 0;
        if (DS) {
          vx += -vx / 2 / 60 + DS * Math.sqrt(2 / 2 / 60) * g();
          vy += -vy / 2 / 60 + DS * Math.sqrt(2 / 2 / 60) * g();
        } // optional slow drift (off by default: it felt uncontrollable)
        d[0] = Math.min(
          400,
          Math.max(0, d[0] + G * (c * dx - s * dy) + vx / 60),
        );
        d[1] = Math.min(
          300,
          Math.max(0, d[1] + G * (s * dx + c * dy) + vy / 60),
        );
        return d.slice();
      },
    };
  }
  return {
    CELL: CELL,
    GW: GW,
    GH: GH,
    makeRender: makeRender,
    makeCursorMap: makeCursorMap,
  };
});
