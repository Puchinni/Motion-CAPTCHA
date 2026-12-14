/* Physics for CAPTCHA 2 "Dodge in the noise" (extended FleeCore: modes flee/chase/avoid, "pincer" hunters, fence; simulation bots removed).
   Original header: N dots; one of them runs away from the player's cursor (it sees the cursor with a small lag and has a speed/acceleration limit).
   The player has to click on it before the time runs out. Decoys wander and ignore the cursor.
   o.teasers : "lazy" decoys that also flee, but from a smaller radius, slowly and with a long lag.
   Noise is added to what is DRAWN (qx,qy); the click is tested against TRUE positions (x,y).
   Works in Node and in the browser. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DodgeCore = factory();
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
        dd = Math.hypot(x - cx0, y - cy0),
        md = o.minStart || 60;
      if (dd < md) {
        var k = md / (dd + 1e-6);
        x = clamp(cx0 + (x - cx0) * k, 30, A.W - 30);
        y = clamp(cy0 + (y - cy0) * k, 30, A.H - 30);
      }
      x0.push(x);
      y0.push(y);
      h0.push(rng() * TAU);
      role.push("D");
    }
    if (o.spread) {
      // spread spawn: best-candidate sampling - every new ball goes to the free-est place, never closer than minStart to the ring start
      var md2 = o.minStart || 90;
      x0.length = 0;
      y0.length = 0;
      for (i = 0; i < N; i++) {
        var bx = 200,
          by = 150,
          bsc = -1;
        for (var c2 = 0; c2 < 24; c2++) {
          var qx = 30 + rng() * (A.W - 60),
            qy = 30 + rng() * (A.H - 60),
            dr = Math.hypot(qx - cx0, qy - cy0);
          if (dr < md2) continue;
          var mm = dr * 0.7;
          for (var e2 = 0; e2 < x0.length; e2++)
            mm = Math.min(mm, Math.hypot(qx - x0[e2], qy - y0[e2]));
          if (mm > bsc) {
            bsc = mm;
            bx = qx;
            by = qy;
          }
        }
        if (bsc < 0) {
          var aa = rng() * TAU;
          bx = clamp(cx0 + Math.cos(aa) * md2, 30, A.W - 30);
          by = clamp(cy0 + Math.sin(aa) * md2, 30, A.H - 30);
        }
        x0.push(bx);
        y0.push(by);
      }
    }
    role[F] = "F";
    if (o.mode === "avoid")
      for (i = 0; i < N; i++)
        role[i] = o.smart === 2 && i >= (o.hunters || 2) ? "D" : "F"; // smart 2: first hunters hunt, the rest are drifting mines   // avoid: every ball hunts the cursor
    if (o.honeypot) {
      var hq = 0;
      while (hq < 50) {
        var hh = (rng() * N) | 0;
        if (role[hh] === "D") {
          role[hh] = "H";
          break;
        }
        hq++;
      }
    }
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
    var pt = { R: o.tR || 70, vmax: o.tV || 90, tau: o.tT || 0.7 },
      ph = { R: 170, vmax: 230, tau: 0.1 };
    return {
      seed: seed,
      mode: o.mode || "flee",
      N: N,
      F: F,
      role: role,
      x0: x0,
      y0: y0,
      h0: h0,
      pf: pf,
      pt: pt,
      ph: ph,
      honeypot: !!o.honeypot,
      dodge: o.dodge ? (o.dodge === true || o.dodge === 1 ? 85 : +o.dodge) : 0,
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
        side: new Array(N).fill(1),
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
      cap = (sc.opts.ringV || A.VCUR) * DT;
    if (len > cap) {
      dx *= cap / len;
      dy *= cap / len;
    }
    run.cx = clamp(run.cx + dx, 0, A.W);
    run.cy = clamp(run.cy + dy, 0, A.H);
    run.ch = run.ch || [];
    run.ch.push(run.cx, run.cy);
    if (run.ch.length > 26) run.ch.splice(0, 2);
    run.robT = (run.robT || 0) - DT;
    if (run.ch.length === 26) {
      // last 0.2 s of the cursor: fast, steady speed and a straight line = "robotic"
      var pl = 0,
        sp1 = 0,
        sp2 = 0,
        q;
      for (q = 2; q < 26; q += 2) {
        var sg =
          Math.hypot(run.ch[q] - run.ch[q - 2], run.ch[q + 1] - run.ch[q - 1]) *
          60;
        pl += sg / 60;
        sp1 += sg;
        sp2 += sg * sg;
      }
      var mS = sp1 / 12,
        cv = Math.sqrt(Math.max(0, sp2 / 12 - mS * mS)) / (mS + 1e-9),
        chord = Math.hypot(run.ch[24] - run.ch[0], run.ch[25] - run.ch[1]);
      if (mS > 450 && cv < 0.12 && chord / (pl + 1e-9) > 0.985) run.robT = 1.2;
    }
    run.fx += (run.cx - run.fx) * Math.min(1, DT / sc.pf.tau);
    run.fy += (run.cy - run.fy) * Math.min(1, DT / sc.pf.tau); // what the runner "sees"
    run.sx += (run.cx - run.sx) * Math.min(1, DT / sc.pt.tau);
    run.sy += (run.cy - run.sy) * Math.min(1, DT / sc.pt.tau); // what the lazy decoys "see"
    if (sc.mode === "avoid") {
      // hunters see the ring a bit late, estimate its velocity and share the work: one chases with lead, the others cut off its way
      var opx = run.hfx == null ? run.fx : run.hfx,
        opy = run.hfy == null ? run.fy : run.hfy;
      run.hfx = run.fx;
      run.hfy = run.fy;
      run.pvx = (run.pvx || 0) + ((run.fx - opx) / DT - (run.pvx || 0)) * 0.1;
      run.pvy = (run.pvy || 0) + ((run.fy - opy) / DT - (run.pvy || 0)) * 0.1;
      var ordr = [];
      for (i = 0; i < N; i++) ordr.push(i);
      ordr.sort(function (a2, b2) {
        return (
          Math.hypot(run.x[a2] - run.fx, run.y[a2] - run.fy) -
          Math.hypot(run.x[b2] - run.fx, run.y[b2] - run.fy)
        );
      });
      run.hrank = [];
      for (i = 0; i < N; i++) run.hrank[ordr[i]] = i;
      if (sc.opts.smart === 2) {
        // "pincers": hunters spread around the ring, circle it in opposite directions and squeeze the circle; restart when it escapes
        var hs = [];
        for (i = 0; i < N; i++) if (sc.role[i] === "F") hs.push(i);
        run.pt = (run.pt || 0) + DT;
        var dmn = 1e9;
        hs.forEach(function (h) {
          dmn = Math.min(dmn, Math.hypot(run.x[h] - run.fx, run.y[h] - run.fy));
        });
        if (!run.th || (run.pt > 1 && dmn > (run.rr || 0) + 90) || run.pt > 5) {
          run.th = {};
          run.pt = 0;
          var a0 = Math.atan2(run.y[hs[0]] - run.fy, run.x[hs[0]] - run.fx);
          hs.forEach(function (h, k) {
            run.th[h] = a0 + (k * 2 * Math.PI) / hs.length;
          });
        }
        run.rr = Math.max(0, 115 - 32 * run.pt);
        hs.forEach(function (h, k) {
          run.th[h] += (k % 2 ? -1 : 1) * 0.8 * DT;
        });
      }
    }
    for (i = 0; i < N; i++) {
      var rob = sc.honeypot && run.robT > 0,
        role = sc.role[i],
        par =
          role === "F"
            ? rob
              ? null
              : sc.pf
            : role === "T"
              ? sc.pt
              : role === "H" && rob
                ? sc.ph
                : null,
        vdx = 0,
        vdy = 0,
        scared = false; // honeypot mode: while the cursor moves 'robotically' the real target ignores it and the trap ball reacts instead
      if (par) {
        var ex = role === "F" ? run.fx : role === "H" ? run.cx : run.sx,
          ey = role === "F" ? run.fy : role === "H" ? run.cy : run.sy;
        d = Math.hypot(run.x[i] - ex, run.y[i] - ey);
        if (sc.mode === "avoid" && sc.opts.smart === 2) {
          scared = true;
          var HV2 = sc.opts.huntV || 70,
            th2 = run.th[i],
            g2x = clamp(
              run.fx + run.pvx * 0.4 + run.rr * Math.cos(th2),
              15,
              A.W - 15,
            ),
            g2y = clamp(
              run.fy + run.pvy * 0.4 + run.rr * Math.sin(th2),
              15,
              A.H - 15,
            );
          var e2x = g2x - run.x[i],
            e2y = g2y - run.y[i],
            e2l = Math.hypot(e2x, e2y) + 1e-9,
            hv2 = HV2 * (run.rr < 40 ? 1.4 : 1),
            wob = 0.35 * Math.sin(run.t * 1.9 + i * 2.1);
          var bx2 = (e2x / e2l) * Math.min(hv2, e2l * 4),
            by2 = (e2y / e2l) * Math.min(hv2, e2l * 4);
          vdx = bx2 * Math.cos(wob) - by2 * Math.sin(wob);
          vdy = bx2 * Math.sin(wob) + by2 * Math.cos(wob);
          for (var j2 = 0; j2 < N; j2++)
            if (j2 !== i) {
              var q2x = run.x[i] - run.x[j2],
                q2y = run.y[i] - run.y[j2],
                q2l = Math.hypot(q2x, q2y) + 1e-9;
              if (q2l < 40) {
                vdx += (q2x / q2l) * (40 - q2l) * 3;
                vdy += (q2y / q2l) * (40 - q2l) * 3;
              }
            }
        } else if (sc.mode === "avoid" && sc.opts.smart) {
          scared = true;
          var HV = sc.opts.huntV || 80,
            sp0 = Math.hypot(run.pvx, run.pvy),
            rk = run.hrank[i],
            gx0,
            gy0,
            mvx = sp0 > 30 ? run.pvx / sp0 : 0,
            mvy = sp0 > 30 ? run.pvy / sp0 : 0;
          if (rk === 0) {
            var Tl = Math.min(0.8, d / HV);
            gx0 = run.fx + run.pvx * Tl;
            gy0 = run.fy + run.pvy * Tl;
          } // pursuer with lead
          else if (sp0 > 30) {
            var sd = rk === 1 ? 1 : -1,
              Tc = 0.9;
            gx0 = run.fx + run.pvx * Tc - mvy * sd * 55;
            gy0 = run.fy + run.pvy * Tc + mvx * sd * 55;
          } // cut off ahead and to the side
          else {
            var ang = Math.atan2(run.y[i] - run.fy, run.x[i] - run.fx);
            gx0 = run.fx + Math.cos(ang) * 45;
            gy0 = run.fy + Math.sin(ang) * 45;
          } // ring is still: close the circle around it
          gx0 = clamp(gx0, 15, A.W - 15);
          gy0 = clamp(gy0, 15, A.H - 15);
          var tdx = gx0 - run.x[i],
            tdy = gy0 - run.y[i],
            tdl = Math.hypot(tdx, tdy) + 1e-9,
            hv = HV * (d < 70 ? sc.opts.sprint || 1.7 : 1);
          vdx = (tdx / tdl) * Math.min(hv, tdl * 4);
          vdy = (tdy / tdl) * Math.min(hv, tdl * 4);
          for (var jj = 0; jj < N; jj++)
            if (jj !== i) {
              var sx2 = run.x[i] - run.x[jj],
                sy2 = run.y[i] - run.y[jj],
                sl = Math.hypot(sx2, sy2) + 1e-9;
              if (sl < 45) {
                vdx += (sx2 / sl) * (45 - sl) * 3;
                vdy += (sy2 / sl) * (45 - sl) * 3;
              }
            } // do not bunch up
        } else if (sc.mode === "chase" || sc.mode === "avoid") {
          // chase mode: the target walks up to the (perceived) cursor and stops ~22 px from it; lazy decoys do the same weakly within their radius
          var cr = role === "F" ? 1e9 : par.R * 1.7;
          if (d < cr) {
            scared = true;
            var ux0 = (ex - run.x[i]) / (d + 1e-9),
              uy0 = (ey - run.y[i]) / (d + 1e-9),
              wa0 = 0;
            if (sc.weave > 0) {
              var wg0 =
                  Math.sqrt(-2 * Math.log(run.rngs[i]() + 1e-12)) *
                  Math.cos(TAU * run.rngs[i]()),
                aw0 = DT / 0.7;
              run.wv[i] +=
                -run.wv[i] * aw0 +
                ((sc.weave * Math.PI) / 180) * Math.sqrt(2 * aw0) * wg0;
              wa0 = run.wv[i];
            }
            var ca0 = Math.cos(wa0),
              sa0 = Math.sin(wa0),
              want0 =
                sc.mode === "avoid"
                  ? par.vmax * (sc.opts.avoidK || 0.7) * clamp(d / 40, 0.3, 1)
                  : par.vmax * 0.8 * clamp((d - 22) / 60, 0, 1);
            vdx = (ux0 * ca0 - uy0 * sa0) * want0;
            vdy = (ux0 * sa0 + uy0 * ca0) * want0;
          }
        } else if (d < par.R) {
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
          if (sc.dodge && role !== "T") {
            if (!run.scared[i]) {
              var px0 = -(run.y[i] - ey),
                py0 = run.x[i] - ex;
              run.side[i] =
                px0 * (A.W / 2 - run.x[i]) + py0 * (A.H / 2 - run.y[i]) >= 0
                  ? 1
                  : -1;
            }
            wa += (run.side[i] * sc.dodge * Math.PI) / 180;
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
        if (sc.mode === "avoid" && sc.opts.spread)
          for (var j3 = 0; j3 < N; j3++)
            if (j3 !== i) {
              var r3x = run.x[i] - run.x[j3],
                r3y = run.y[i] - run.y[j3],
                r3 = Math.hypot(r3x, r3y) + 1e-9;
              if (r3 < 70) {
                vdx += (r3x / r3) * (70 - r3) * 1.5;
                vdy += (r3y / r3) * (70 - r3) * 1.5;
              }
            } // mines keep apart, so they stay spread over the field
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
    if (sc.mode === "avoid") {
      var wm = sc.opts.wall || 0;
      var outF =
        run.cx < wm || run.cx > A.W - wm || run.cy < wm || run.cy > A.H - wm;
      if (!outF) run.armed = true;
      if (wm && run.t > 1 && run.armed && outF) {
        // the fence counts only after the ring has been inside once
        run.touched = true;
        run.wallHit = true;
        run.done = true;
      } // the ring must stay inside the fence
      for (i = 0; i < N; i++)
        if (
          run.t > 1 &&
          Math.hypot(run.x[i] - run.cx, run.y[i] - run.cy) < 22
        ) {
          run.touched = true;
          run.done = true;
        }
      if (run.t >= sc.limit) run.done = true;
      return;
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
    if (run.sc.mode === "avoid")
      return { pass: !run.touched, picked: null, t: run.t };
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
