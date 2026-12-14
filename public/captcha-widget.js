/* Motion CAPTCHA widget (browser side).
   It never knows the answer: it sends the pointer to the server and draws what the server sends back.
   Usage:
     var w = new MotionCaptcha(element, { captcha: 'dot' | 'noise', options: {...}, palette: 'muted',
                                          onVerified: function (token) {}, onReset: function () {} });
     w.configure({ captcha, options, palette });   // switch game / test settings (resets the widget)
     w.getToken();                                  // token after a passed round (or null)
     w.reset();                                     // back to "Start" (e.g. after the token was used) */
(function (root) {
  "use strict";

  var PALETTES = {
    muted: [
      [70, 72, 80],
      [200, 200, 196],
      [176, 110, 104],
      [110, 160, 116],
      [110, 120, 170],
      [110, 164, 168],
      [164, 110, 160],
      [184, 172, 108],
    ],
    bright: [
      [0, 0, 0],
      [255, 255, 255],
      [230, 30, 30],
      [30, 200, 60],
      [40, 60, 230],
      [30, 210, 220],
      [220, 40, 210],
      [240, 220, 30],
    ],
    grey: [
      [20, 20, 20],
      [56, 56, 56],
      [92, 92, 92],
      [128, 128, 128],
      [164, 164, 164],
      [200, 200, 200],
      [228, 228, 228],
      [250, 250, 250],
    ],
  };
  var TXT = {
    start: "Start",
    retry: "Try again",
    again: "Solve again",
    idle: "Press “Start” when you are ready",
    idleSub: {
      dot: "One of the dots runs away from your cursor. Find it and click it before the time runs out.",
      noise:
        "Your cursor is a ring made of noise, and it is not exactly where your mouse is. Survive 8 seconds without touching a ball or the dashed fence.",
    },
    connecting: "Connecting…",
    ready: {
      dot: "Move your cursor over the field to begin",
      noise: "Move the mouse over the field or touch the touchpad",
    },
    readySub: {
      dot: "On a touch screen: touch the field, drag your finger, and lift it over the dot.",
      noise:
        "Your ring is where a patch of noise starts moving together with your hand.",
    },
    play: { dot: "Click the dot that runs away", noise: "Dodge!" },
    playSub: {
      dot: "The dashed circle shows where your click lands.",
      noise: "Don’t touch the balls or the fence.",
    },
    pass: "Verified",
    passSub: "You can submit the form now.",
    fail: "Not verified",
    failSub: "Please try again.",
    error: "Something went wrong",
    errorSub: "Please try again.",
    expired: "The check expired",
    expiredSub: "Please solve it again.",
    pad: "Touchpad for phones and touch screens. Touch it to start and slide your finger — the ring moves the same way. You can lift your finger and put it down again. With a mouse, just move it over the field.",
    sec: " s",
    fieldDot: "Field with dots. One of them runs away from your cursor.",
    fieldNoise: "Noise field with a hidden ring cursor, hunters and mines.",
    padAria: "Touchpad: touch to start and slide your finger",
  };
  var PAD = 12,
    TOKEN_LIFETIME_MS = 110000;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function css(node, name, fb) {
    var v = getComputedStyle(node).getPropertyValue(name).trim();
    return v || fb;
  }

  function MotionCaptcha(container, o) {
    o = o || {};
    this.container = container;
    this.server = o.server || "";
    this.onVerified = o.onVerified || function () {};
    this.onReset = o.onReset || function () {};
    this.captcha = o.captcha || "dot";
    this.options = o.options || {};
    this.palette = o.palette || "muted";
    this.state = "idle";
    this.token = null;
    this.ws = null;
    this.view = null;
    this.expiryTimer = 0;
    this._build();
    var self = this;
    this._loop = function (ts) {
      self._tick(ts);
      self._raf = requestAnimationFrame(self._loop);
    };
    this._raf = requestAnimationFrame(this._loop);
  }

  MotionCaptcha.prototype._build = function () {
    var self = this,
      c = this.container;
    c.textContent = "";
    var root = (this.root = el("div", "mc mc-" + this.captcha));
    var board = (this.board = el("div", "mc-board"));
    var cv = (this.cv = el("canvas", "mc-canvas"));
    cv.setAttribute("role", "img");
    cv.setAttribute(
      "aria-label",
      this.captcha === "dot" ? TXT.fieldDot : TXT.fieldNoise,
    );
    this.time = el("span", "mc-chip");
    this.time.hidden = true;
    board.appendChild(cv);
    board.appendChild(this.time);
    root.appendChild(board);
    var bar = el("div", "mc-bar"),
      txt = el("div", "mc-text"); // status + button right under the field (above the touchpad on phones)
    this.msg = el("div", "mc-msg");
    this.sub = el("div", "mc-sub");
    txt.setAttribute("role", "status");
    txt.setAttribute("aria-live", "polite");
    txt.appendChild(this.msg);
    txt.appendChild(this.sub);
    this.btn = el("button", "mc-btn", TXT.start);
    this.btn.type = "button";
    bar.appendChild(txt);
    bar.appendChild(this.btn);
    root.appendChild(bar);
    if (this.captcha === "noise") {
      var pad = (this.pad = el("div", "mc-pad", TXT.pad));
      pad.setAttribute("role", "application");
      pad.setAttribute("aria-label", TXT.padAria);
      root.appendChild(pad);
    } else this.pad = null;
    c.appendChild(root);

    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.captcha === "dot") {
      this.CW = 400 + 2 * PAD;
      this.CH = 300 + 2 * PAD;
      cv.width = this.CW * this.dpr;
      cv.height = this.CH * this.dpr;
    } else {
      cv.width = 800;
      cv.height = 600;
      this.off = document.createElement("canvas");
      this.off.width = 200;
      this.off.height = 150;
      this.octx = this.off.getContext("2d");
      this.img = this.octx.createImageData(200, 150);
      this.cells = new Uint8Array(200 * 150);
      for (var i = 0; i < this.cells.length; i++)
        this.cells[i] = (Math.random() * 8) | 0; // decorative preview before the first challenge
    }
    this.ctx = cv.getContext("2d");
    this.ptr = { x: 200, y: 150, inside: false, moved: false };
    this.acc = { x: 0, y: 0 };
    this.q = null;
    this.tl = null;
    this.ignoreUp = false;
    this.lx = null;
    this.ly = null;
    this.padLast = null;
    this.btn.addEventListener("click", function () {
      self.start();
    });
    this._bind();
    this._setState("idle");
  };

  MotionCaptcha.prototype._bind = function () {
    var self = this,
      cv = this.cv;
    if (this.captcha === "dot") {
      var toArena = function (e) {
        var r = cv.getBoundingClientRect();
        return {
          x: ((e.clientX - r.left) / r.width) * self.CW - PAD,
          y: ((e.clientY - r.top) / r.height) * self.CH - PAD,
        };
      };
      cv.addEventListener("pointermove", function (e) {
        var p = toArena(e);
        self.ptr.x = p.x;
        self.ptr.y = p.y;
        self.ptr.inside = true;
        self.ptr.moved = true;
        if (self.state === "ready" && e.pointerType === "mouse") self._begin();
      });
      cv.addEventListener("pointerleave", function () {
        self.ptr.inside = false;
      });
      cv.addEventListener("pointerdown", function (e) {
        var p = toArena(e);
        self.ptr.x = p.x;
        self.ptr.y = p.y;
        self.ptr.inside = true;
        if (self.state === "ready") {
          self._begin();
          if (e.pointerType !== "mouse") self.ignoreUp = true;
          return;
        }
        if (self.state === "play" && e.pointerType === "mouse")
          self._send({ t: "c", x: p.x, y: p.y });
      });
      cv.addEventListener("pointerup", function (e) {
        if (e.pointerType === "mouse" || self.state !== "play") return;
        var p = toArena(e);
        if (self.ignoreUp) {
          self.ignoreUp = false;
          return;
        }
        self._send({ t: "c", x: p.x, y: p.y }); // touch: the click happens when the finger is lifted
      });
    } else {
      this._winMove = function (e) {
        // only the MOVEMENT of the hand matters: mouse anywhere in the window
        if (e.pointerType !== "mouse") return;
        if (self.lx != null && self.state === "play") {
          var k = 400 / cv.getBoundingClientRect().width;
          self.acc.x += (e.clientX - self.lx) * k;
          self.acc.y += (e.clientY - self.ly) * k;
        }
        self.lx = e.clientX;
        self.ly = e.clientY;
      };
      window.addEventListener("pointermove", this._winMove);
      cv.addEventListener("pointermove", function (e) {
        if (e.pointerType === "mouse" && self.state === "ready") self._begin();
      });
      cv.addEventListener("pointerdown", function () {
        if (self.state === "ready") self._begin();
      });
      var pad = this.pad;
      pad.addEventListener("pointerdown", function (e) {
        if (self.state === "ready") self._begin();
        try {
          pad.setPointerCapture(e.pointerId);
        } catch (x) {
          /* ignore */
        }
        self.padLast = [e.clientX, e.clientY];
        pad.classList.add("on");
      });
      pad.addEventListener("pointermove", function (e) {
        if (!self.padLast) return;
        if (self.state === "play") {
          var k = 400 / pad.getBoundingClientRect().width;
          self.acc.x += (e.clientX - self.padLast[0]) * k;
          self.acc.y += (e.clientY - self.padLast[1]) * k;
        }
        self.padLast = [e.clientX, e.clientY];
      });
      var up = function () {
        self.padLast = null;
        pad.classList.remove("on");
      };
      pad.addEventListener("pointerup", up);
      pad.addEventListener("pointercancel", up);
    }
  };

  MotionCaptcha.prototype._setState = function (s, msg, sub) {
    this.state = s;
    var k = this.captcha,
      T = TXT;
    var m = {
      idle: [T.idle, T.idleSub[k]],
      connecting: [T.connecting, ""],
      ready: [T.ready[k], T.readySub[k]],
      play: [T.play[k], T.playSub[k]],
      pass: [T.pass, T.passSub],
      fail: [T.fail, T.failSub],
      error: [T.error, T.errorSub],
      expired: [T.expired, T.expiredSub],
    }[s];
    this.msg.textContent = msg || m[0];
    this.sub.textContent = sub != null ? sub : m[1];
    this.root.setAttribute("data-state", s);
    this.btn.hidden = s === "connecting" || s === "ready" || s === "play";
    this.btn.textContent =
      s === "idle" ? T.start : s === "pass" ? T.again : T.retry;
    this.board.classList.toggle("playing", s === "play" || s === "ready");
    this.time.hidden = s !== "play";
    this.dirty = true;
  };

  MotionCaptcha.prototype._send = function (m) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
  };

  MotionCaptcha.prototype._begin = function () {
    if (this.state !== "ready") return;
    if (this.captcha === "dot")
      this._send({ t: "start", x: this.ptr.x, y: this.ptr.y });
    else {
      this.acc.x = 0;
      this.acc.y = 0;
      this._send({ t: "go" });
    }
    this._setState("play");
  };

  MotionCaptcha.prototype._close = function () {
    if (this.ws) {
      var w = this.ws;
      this.ws = null;
      w.onclose = w.onmessage = w.onerror = null;
      try {
        w.close();
      } catch (e) {
        /* ignore */
      }
    }
    clearTimeout(this.expiryTimer);
  };

  MotionCaptcha.prototype.start = function () {
    var self = this;
    if (
      this.state === "connecting" ||
      this.state === "ready" ||
      this.state === "play"
    )
      return;
    this._close();
    this.token = null;
    this.onReset();
    this.q = null;
    this.tl = null;
    this._setState("connecting");
    fetch(this.server + "/api/challenge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ captcha: this.captcha, options: this.options }),
    })
      .then(function (r) {
        return r.json().then(function (b) {
          if (!r.ok) throw new Error(b.error || "HTTP " + r.status);
          return b;
        });
      })
      .then(function (b) {
        self.view = b.view;
        var base = self.server
          ? self.server.replace(/^http/, "ws")
          : (location.protocol === "https:" ? "wss://" : "ws://") +
            location.host;
        var ws = (self.ws = new WebSocket(base + b.socket));
        ws.binaryType = "arraybuffer";
        ws.onmessage = function (ev) {
          self._onMessage(ev.data);
        };
        ws.onclose = function () {
          if (
            self.ws === ws &&
            (self.state === "connecting" ||
              self.state === "ready" ||
              self.state === "play")
          ) {
            self.ws = null;
            self._setState("error");
          }
        };
        ws.onerror = function () {
          /* onclose follows */
        };
      })
      .catch(function (e) {
        self._setState("error", TXT.error, e.message);
      });
  };

  MotionCaptcha.prototype._onMessage = function (data) {
    if (typeof data !== "string") {
      this._noiseFrame(data);
      return;
    }
    var m;
    try {
      m = JSON.parse(data);
    } catch (e) {
      return;
    }
    if (m.t === "hello") {
      this._setState("ready");
      return;
    }
    if (m.t === "f") {
      this.q = m.q;
      this.tl = m.tl;
      this.dirty = true;
      return;
    }
    if (m.t === "end") {
      this._close();
      if (m.pass && m.token) {
        var self = this;
        this.token = m.token;
        this._setState("pass");
        this.onVerified(m.token);
        this.expiryTimer = setTimeout(function () {
          if (self.state === "pass") {
            self.token = null;
            self._setState("expired");
            self.onReset();
          }
        }, TOKEN_LIFETIME_MS);
      } else if (m.error) this._setState("error", TXT.error, m.error);
      else this._setState("fail");
    }
  };

  /* binary frame: [kind 1 full | 2 delta][phase][time left cs u16] + payload (see server: src/games/dodge-noise.js) */
  MotionCaptcha.prototype._noiseFrame = function (buf) {
    var u8 = new Uint8Array(buf),
      dv = new DataView(buf),
      c = this.cells,
      i;
    this.tl = dv.getUint16(2, true) / 100;
    if (u8[0] === 1) {
      for (i = 0; i < 15000; i++) {
        var b = u8[4 + i];
        c[2 * i] = b & 15;
        c[2 * i + 1] = b >> 4;
      }
    } else if (u8[0] === 2) {
      var n = dv.getUint16(4, true);
      for (i = 0; i < n; i++) {
        var o = 6 + 3 * i;
        c[dv.getUint16(o, true)] = u8[o + 2];
      }
    }
    this.dirty = true;
  };

  MotionCaptcha.prototype._tick = function () {
    // send input once per animation frame
    if (this.state === "play") {
      if (this.captcha === "dot" && this.ptr.moved) {
        this.ptr.moved = false;
        this._send({
          t: "p",
          x: Math.round(this.ptr.x * 10) / 10,
          y: Math.round(this.ptr.y * 10) / 10,
        });
      }
      if (this.captcha === "noise" && (this.acc.x || this.acc.y)) {
        this._send({
          t: "m",
          dx: Math.round(this.acc.x * 100) / 100,
          dy: Math.round(this.acc.y * 100) / 100,
        });
        this.acc.x = 0;
        this.acc.y = 0;
      }
    }
    if (this.state === "play" && this.tl != null)
      this.time.textContent = this.tl.toFixed(1) + TXT.sec;
    if (this.captcha === "dot") this._drawDot();
    else if (this.dirty) this._drawNoise();
    this.dirty = false;
  };

  MotionCaptcha.prototype._colors = function () {
    var now = Date.now();
    if (!this._col || now - this._colT > 1000) {
      var r = this.root;
      this._colT = now;
      this._col = {
        floor: css(r, "--mc-floor", "#ece7da"),
        dot: css(r, "--mc-dot", "#3a4258"),
        line: css(r, "--mc-line", "#d8d2c3"),
        cur: css(r, "--mc-cursor", "#c2561c"),
        ink: css(r, "--mc-ink", "#1c2230"),
        ok: css(r, "--mc-ok", "#1b7f55"),
        bad: css(r, "--mc-bad", "#b3321c"),
      };
    }
    return this._col;
  };

  MotionCaptcha.prototype._result = function (ctx, w, h, scale) {
    var s = this.state,
      col = this._colors(),
      sym =
        s === "pass"
          ? "✓"
          : s === "fail" || s === "error" || s === "expired"
            ? "✕"
            : "";
    if (!sym) return;
    ctx.fillStyle = s === "pass" ? col.ok : col.bad;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "600 " + Math.round(64 * scale) + "px system-ui, sans-serif";
    ctx.fillText(sym, w / 2, h / 2);
  };

  MotionCaptcha.prototype._drawDot = function () {
    var ctx = this.ctx,
      c = this._colors(),
      CW = this.CW,
      CH = this.CH,
      s = this.state,
      i;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = c.floor;
    ctx.fillRect(0, 0, CW, CH);
    ctx.strokeStyle = c.line;
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD + 0.5, PAD + 0.5, 399, 299);
    if (s === "pass" || s === "fail" || s === "error" || s === "expired") {
      this._result(ctx, CW, CH, 1);
      return;
    } // nothing is revealed after the round
    if (s === "idle" || s === "connecting") {
      ctx.fillStyle = c.line;
      [
        [-60, 20],
        [-10, -40],
        [70, 30],
        [30, 70],
        [-90, -50],
      ].forEach(function (p) {
        ctx.beginPath();
        ctx.arc(CW / 2 + p[0] * 1.6, CH / 2 + p[1] * 1.3, 9, 0, 6.2832);
        ctx.fill();
      }); // faint placeholder dots
      return;
    }
    if (this.q && (s === "ready" || s === "play")) {
      var R = (this.view && this.view.dotR) || 9;
      for (i = 0; i < this.q.length; i += 2) {
        ctx.beginPath();
        ctx.arc(PAD + this.q[i], PAD + this.q[i + 1], R, 0, 6.2832);
        ctx.fillStyle = c.dot;
        ctx.fill();
      }
    }
    if ((s === "ready" || s === "play") && this.ptr.inside) {
      var cx = PAD + this.ptr.x,
        cy = PAD + this.ptr.y,
        SR = (this.view && this.view.clickR) || 30;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, SR, 0, 6.2832);
      ctx.strokeStyle = c.cur;
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = 0.8;
      ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(cx, cy, 3, 0, 6.2832);
      ctx.fillStyle = c.cur;
      ctx.fill();
    }
  };

  MotionCaptcha.prototype._drawNoise = function () {
    var ctx = this.ctx,
      s = this.state,
      W = this.cv.width,
      H = this.cv.height,
      col = this._colors();
    if (s === "pass" || s === "fail" || s === "error" || s === "expired") {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = col.floor;
      ctx.fillRect(0, 0, W, H);
      this._result(ctx, W, H, 2);
      return;
    }
    var P = PALETTES[this.palette] || PALETTES.muted,
      d = this.img.data,
      f = this.cells,
      n = f.length;
    for (var i = 0; i < n; i++) {
      var p = P[f[i]];
      d[i * 4] = p[0];
      d[i * 4 + 1] = p[1];
      d[i * 4 + 2] = p[2];
      d[i * 4 + 3] = 255;
    }
    this.octx.putImageData(this.img, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.off, 0, 0, W, H);
    if (s === "idle" || s === "connecting") {
      ctx.fillStyle = col.floor;
      ctx.globalAlpha = 0.55;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
      return;
    }
    var sc = W / 400,
      w = ((this.view && this.view.wall) || 28) * sc;
    ctx.save();
    ctx.setLineDash([10, 8]);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(0,0,0,.65)";
    ctx.strokeRect(w, w, W - 2 * w, H - 2 * w);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#fff";
    ctx.strokeRect(w, w, W - 2 * w, H - 2 * w);
    ctx.restore();
  };

  MotionCaptcha.prototype.configure = function (o) {
    var rebuild = o.captcha && o.captcha !== this.captcha;
    if (o.options) this.options = o.options;
    if (o.palette) {
      this.palette = o.palette;
      this.dirty = true;
    }
    if (rebuild || o.options) {
      this._close();
      this.token = null;
      if (rebuild) {
        if (this._winMove)
          window.removeEventListener("pointermove", this._winMove);
        this._winMove = null;
        this.captcha = o.captcha;
        this._build();
      } else this._setState("idle");
      this.onReset();
    }
  };
  MotionCaptcha.prototype.getToken = function () {
    return this.token;
  };
  MotionCaptcha.prototype.reset = function () {
    this._close();
    this.token = null;
    this._setState("idle");
    this.onReset();
  };

  root.MotionCaptcha = MotionCaptcha;
})(window);
