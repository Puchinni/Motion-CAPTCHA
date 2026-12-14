"use strict";
/* Pass tokens. After a successful round the browser gets a short-lived token; the website's backend sends it to
   /api/siteverify (with its secret) to check it. Tokens are signed with HMAC-SHA256 and can be used only once. */
const crypto = require("crypto");
const { config } = require("./config");

const used = new Map(); // challenge id -> expiry (ms); a token whose challenge id is here has already been redeemed

function b64(s) {
  return Buffer.from(s).toString("base64url");
}
function sign(data) {
  return crypto
    .createHmac("sha256", config.tokenKey)
    .update(data)
    .digest("base64url");
}

function issue(challengeId, captcha, settings) {
  const now = Date.now();
  const payload = b64(
    JSON.stringify({
      cid: challengeId,
      cap: captcha,
      set: settings,
      iat: now,
      exp: now + config.tokenTtlSec * 1000,
    }),
  );
  return "v1." + payload + "." + sign("v1." + payload);
}

/* returns { success, captcha, settings, challenge_ts, 'error-codes' } */
function redeem(token) {
  const fail = (code) => ({ success: false, "error-codes": [code] });
  if (typeof token !== "string" || token.length > 2048)
    return fail("invalid-input-response");
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1")
    return fail("invalid-input-response");
  const expect = sign(parts[0] + "." + parts[1]);
  const a = Buffer.from(parts[2]),
    b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b))
    return fail("invalid-input-response");
  let p;
  try {
    p = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch (e) {
    return fail("invalid-input-response");
  }
  if (Date.now() > p.exp) return fail("timeout-or-duplicate");
  if (used.has(p.cid)) return fail("timeout-or-duplicate");
  used.set(p.cid, p.exp);
  return {
    success: true,
    captcha: p.cap,
    settings: p.set,
    challenge_ts: new Date(p.iat).toISOString(),
  };
}

function sweep() {
  const now = Date.now();
  for (const [k, exp] of used) if (exp < now) used.delete(k);
}
setInterval(sweep, 30000).unref();

module.exports = { issue, redeem };
