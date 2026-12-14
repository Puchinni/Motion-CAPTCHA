"use strict";
/* End-to-end tests: starts the server on a random port and checks the API, both games over WebSocket,
   tokens (single use, forged, wrong secret), the demo form, limits and statistics.  Run: npm test */
const os = require("os");
const path = require("path");
process.env.STATS_FILE = path.join(
  os.tmpdir(),
  "motion-captcha-test-stats-" + process.pid + ".json",
);
process.env.SITE_SECRET = "test-secret";
const WebSocket = require("ws");
const { start, siteverify } = require("../server");
const sessions = require("../src/sessions");

let base,
  passed = 0,
  failed = 0;
function ok(cond, name, extra) {
  if (cond) {
    passed++;
    console.log("  ✓ " + name);
  } else {
    failed++;
    console.log("  ✗ " + name + (extra ? "  -> " + extra : ""));
  }
}
async function post(p, body) {
  const r = await fetch(base + p, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
function wsFor(socket) {
  return new WebSocket(base.replace("http", "ws") + socket);
}

/* plays one round; onHello(ws, challenge) starts it; resolves with what the client saw */
function play(ch, onHello, onFrame) {
  return new Promise((resolve) => {
    const ws = wsFor(ch.socket),
      seen = { frames: 0, bin: 0, firstBin: null, keys: new Set(), end: null };
    const timer = setTimeout(() => {
      ws.terminate();
      resolve(seen);
    }, 20000);
    ws.on("message", (d, isBin) => {
      if (isBin) {
        seen.bin++;
        if (!seen.firstBin) seen.firstBin = Buffer.from(d);
        return;
      }
      const m = JSON.parse(d.toString());
      if (m.t === "hello") onHello(ws, m);
      else if (m.t === "f") {
        seen.frames++;
        Object.keys(m).forEach((k) => seen.keys.add(k));
        if (onFrame) onFrame(ws, m);
      } else if (m.t === "end") seen.end = m;
    });
    ws.on("close", (code) => {
      clearTimeout(timer);
      seen.code = code;
      resolve(seen);
    });
  });
}

/* TEST-ONLY helper: passes a "Fleeing dot" round by reading the answer from the server's memory (in the same process).
   A real client cannot do this - it is how we test the success path and the token flow. */
async function passDotRound() {
  const ch = (await post("/api/challenge", { captcha: "dot" })).body;
  const s = sessions._sessions.get(ch.id);
  const seen = await play(ch, (ws) => {
    ws.send(JSON.stringify({ t: "start", x: 200, y: 150 }));
    setTimeout(() => {
      const r = s.game.run,
        F = s.game.sc.F;
      ws.send(JSON.stringify({ t: "c", x: r.x[F], y: r.y[F] }));
    }, 300);
  });
  return seen.end;
}

(async () => {
  const server = await start(0, "127.0.0.1");
  base = "http://127.0.0.1:" + server.address().port;
  console.log("Server on " + base);

  console.log("\nHTTP API");
  let r = await fetch(base + "/api/health");
  ok(r.status === 200, "health check");
  r = await fetch(base + "/");
  ok(
    r.status === 200 &&
      /default-src 'self'/.test(r.headers.get("content-security-policy") || ""),
    "demo page served with a Content-Security-Policy",
  );
  let c = await post("/api/challenge", { captcha: "nope" });
  ok(c.status === 400, "unknown CAPTCHA type rejected");
  c = await post("/api/challenge", {
    captcha: "noise",
    options: { flicker: 0.5 },
  });
  ok(c.status === 400, "value outside the whitelist rejected");
  c = await post("/api/challenge", { captcha: "dot", options: { speed: 1 } });
  ok(c.status === 400, "unknown option rejected");
  c = await post("/api/challenge", { captcha: "dot" });
  ok(
    c.status === 201 && c.body.view && c.body.settings.tremor === "o8",
    "dot challenge created with default tremor 8 px",
  );
  ok(
    !/seed|role|"F"/.test(JSON.stringify(c.body)),
    "challenge response contains no seed or roles",
  );

  console.log("\nCAPTCHA 1 - Fleeing dot (stand still, never click)");
  let ch = (
    await post("/api/challenge", { captcha: "dot", options: { time: 4 } })
  ).body;
  let seen = await play(ch, (ws) =>
    ws.send(JSON.stringify({ t: "start", x: 200, y: 150 })),
  );
  ok(
    seen.frames > 200,
    "about 60 frames per second (" + seen.frames + " frames in 4 s)",
  );
  ok(
    [...seen.keys].sort().join(",") === "ph,q,t,tl",
    "frames carry only drawn positions and time",
    [...seen.keys].join(","),
  );
  ok(
    seen.end && seen.end.pass === false && !seen.end.token,
    "round fails without a click, no token",
  );
  const again = await new Promise((res) => {
    const w = wsFor(ch.socket);
    w.on("close", (code) => res(code));
    w.on("error", () => {});
  });
  ok(again === 4004, "a used challenge cannot be opened again");

  console.log("\nCAPTCHA 2 - Dodge in the noise (stand still)");
  ch = (await post("/api/challenge", { captcha: "noise" })).body;
  seen = await play(ch, (ws) => ws.send(JSON.stringify({ t: "go" })));
  ok(
    seen.firstBin && seen.firstBin[0] === 1 && seen.firstBin.length === 15004,
    "first message is a full frame (15 004 bytes)",
  );
  ok(seen.bin > 30, "frames streamed (" + seen.bin + ")");
  ok(seen.end && seen.end.pass === false, "a still ring gets caught");

  console.log("\nTokens and the demo form");
  let v = siteverify("wrong", "x");
  ok(
    !v.success && v["error-codes"][0] === "invalid-input-secret",
    "wrong site secret rejected",
  );
  r = await post("/api/siteverify", {
    secret: "test-secret",
    response: "v1.e30.AAAA",
  });
  ok(r.body.success === false, "forged token rejected");
  const end1 = await passDotRound();
  ok(
    end1 && end1.pass === true && typeof end1.token === "string",
    "passed round returns a token",
  );
  const tampered =
    end1.token.slice(0, -2) + (end1.token.slice(-2) === "AA" ? "BB" : "AA");
  r = await post("/api/siteverify", {
    secret: "test-secret",
    response: tampered,
  });
  ok(r.body.success === false, "tampered token rejected");
  r = await post("/api/siteverify", {
    secret: "test-secret",
    response: end1.token,
  });
  ok(
    r.body.success === true && r.body.captcha === "dot",
    "valid token accepted once",
  );
  r = await post("/api/siteverify", {
    secret: "test-secret",
    response: end1.token,
  });
  ok(
    r.body.success === false &&
      r.body["error-codes"][0] === "timeout-or-duplicate",
    "the same token is rejected the second time",
  );
  r = await post("/demo/signup", { name: "Ann", email: "ann@example.com" });
  ok(
    r.status === 400 && !r.body.ok,
    "demo form refuses a submission without a token",
  );
  const end2 = await passDotRound();
  r = await post("/demo/signup", {
    name: "Ann",
    email: "ann@example.com",
    captchaToken: end2 && end2.token,
  });
  ok(
    r.status === 200 && r.body.ok,
    "demo form accepts a submission with a valid token",
  );

  console.log("\nLimits and statistics");
  const ips = "10.9.9.9";
  let codes = [];
  for (let i = 0; i < 6; i++)
    codes.push(sessions.create(ips, "dot", {}).status);
  ok(
    codes.slice(0, 4).every((x) => x === 201) && codes[4] === 429,
    "max 4 open challenges per client",
    codes.join(","),
  );
  r = await (await fetch(base + "/api/stats")).json();
  const dot = r.entries.find(
      (e) => e.captcha === "dot" && e.settings.time === 8,
    ),
    noise = r.entries.find((e) => e.captcha === "noise");
  ok(
    dot && dot.passed >= 2 && noise && noise.failed >= 1,
    "server statistics count the rounds",
  );

  console.log("\n" + passed + " passed, " + failed + " failed");
  sessions.stop();
  server.close();
  try {
    require("fs").unlinkSync(process.env.STATS_FILE);
  } catch (e) {
    /* not written yet */
  }
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
