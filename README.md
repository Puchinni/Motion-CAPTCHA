# Motion CAPTCHA — client–server implementation

One Node.js server with two CAPTCHAs:

| # | Name | What the person does | Version |
|---|------|----------------------|---------|
| 1 | **Fleeing dot** | Five plain dots on a flat background, drawn with a slight tremor. One dot runs away from the cursor; click it within 8 s. | Game of 5 Nov 2026, default tremor 8 px |
| 2 | **Dodge in the noise** | The whole field is colour noise. The cursor is a ring made of noise, offset from the pointer. Two "pincer" hunters and two drifting mines are made of the same noise, so a still object is invisible. Survive 8 s without touching a ball or the dashed fence. | Final version: normal level, flicker off |

The **server runs the game** (60 steps per second). The browser sends only the pointer and draws what the server sends back, so the page never knows the answer. After a passed round the server gives a one-time **token**, and the website's backend checks it — the same pattern as reCAPTCHA.

The interface is in English.

---

## Quick start

Requirements: **Node.js 18 or newer**.

```bash
npm install        # installs the only dependency: ws (WebSocket)
npm start          # starts the server on http://localhost:3000
```

Open **http://localhost:3000** in a browser. The demo page has a small sign-up form protected by the CAPTCHA, tabs for the two challenges, a *Test settings* panel and the *Server statistics* table.

To open it from a phone on the same Wi-Fi, use the computer's local address, e.g. `http://192.168.1.20:3000`.

Run the automatic tests (about 30 s):

```bash
npm test
```

---

## Project structure

```
server.js                    HTTP + WebSocket server, routes, /api/siteverify, demo form backend
src/config.js                all settings: defaults, allowed test values, limits, secrets
src/sessions.js              challenge life cycle, the 60 Hz game loop, rate limits
src/games/fleeing-dot.js     CAPTCHA 1 on the server (input -> physics -> drawn positions)
src/games/dodge-noise.js     CAPTCHA 2 on the server (input -> physics -> noise frames, delta-encoded)
src/tokens.js                signed one-time pass tokens (HMAC-SHA256)
src/stats.js                 server-side counters, saved to data/stats.json
engine/fleeing-dot-core.js   game logic of CAPTCHA 1 (from the 5 Nov page)
engine/dodge-core.js         game logic of CAPTCHA 2: hunters, mines, fence
engine/noise-render.js       noise renderer and the hidden-cursor mapping of CAPTCHA 2
public/index.html            demo page
public/captcha-widget.js     the CAPTCHA widget (works for both games)
public/demo.js               demo page logic: tabs, form, test panel, statistics
public/style.css             styles (light and dark theme)
test/run.js                  end-to-end tests
```

The files in `engine/` are the game logic of the published pages, unchanged except that the simulation bots used for research were removed. A check run on 240 rounds with identical inputs gave identical positions and identical frames before and after the removal.

---

## How one check works

```
 Browser (widget)                         Server
 ────────────────                         ──────
 Start ──── POST /api/challenge ────────▶ creates the round (random seed, settings)
       ◀─── { id, socket, view } ──────── view = only sizes and time limit
 WebSocket /api/play?id=… ──────────────▶
       ◀─── hello + first frame ──────────
 pointer / hand movement ───────────────▶ 60 times a second: apply input, step physics, render
       ◀─── frames ───────────────────────
       ◀─── { t:"end", pass, token? } ──── on pass: signed one-time token (valid 2 min)

 Form submit (with token) ──────────────▶ website backend
                                           └─ POST /api/siteverify { secret, response: token }
                                              ◀─ { success: true | false }
```

In this demo one server plays both roles (CAPTCHA service and the website). In a real deployment they are separate: the website keeps the `secret` and calls `/api/siteverify` from its backend.

### What the browser receives

* **Fleeing dot:** the *drawn* position of every dot (true position + tremor) and the time left. Never which dot runs away and never the true positions. A click is checked on the server against the true positions of the last 0.3 s.
* **Dodge in the noise:** only the pictures — a 200 × 150 grid of colour numbers 0–7. No positions, no roles, not even where the ring is. Nothing is revealed after the round, only pass or fail.

### Messages

| Direction | Fleeing dot | Dodge in the noise |
|---|---|---|
| browser → server | `{t:"start",x,y}` first pointer position · `{t:"p",x,y}` pointer · `{t:"c",x,y}` click (arena px, 400 × 300) | `{t:"go"}` start · `{t:"m",dx,dy}` hand movement in arena px |
| server → browser | JSON `{t:"f", ph, tl, q:[x1,y1,x2,y2,…]}` | binary frames (below) |
| both | `{t:"hello"}` at connection, `{t:"end", pass, token?}` at the end | same |

Binary frame of the noise game: byte 0 = `1` full / `2` delta, byte 1 = phase, bytes 2–3 = time left in 1/100 s (uint16 LE).
Full: 15 000 bytes, two cells per byte. Delta: uint16 count, then for every changed cell uint16 index + uint8 value. Deltas are a lossless encoding of the same pictures; they only save traffic.

---

## API

| Method & path | Body | Answer |
|---|---|---|
| `POST /api/challenge` | `{ "captcha": "dot" \| "noise", "options": {…} }` | `201 { id, captcha, settings, socket, view }`, `400` bad input, `429` too many |
| `GET /api/play?id=…` (WebSocket) | messages above | frames, then `end` |
| `POST /api/siteverify` | `{ "secret", "response": token }` (JSON or form) | `{ success, captcha, settings, challenge_ts }` or `{ success:false, "error-codes":[…] }` |
| `POST /demo/signup` | `{ name, email, captchaToken }` | demo website backend |
| `GET /api/stats` | — | rounds, passes, fails, abandoned per CAPTCHA and settings |
| `POST /api/stats/reset` | — | only from the server machine (localhost) |
| `GET /api/health` | — | `{ ok: true }` |

