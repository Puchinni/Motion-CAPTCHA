"use strict";
/* Server-side counters for testing with people: attempts, passes and abandoned rounds per CAPTCHA and settings.
   Saved to data/stats.json (a few seconds after a change and on shutdown). */
const fs = require("fs");
const path = require("path");
const { config } = require("./config");

let data = { version: 1, entries: {} },
  dirty = false;

function load() {
  try {
    const d = JSON.parse(fs.readFileSync(config.statsFile, "utf8"));
    if (d && d.entries) data = d;
  } catch (e) {
    /* first start */
  }
}
function save() {
  if (!dirty) return;
  dirty = false;
  try {
    fs.mkdirSync(path.dirname(config.statsFile), { recursive: true });
    fs.writeFileSync(config.statsFile + ".tmp", JSON.stringify(data, null, 1));
    fs.renameSync(config.statsFile + ".tmp", config.statsFile);
  } catch (e) {
    console.error("stats: could not save:", e.message);
  }
}
function keyOf(captcha, settings) {
  return (
    captcha +
    "|" +
    Object.keys(settings)
      .sort()
      .map((k) => k + "=" + settings[k])
      .join(",")
  );
}

/* outcome: 'pass' | 'fail' | 'abandoned' */
function record(captcha, settings, outcome, seconds) {
  const k = keyOf(captcha, settings);
  const e =
    data.entries[k] ||
    (data.entries[k] = {
      captcha,
      settings,
      attempts: 0,
      passed: 0,
      failed: 0,
      abandoned: 0,
      passSeconds: 0,
    });
  e.attempts++;
  if (outcome === "pass") {
    e.passed++;
    e.passSeconds += seconds || 0;
  } else if (outcome === "fail") e.failed++;
  else e.abandoned++;
  dirty = true;
}
function list() {
  return Object.values(data.entries);
}
function reset() {
  data = { version: 1, entries: {} };
  dirty = true;
  save();
}

load();
setInterval(save, 3000).unref();

module.exports = { record, list, reset, save };
