/* CAPTCHA 1 "Fleeing dot" (game version of 2026-11-05, simulation bots removed): N dots; one of them runs away from the player's cursor (it sees the cursor with a small lag and has a speed/acceleration limit).
   The player has to click on it before the time runs out. Decoys wander and ignore the cursor.
   o.teasers : "lazy" decoys that also flee, but from a smaller radius, slowly and with a long lag.
   Noise is added to what is DRAWN (qx,qy); the click is tested against TRUE positions (x,y).
   Works in Node and in the browser. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.FleeCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var A = {
    W: 400,
    H: 300,
    N: 5,
    R: 9,
    DT: 1 / 60,
    SEL_R: 30,
    VCUR: 1200,
    ACC: 900,
  };
  var TAU = Math.PI * 2;
  function rngFrom(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }
  function wrapPi(a) {
    while (a > Math.PI) a -= TAU;
    while (a < -Math.PI) a += TAU;
    return a;
  }

  function makeScene(seed, o) {
    o = o || {};
    var rng = rngFrom(seed * 9973 + 11),
      N = o.n || A.N,
      F = (rng() * N) | 0,
      x0 = [],
      y0 = [],
      h0 = [],
      role = [],
      i,
      nt = Math.min(o.teasers || 0, N - 1);
    var cx0 = o.cx0 != null ? o.cx0 : A.W / 2,
      cy0 = o.cy0 != null ? o.cy0 : A.H / 2;
    for (i = 0; i < N; i++) {
      var x = 40 + rng() * (A.W - 80),
        y = 40 + rng() * (A.H - 80),
        dd = Math.hypot(x - cx0, y - cy0);
      if (dd < 60) {
        var k = 60 / (dd + 1e-6);
        x = clamp(cx0 + (x - cx0) * k, 30, A.W - 30);
        y = clamp(cy0 + (y - cy0) * k, 30, A.H - 30);
      }
      x0.push(x);
      y0.push(y);
      h0.push(rng() * TAU);
      role.push("D");
    }
    role[F] = "F";
    while (nt > 0) {
      var q = (rng() * N) | 0;
      if (role[q] === "D") {
        role[q] = "T";
        nt--;
      }
    }
    var Rr = o.R || [120, 160],
      vm = o.vmax || [200, 240],
      tt = o.tau || [0.12, 0.22];
    var pf = {
      R: Rr[0] + rng() * (Rr[1] - Rr[0]),
      vmax: vm[0] + rng() * (vm[1] - vm[0]),
      tau: tt[0] + rng() * (tt[1] - tt[0]),
    };
    var pt = { R: o.tR || 70, vmax: o.tV || 90, tau: o.tT || 0.7 };
    return {
      seed: seed,
      N: N,
      F: F,
      role: role,
      x0: x0,
      y0: y0,
      h0: h0,
      pf: pf,
      pt: pt,
      inertia: o.inertia != null ? o.inertia : 0.35,
      weave: o.weave != null ? o.weave : 25,
      hitWin: o.hitWin != null ? o.hitWin : 0.3,
      jit: o.jit || null,
      limit: o.limit || 8,
      cx0: cx0,
      cy0: cy0,
      opts: o,
    };
  }
  function newRun(sc) {
    var N = sc.N,
      r = {
        sc: sc,
        k: 0,
        t: 0,
        done: false,
        picked: null,
        pickT: null,
        cx: sc.cx0,
        cy: sc.cy0,
        fx: sc.cx0,
        fy: sc.cy0,
        sx: sc.cx0,
        sy: sc.cy0,
        x: sc.x0.slice(),
        y: sc.y0.slice(),
        vx: new Array(N).fill(0),
        vy: new Array(N).fill(0),
        h: sc.h0.slice(),
        sp: new Array(N).fill(45),
        cs: new Array(N).fill(45),
        qx: sc.x0.slice(),
        qy: sc.y0.slice(),
        nx: new Array(N).fill(0),
        ny: new Array(N).fill(0),
        jr: rngFrom(sc.seed * 131 + 17),
        gx: new Array(N).fill(0),
        gy: new Array(N).fill(0),
        tGoal: new Array(N).fill(0),
        scared: new Array(N).fill(false),
        wv: new Array(N).fill(0),
        rngs: [],
        hx: [],
        hy: [],
      },
      i;
    for (i = 0; i < N; i++) {
      r.rngs.push(rngFrom(sc.seed * 131 + i * 17 + 5));
      r.gx[i] = 40 + r.rngs[i]() * (A.W - 80);
      r.gy[i] = 40 + r.rngs[i]() * (A.H - 80);
      r.vx[i] = Math.cos(r.h[i]) * 45;
      r.vy[i] = Math.sin(r.h[i]) * 45;
    }
    return r;
  }
  /* direction away from (ex,ey), sliding along walls instead of running into them */
  function fleeDir(x, y, ex, ey, B, ang) {
    var dx = x - ex,
      dy = y - ey,
      d = Math.hypot(dx, dy) || 1e-6,
      ux = dx / d,
      uy = dy / d,
      M = A.R,
      w,
      comp,
      s;
    B = B || 38;
    if (ang) {
      var ca = Math.cos(ang),
        sa = Math.sin(ang),
        rx = ux * ca - uy * sa;
      uy = ux * sa + uy * ca;
      ux = rx;
    }
    if (ux < 0 && x < M + B) {
      w = clamp((M + B - x) / B, 0, 1);
      comp = -ux * w;
      s = Math.abs(uy) < 0.12 ? (y < A.H / 2 ? 1 : -1) : uy > 0 ? 1 : -1;
      ux += comp;
      uy += s * comp;
    }
    if (ux > 0 && x > A.W - M - B) {
      w = clamp((x - (A.W - M - B)) / B, 0, 1);
      comp = ux * w;
      s = Math.abs(uy) < 0.12 ? (y < A.H / 2 ? 1 : -1) : uy > 0 ? 1 : -1;
      ux -= comp;
      uy += s * comp;
    }
    if (uy < 0 && y < M + B) {
      w = clamp((M + B - y) / B, 0, 1);
      comp = -uy * w;
      s = Math.abs(ux) < 0.12 ? (x < A.W / 2 ? 1 : -1) : ux > 0 ? 1 : -1;
      uy += comp;
      ux += s * comp;
    }
    if (uy > 0 && y > A.H - M - B) {
      w = clamp((y - (A.H - M - B)) / B, 0, 1);
      comp = uy * w;
      s = Math.abs(ux) < 0.12 ? (x < A.W / 2 ? 1 : -1) : ux > 0 ? 1 : -1;
      uy -= comp;
      ux += s * comp;
    }
    var l = Math.hypot(ux, uy) || 1e-6;
    return [ux / l, uy / l];
  }
  /* calm wandering: heading turns towards a slowly changing goal, speed 30..75 px/s */
  function wanderVel(run, i) {
    var DT = A.DT,
      rg = run.rngs[i],
      M = 40;
    if (
      run.t >= run.tGoal[i] ||
      Math.hypot(run.gx[i] - run.x[i], run.gy[i] - run.y[i]) < 25
    ) {
      run.gx[i] = M + rg() * (A.W - 2 * M);
      run.gy[i] = M + rg() * (A.H - 2 * M);
      run.tGoal[i] = run.t + 1.5 + rg() * 1.5;
    }
    var dd = wrapPi(
        Math.atan2(run.gy[i] - run.y[i], run.gx[i] - run.x[i]) - run.h[i],
      ),
      om = 2.6 * DT;
    run.h[i] += clamp(dd, -om, om);
    if (run.k % 42 === 0) run.sp[i] = 30 + rg() * 45;
    run.cs[i] += clamp(run.sp[i] - run.cs[i], -110 * DT, 110 * DT);
    return [Math.cos(run.h[i]) * run.cs[i], Math.sin(run.h[i]) * run.cs[i]];
  }
  /* one tick. (tx,ty): where the cursor wants to be (absolute). click: {x,y} or null */
  function step(run, tx, ty, click) {
    if (run.done) return;
    var sc = run.sc,
      DT = A.DT,
      N = sc.N,
      i,
      d;
    var dx = tx - run.cx,
      dy = ty - run.cy,
      len = Math.hypot(dx, dy),
      cap = A.VCUR * DT;
    if (len > cap) {
      dx *= cap / len;
      dy *= cap / len;
    }
    run.cx = clamp(run.cx + dx, 0, A.W);
    run.cy = clamp(run.cy + dy, 0, A.H);
    run.fx += (run.cx - run.fx) * Math.min(1, DT / sc.pf.tau);
    run.fy += (run.cy - run.fy) * Math.min(1, DT / sc.pf.tau); // what the runner "sees"
    run.sx += (run.cx - run.sx) * Math.min(1, DT / sc.pt.tau);
    run.sy += (run.cy - run.sy) * Math.min(1, DT / sc.pt.tau); // what the lazy decoys "see"
    for (i = 0; i < N; i++) {
      var role = sc.role[i],
        par = role === "F" ? sc.pf : role === "T" ? sc.pt : null,
        vdx = 0,
        vdy = 0,
        scared = false;
      if (par) {
        var ex = role === "F" ? run.fx : run.sx,
          ey = role === "F" ? run.fy : run.sy;
        d = Math.hypot(run.x[i] - ex, run.y[i] - ey);
        if (d < par.R) {
          scared = true;
          var wa = 0;
          if (sc.weave > 0) {
            var wg =
                Math.sqrt(-2 * Math.log(run.rngs[i]() + 1e-12)) *
                Math.cos(TAU * run.rngs[i]()),
              aw = DT / 0.7;
            run.wv[i] +=
              -run.wv[i] * aw +
              ((sc.weave * Math.PI) / 180) * Math.sqrt(2 * aw) * wg;
            wa = run.wv[i];
          }
          var dir = fleeDir(
              run.x[i],
              run.y[i],
              ex,
              ey,
              38 + 0.6 * Math.hypot(run.vx[i], run.vy[i]) * sc.inertia,
              wa,
            ),
            want = par.vmax * clamp(1.2 - d / par.R, 0.12, 1);
          vdx = dir[0] * want;
          vdy = dir[1] * want;
        }
      }
      if (!scared) {
        var wv = wanderVel(run, i);
        vdx = wv[0];
        vdy = wv[1];
      }
      run.scared[i] = scared;
      var kv = Math.min(1, DT / Math.max(DT, sc.inertia)); // inertia: velocity relaxes towards the wanted one with time constant sc.inertia (0 = old, almost instant turning)
      var ax = (vdx - run.vx[i]) * kv,
        ay = (vdy - run.vy[i]) * kv,
        al = Math.hypot(ax, ay),
        lim = A.ACC * DT;
      if (al > lim) {
        ax *= lim / al;
        ay *= lim / al;
      }
      run.vx[i] += ax;
      run.vy[i] += ay;
      run.x[i] += run.vx[i] * DT;
      run.y[i] += run.vy[i] * DT;
      var sp = Math.hypot(run.vx[i], run.vy[i]);
      if (sp > 12) {
        var hh = Math.atan2(run.vy[i], run.vx[i]);
        if (scared) {
          run.h[i] = hh;
          run.cs[i] = Math.min(sp, 75);
        }
      }
      if (run.x[i] < A.R) {
        run.x[i] = A.R;
        run.vx[i] = Math.abs(run.vx[i]) * 0.2;
        run.h[i] = Math.PI - run.h[i];
      } else if (run.x[i] > A.W - A.R) {
        run.x[i] = A.W - A.R;
        run.vx[i] = -Math.abs(run.vx[i]) * 0.2;
        run.h[i] = Math.PI - run.h[i];
      }
      if (run.y[i] < A.R) {
        run.y[i] = A.R;
        run.vy[i] = Math.abs(run.vy[i]) * 0.2;
        run.h[i] = -run.h[i];
      } else if (run.y[i] > A.H - A.R) {
        run.y[i] = A.H - A.R;
        run.vy[i] = -Math.abs(run.vy[i]) * 0.2;
        run.h[i] = -run.h[i];
      }
    }
    if (sc.jit) {
      var J = sc.jit,
        jg = function () {
          return (
            Math.sqrt(-2 * Math.log(run.jr() + 1e-12)) *
            Math.cos(TAU * run.jr())
          );
        },
        a2 = DT / (J.tau || 0.2),
        sd2 = J.sigma * Math.sqrt(2 * a2);
      for (i = 0; i < N; i++) {
        if (J.kind === "ou") {
          run.nx[i] += -run.nx[i] * a2 + sd2 * jg();
          run.ny[i] += -run.ny[i] * a2 + sd2 * jg();
        } else {
          run.nx[i] = J.sigma * jg();
          run.ny[i] = J.sigma * jg();
        }
        run.qx[i] = run.x[i] + run.nx[i];
        run.qy[i] = run.y[i] + run.ny[i];
      }
    } else
      for (i = 0; i < N; i++) {
        run.qx[i] = run.x[i];
        run.qy[i] = run.y[i];
      }
    run.k++;
    run.t = run.k * DT;
    run.hx.push(run.x.slice());
    run.hy.push(run.y.slice());
    if (run.hx.length > 40) {
      run.hx.shift();
      run.hy.shift();
    }
    if (click) {
      var best = -1,
        bd = A.SEL_R,
        nb = Math.min(run.hx.length, 1 + Math.round(sc.hitWin / DT)),
        kk;
      for (i = 0; i < N; i++) {
        d = 1e9;
        for (kk = 0; kk < nb; kk++) {
          var dd2 = Math.hypot(
            click.x - run.hx[run.hx.length - 1 - kk][i],
            click.y - run.hy[run.hy.length - 1 - kk][i],
          );
          if (dd2 < d) d = dd2;
        }
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
      run.picked = best;
      run.pickT = run.t;
      run.done = true;
    } else if (run.t >= sc.limit) run.done = true;
  }
  function result(run) {
    return {
      pass: run.picked === run.sc.F && run.pickT <= run.sc.limit + 1e-9,
      picked: run.picked,
      t: run.pickT,
    };
  }

  var PRESETS = {
    flee: {
      label: "Running away",
      so: {
        R: [120, 160],
        vmax: [200, 240],
        tau: [0.12, 0.22],
        inertia: 0.4,
        hitWin: 0.3,
      },
    },
    shy: {
      label: "Timid",
      so: {
        R: [190, 240],
        vmax: [140, 180],
        tau: [0.2, 0.35],
        inertia: 0.35,
        hitWin: 0.3,
      },
    },
    fast: {
      label: "Fast",
      so: {
        R: [90, 120],
        vmax: [290, 340],
        tau: [0.1, 0.16],
        inertia: 0.25,
        hitWin: 0.3,
      },
    },
  };
  return {
    PRESETS: PRESETS,
    A: A,
    rngFrom: rngFrom,
    makeScene: makeScene,
    newRun: newRun,
    step: step,
    result: result,
    fleeDir: fleeDir,
    wrapPi: wrapPi,
  };
});