Error codes of `siteverify`: `invalid-input-secret`, `invalid-input-response` (malformed or forged), `timeout-or-duplicate` (expired or already used).

---

## Settings

Defaults are the recommended versions. The *Test settings* panel may choose only these values; the server rejects anything else.

| CAPTCHA | Setting | Default | Allowed |
|---|---|---|---|
| Fleeing dot | runaway dot profile | `flee` (scared at ~140 px, ~220 px/s) | `flee`, `shy`, `fast` |
| | dots | 5 | 5, 7, 9 |
| | tremor | `o8` (8 px) | `none`, `o8`, `o14` |
| | time | 8 s | 4, 6, 8, 12 |
| Dodge in the noise | level | `normal` (2 hunters + 2 mines) | `normal`, `hard` (3 + 4) |
| | flicker | 0 (off) | 0, 0.05, 0.1 |
| | colours | muted | muted, bright, grey — chosen in the browser only, purely cosmetic |

For production, delete the panel and keep the values fixed in `src/config.js`.

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `PORT` / `HOST` | 3000 / 0.0.0.0 | where the server listens |
| `SITE_SECRET` | random, printed at start | secret the website sends to `/api/siteverify` |
| `TOKEN_KEY` | random | key that signs tokens (random ⇒ tokens die on restart) |
| `TOKEN_TTL_SEC` | 120 | token lifetime |
| `CHALLENGES_PER_MIN` | 30 | new challenges per client IP per minute |
| `ACTIVE_SESSIONS_PER_IP` | 4 | open challenges per client IP |
| `STATS_FILE` | `data/stats.json` | statistics file |
| `TRUST_PROXY` | off | `1` = take the client IP from `X-Forwarded-For` (only behind your own proxy) |
| `ALLOWED_ORIGINS` | none | comma list of sites allowed to create challenges from another origin |

---

## Using it on another website

1. Run this server somewhere reachable over **HTTPS** (WebSocket then runs as `wss://`).
2. On the website, add `<script src="https://captcha.example.com/captcha-widget.js"></script>` and the `.mc…` stylesheet rules from `public/style.css` together with the colour variables they use.
3. Create the widget: `new MotionCaptcha(element, { server: 'https://captcha.example.com', captcha: 'noise', onVerified: token => … })`, and put the token into a hidden form field.
4. Set `ALLOWED_ORIGINS=https://your-site.example` on the CAPTCHA server, and allow `connect-src https://captcha.example.com wss://captcha.example.com` in the website's Content-Security-Policy.
5. In the website's backend, call `POST https://captcha.example.com/api/siteverify` with `secret` and the token before accepting the form.

---

## Security notes and honest limits

**What is protected.** The answer never leaves the server: the browser cannot read the runner's identity (game 1) or any position (game 2) from the page, because the page does not have them. Challenges are random, single-use and bound to the client IP; tokens are signed, expire after 2 minutes and work once; options are whitelisted; requests and messages are rate-limited.

**What is not proven.**

* **All bot numbers come from our own simulations**, made during development, not from an independent attack. An outside security review is the right next step before real use.
* **Fleeing dot is the lighter option.** In the 5 Nov simulations, a fast script that reads the picture 60 times a second passed it in about 78 % of rounds with 8 px tremor (about 57 % with 14 px), while the human motor model passed about 97 %. Plain circles on a flat background are easy for software to see, so sending the drawn positions instead of pictures does not make it weaker — but it is not strong against such scripts either.
* **Dodge in the noise** held every frame-only bot we built at 0 % in simulation, with the human motor model at about 63 %. Those are simulations of the game, not a guarantee.
* **People have not been measured yet.** The human pass rates above are models. The *Server statistics* table is there for a test with real people (different ages, mouse / touchpad / phone).

**Practical limits.**

* **Network delay.** The game runs on the server, so the ring and the dots react one network round trip late. On a normal connection (under ~100 ms) the delay should be small, and the 0.3 s click window of game 1 absorbs it; this has not been measured with people yet. On slow mobile networks the noise game gets harder. Host the server close to the users.
* **Traffic per round:** Fleeing dot ≈ 5 KB/s; noise game ≈ 40 KB/s with flicker off, ≈ 470 KB/s with 10 % flicker.
* **Server load:** one CPU core runs about 240 simultaneous noise rounds (flicker off; ~55 with 10 % flicker) or several thousand Fleeing-dot rounds.
* **One process.** Sessions, used tokens and rate limits live in memory. With several server instances use sticky sessions and move these into a shared store such as Redis.
* **Accessibility.** Both games need sight and a pointer. A real deployment needs another way to pass for people who cannot play (for example a one-time code by e-mail or SMS, or a passkey), chosen so that it does not become the easier way in for bots.
* **Flicker** is off by default. If you turn it on, keep the on-page warning for people with photosensitive epilepsy.

---

## Tests (`npm test`)

Start the server on a random port and check: the API and its input validation; both games over a real WebSocket (frame rate, frame content, a still player fails, a used challenge cannot be reopened); tokens (forged, tampered, wrong secret, single use); the demo form with and without a token; the open-challenge limit; the statistics counter.

The success path is tested by a helper that reads the answer from the server's memory in the same process — something a real client cannot do.
