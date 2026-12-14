'use strict';
/* Motion CAPTCHA server.
   - CAPTCHA service:  POST /api/challenge, WebSocket /api/play, POST /api/siteverify
   - Demo website:     GET / (sign-up form protected by the CAPTCHA), POST /demo/signup
   - Testing:          GET /api/stats, POST /api/stats/reset (only from this machine) */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { config } = require('./src/config');
const sessions = require('./src/sessions');
const tokens = require('./src/tokens');
const stats = require('./src/stats');

const PUBLIC = path.join(__dirname, 'public');
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/captcha-widget.js': ['captcha-widget.js', 'text/javascript; charset=utf-8'],
  '/demo.js': ['demo.js', 'text/javascript; charset=utf-8'],
};
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);

function clientIp(req) {
  if (config.trustProxy && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}
function isLoopback(ip) { return ip === '127.0.0.1' || ip === '::1'; }

function json(res, status, body, extra) {
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, extra || {}));
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > config.maxBodyBytes) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8'), type = String(req.headers['content-type'] || '');
      try {
        if (type.includes('application/x-www-form-urlencoded')) resolve(Object.fromEntries(new URLSearchParams(raw)));
        else resolve(raw ? JSON.parse(raw) : {});
      } catch (e) { reject(new Error('invalid body')); }
    });
    req.on('error', reject);
  });
}

/* the check a website backend performs (same contract as reCAPTCHA siteverify) */
function siteverify(secret, response) {
  if (typeof secret !== 'string' || secret !== config.siteSecret) return { success: false, 'error-codes': ['invalid-input-secret'] };
  return tokens.redeem(response);
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://x'), p = url.pathname, ip = clientIp(req);
  try {
    if (req.method === 'GET' && STATIC[p]) {
      const [file, type] = STATIC[p];
      const headers = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache' };
      if (type.startsWith('text/html')) { headers['Content-Security-Policy'] = CSP; headers['X-Frame-Options'] = 'DENY'; }
      res.writeHead(200, headers); fs.createReadStream(path.join(PUBLIC, file)).pipe(res); return;
    }
    if (p === '/api/health' && req.method === 'GET') return json(res, 200, { ok: true });

    if (p === '/api/challenge') {
      const origin = req.headers.origin, cors = origin && ALLOWED_ORIGINS.includes(origin) ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'Content-Type' } : {};
      if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
      if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
      const b = await readBody(req), r = sessions.create(ip, b.captcha, b.options);
      return json(res, r.status, r.body, cors);
    }
    if (p === '/api/siteverify' && req.method === 'POST') {
      const b = await readBody(req);
      return json(res, 200, siteverify(b.secret, b.response));
    }
    if (p === '/demo/signup' && req.method === 'POST') {                // the "website" part: a form that needs a solved CAPTCHA
      const b = await readBody(req), name = String(b.name || '').trim(), email = String(b.email || '').trim();
      if (!name || name.length > 80 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return json(res, 400, { ok: false, error: 'Please enter a name and a valid e-mail address.' });
      const v = siteverify(config.siteSecret, b.captchaToken);         // in a real site this is an HTTPS call to the CAPTCHA service
      if (!v.success) return json(res, 400, { ok: false, error: 'CAPTCHA check failed (' + (v['error-codes'] || []).join(', ') + '). Please solve it again.' });
      return json(res, 200, { ok: true, message: 'Welcome, ' + name + '! The server accepted the CAPTCHA (' + v.captcha + '). This is a demo, so nothing was saved.' });
    }
    if (p === '/api/stats' && req.method === 'GET') return json(res, 200, { entries: stats.list(), canReset: isLoopback(ip) });
    if (p === '/api/stats/reset' && req.method === 'POST') {
      if (!isLoopback(ip)) return json(res, 403, { error: 'reset is allowed only from the server machine' });
      stats.reset(); return json(res, 200, { ok: true });
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    json(res, 400, { error: e.message || 'bad request' });
  }
}

function start(port, host) {
  const server = http.createServer(handle);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/api/play') { socket.destroy(); return; }
    const id = url.searchParams.get('id') || '', ip = clientIp(req);
    wss.handleUpgrade(req, socket, head, (ws) => sessions.attach(id, ip, ws));
  });
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}

if (require.main === module) {
  start(config.port, config.host).then((server) => {
    const a = server.address();
    console.log('Motion CAPTCHA server running:  http://localhost:' + a.port + '/');
    if (config.siteSecretGenerated) console.log('Site secret for /api/siteverify (random, set SITE_SECRET to fix it): ' + config.siteSecret);
    const shutdown = () => { sessions.stop(); stats.save(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); };
    process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
  });
}

module.exports = { start, siteverify };
