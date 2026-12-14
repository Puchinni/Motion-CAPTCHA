"use strict";
/* Challenge sessions. Each challenge is one round of one game, simulated on the server in real time (60 Hz).
   Life cycle: created (HTTP) -> connected (WebSocket) -> ready -> play -> done (result + token) -> removed. */
const crypto = require("crypto");
const { config, DOT, NOISE, pickOptions } = require("./config");
const { FleeingDotGame } = require("./games/fleeing-dot");
const { DodgeNoiseGame } = require("./games/dodge-noise");
const tokens = require("./tokens");
const stats = require("./stats");

const DT = 1 / 60,
  MAX_STEPS_PER_LOOP = 6,
  MAX_PLAY_SEC = 20;
const sessions = new Map(); // id -> session
const perIp = new Map(); // ip -> { stamps: [ms...], active: n }

const GAMES = {
  dot: { spec: DOT, make: (o, seed) => new FleeingDotGame(o, seed) },
  noise: { spec: NOISE, make: (o, seed) => new DodgeNoiseGame(o, seed) },
};

function ipRec(ip) {
  let r = perIp.get(ip);
  if (!r) {
    r = { stamps: [], active: 0 };
    perIp.set(ip, r);
  }
  return r;
}

/* returns { status, body } */
function create(ip, captcha, rawOptions) {
  const G = GAMES[captcha];
  if (!G)
    return {
      status: 400,
      body: { error: 'unknown captcha type (use "dot" or "noise")' },
    };
  let opts;
  try {
    opts = pickOptions(G.spec, rawOptions);
  } catch (e) {
    return { status: 400, body: { error: e.message } };
  }
  const rec = ipRec(ip),
    now = Date.now();
  rec.stamps = rec.stamps.filter((t) => now - t < 60000);
  if (rec.stamps.length >= config.challengesPerMinutePerIp)
    return {
      status: 429,
      body: { error: "too many challenges, try again in a minute" },
    };
  if (rec.active >= config.activeSessionsPerIp)
    return { status: 429, body: { error: "too many open challenges" } };
  rec.stamps.push(now);
  rec.active++;
  const id = crypto.randomBytes(16).toString("base64url");
  const game = G.make(opts, crypto.randomInt(1, 1e9));
  const s = {
    id,
    ip,
    captcha,
    opts,
    game,
    ws: null,
    state: "created",
    created: now,
    readyAt: 0,
    startedAt: 0,
    last: 0,
    acc: 0,
    msgCount: 0,
    msgWindow: now,
    ended: false,
  };
  sessions.set(id, s);
  return {
    status: 201,
    body: {
      id,
      captcha,
      settings: opts,
      socket: "/api/play?id=" + encodeURIComponent(id),
      view: game.view(),
    },
  };
}

function release(s) {
  if (!sessions.has(s.id)) return;
  sessions.delete(s.id);
  const r = perIp.get(s.ip);
  if (r) {
    r.active = Math.max(0, r.active - 1);
    if (!r.active && !r.stamps.length) perIp.delete(s.ip);
  }
}

function send(s, data) {
  if (s.ws && s.ws.readyState === 1) s.ws.send(data);
}

function end(s, reason) {
  if (s.ended) return;
  s.ended = true;
  if (s.state === "play" || s.state === "done") {
    if (reason === "finished") {
      const pass = s.game.passed();
      stats.record(
        s.captcha,
        s.opts,
        pass ? "pass" : "fail",
        s.game.playTime(),
      );
      const msg = { t: "end", pass };
      if (pass) msg.token = tokens.issue(s.id, s.captcha, s.opts);
      send(s, JSON.stringify(msg));
    } else stats.record(s.captcha, s.opts, "abandoned", 0);
  } else if (reason !== "closed")
    send(s, JSON.stringify({ t: "end", pass: false, error: reason }));
  s.state = "done";
  release(s);
  if (s.ws)
    setTimeout(() => {
      try {
        s.ws.close(1000, "done");
      } catch (e) {
        /* already closed */
      }
    }, 300);
}

/* WebSocket attached to a challenge */
function attach(id, ip, ws) {
  const s = sessions.get(id);
  if (!s || s.state !== "created" || s.ws) {
    ws.close(4004, "unknown or used challenge");
    return;
  }
  if (s.ip !== ip) {
    ws.close(4003, "challenge belongs to another client");
    return;
  }
  s.ws = ws;
  s.state = "ready";
  s.readyAt = Date.now();
  send(
    s,
    JSON.stringify({ t: "hello", captcha: s.captcha, view: s.game.view() }),
  );
  send(s, s.game.frame()); // the first picture
  ws.on("message", (data, isBinary) => {
    if (isBinary || data.length > 256) return end(s, "bad message");
    const now = Date.now();
    if (now - s.msgWindow >= 1000) {
      s.msgWindow = now;
      s.msgCount = 0;
    }
    if (++s.msgCount > config.maxMessagesPerSec)
      return end(s, "too many messages");
    let m;
    try {
      m = JSON.parse(data.toString("utf8"));
    } catch (e) {
      return;
    }
    if (!m || typeof m.t !== "string") return;
    if (s.state !== "ready" && s.state !== "play") return;
    const r = s.game.onMessage(m);
    if (r === "started" && s.state === "ready") {
      s.state = "play";
      s.startedAt = now;
      s.last = process.hrtime.bigint();
      s.acc = 0;
    }
  });
  ws.on("close", () => {
    if (!s.ended) end(s, "closed");
  });
  ws.on("error", () => {
    if (!s.ended) end(s, "closed");
  });
}

/* one loop for all sessions: advance every running game in fixed 1/60 s steps of real time, then send one frame */
function loop() {
  const now = Date.now(),
    hr = process.hrtime.bigint();
  for (const s of sessions.values()) {
    if (
      s.state === "created" &&
      now - s.created > config.connectTimeoutSec * 1000
    ) {
      end(s, "expired");
      continue;
    }
    if (
      s.state === "ready" &&
      now - s.readyAt > config.readyTimeoutSec * 1000
    ) {
      end(s, "expired");
      continue;
    }
    if (s.state !== "play") continue;
    s.acc += Math.min(0.1, Number(hr - s.last) / 1e9);
    s.last = hr;
    let n = 0;
    while (s.acc >= DT && s.game.phase !== "done" && n < MAX_STEPS_PER_LOOP) {
      s.game.tick();
      s.acc -= DT;
      n++;
    }
    if (s.acc > DT) s.acc = DT;
    if (n && s.ws && s.ws.readyState === 1 && s.ws.bufferedAmount < 512 * 1024)
      s.ws.send(s.game.frame()); // a slow client skips frames (deltas stay correct)
    if (s.game.phase === "done") end(s, "finished");
    else if (now - s.startedAt > MAX_PLAY_SEC * 1000) end(s, "expired");
  }
}
const timer = setInterval(loop, 1000 / 60);

function stop() {
  clearInterval(timer);
  for (const s of [...sessions.values()]) end(s, "server stopping");
}

module.exports = { create, attach, stop, _sessions: sessions };
