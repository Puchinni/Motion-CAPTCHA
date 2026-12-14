"use strict";
/* All tunable settings in one place. Values that affect security are decided by the SERVER:
   the browser may only pick from the whitelists below (used by the demo's "Test settings" panel). */
const crypto = require("crypto");

function envInt(name, def) {
  const v = parseInt(process.env[name], 10);
  return Number.isFinite(v) ? v : def;
}

const config = {
  port: envInt("PORT", 3000),
  host: process.env.HOST || "0.0.0.0",

  // Secret the website backend sends to /api/siteverify (like reCAPTCHA's secret key).
  // If not set, a random one is generated at start-up and printed to the console.
  siteSecret:
    process.env.SITE_SECRET || crypto.randomBytes(18).toString("base64url"),
  siteSecretGenerated: !process.env.SITE_SECRET,
  // Key that signs pass tokens. Random by default (tokens then stop being valid after a restart).
  tokenKey:
    process.env.TOKEN_KEY || crypto.randomBytes(32).toString("base64url"),
  tokenTtlSec: envInt("TOKEN_TTL_SEC", 120),

  // Abuse limits
  challengesPerMinutePerIp: envInt("CHALLENGES_PER_MIN", 30),
  activeSessionsPerIp: envInt("ACTIVE_SESSIONS_PER_IP", 4),
  connectTimeoutSec: 30, // a created challenge must open its WebSocket within this time
  readyTimeoutSec: 120, // ...and start the round within this time
  maxMessagesPerSec: 240, // client -> server messages per session
  maxBodyBytes: 4096,

  statsFile:
    process.env.STATS_FILE ||
    require("path").join(__dirname, "..", "data", "stats.json"),
  trustProxy: process.env.TRUST_PROXY === "1", // use X-Forwarded-For for the client IP (only behind your own proxy)
};

/* ---------- CAPTCHA 1: Fleeing dot (game version of 2026-11-05) ---------- */
const DOT = {
  defaults: { profile: "flee", dots: 5, tremor: "o8", time: 8 },
  allowed: {
    profile: ["flee", "shy", "fast"],
    dots: [5, 7, 9],
    tremor: ["none", "o8", "o14"],
    time: [4, 6, 8, 12],
  },
  // tremor = noise added to the DRAWN position of every dot (Ornstein-Uhlenbeck, tau 0.2 s); clicks are checked against the true positions
  tremor: {
    none: null,
    o8: { kind: "ou", sigma: 8, tau: 0.2 },
    o14: { kind: "ou", sigma: 14, tau: 0.2 },
  },
  weave: 25, // "light" weaving while running away, degrees
};

/* ---------- CAPTCHA 2: Dodge in the noise (final version: normal level, flicker off) ---------- */
const NOISE = {
  defaults: { level: "normal", flicker: 0 },
  allowed: {
    level: ["normal", "hard"],
    flicker: [0, 0.05, 0.1],
  },
  levels: {
    normal: { n: 4, hunters: 2, huntV: 45 }, // 2 "pincer" hunters + 2 drifting mines
    hard: { n: 7, hunters: 3, huntV: 50 }, // 3 hunters + 4 mines
  },
  limit: 8,
  wall: 28,
  ringV: 400,
  sprint: 1.3,
};

/* Validate options coming from the browser against a whitelist; unknown keys or values -> error */
function pickOptions(spec, raw) {
  const out = Object.assign({}, spec.defaults);
  if (raw == null) return out;
  if (typeof raw !== "object" || Array.isArray(raw))
    throw new Error("options must be an object");
  for (const k of Object.keys(raw)) {
    if (!(k in spec.allowed)) throw new Error("unknown option: " + k);
    const v = raw[k],
      ok = spec.allowed[k].find((a) => a === v || String(a) === String(v));
    if (ok === undefined) throw new Error("value not allowed for " + k);
    out[k] = ok;
  }
  return out;
}

module.exports = { config, DOT, NOISE, pickOptions };
