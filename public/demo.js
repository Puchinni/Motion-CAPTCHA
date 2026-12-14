/* Demo page: a sign-up form protected by the Motion CAPTCHA widget, a test-settings panel and server statistics. */
(function () {
  "use strict";
  function $(id) {
    return document.getElementById(id);
  }
  var DEFAULTS = {
    dot: { profile: "flee", dots: 5, tremor: "o8", time: 8 },
    noise: { level: "normal", flicker: 0 },
    palette: "muted",
  };
  var INFO = {
    dot: {
      title: "Fleeing dot",
      hint: "One dot runs away from your cursor — click it before the time runs out",
    },
    noise: {
      title: "Dodge in the noise",
      hint: "Survive 8 seconds; your ring is hidden in the noise and offset from the pointer",
    },
  };
  var LABELS = {
    profile: { flee: "runner", shy: "shy", fast: "fast" },
    tremor: { none: "no tremor", o8: "tremor 8 px", o14: "tremor 14 px" },
    level: {
      normal: "normal (2 hunters + 2 mines)",
      hard: "hard (3 hunters + 4 mines)",
    },
  };

  function load() {
    try {
      return JSON.parse(
        localStorage.getItem("motion-captcha.settings") || "null",
      );
    } catch (e) {
      return null;
    }
  }
  function save() {
    try {
      localStorage.setItem("motion-captcha.settings", JSON.stringify(S));
    } catch (e) {
      /* private mode */
    }
  }
  var S = load() || JSON.parse(JSON.stringify(DEFAULTS));
  var current = location.hash === "#noise" ? "noise" : "dot";

  var widget = new MotionCaptcha($("captcha"), {
    captcha: current,
    options: S[current],
    palette: S.palette,
    onVerified: function () {
      $("submit").disabled = false;
    },
    onReset: function () {
      $("submit").disabled = true;
    },
  });

  function showInfo() {
    $("capTitle").textContent = INFO[current].title;
    $("capHint").textContent = INFO[current].hint;
    var w = $("motionWarn");
    if (current === "noise" && +S.noise.flicker > 0) {
      w.hidden = false;
      w.textContent =
        "Flicker is on. The field changes all the time. If flicker makes you uncomfortable or you have photosensitive epilepsy, do not start the check.";
    } else if (current === "noise") {
      w.hidden = false;
      w.textContent = "The field has moving parts. Flicker is off.";
    } else w.hidden = true;
    $("setDot").hidden = current !== "dot";
    $("setNoise").hidden = current !== "noise";
    ["dot", "noise"].forEach(function (k) {
      $("tab-" + k).setAttribute(
        "aria-selected",
        k === current ? "true" : "false",
      );
    });
  }
  function fillSettings() {
    $("dProfile").value = S.dot.profile;
    $("dDots").value = String(S.dot.dots);
    $("dTremor").value = S.dot.tremor;
    $("dTime").value = String(S.dot.time);
    $("nLevel").value = S.noise.level;
    $("nFlicker").value = String(S.noise.flicker);
    $("nPalette").value = S.palette;
  }
  function readSettings() {
    S.dot = {
      profile: $("dProfile").value,
      dots: +$("dDots").value,
      tremor: $("dTremor").value,
      time: +$("dTime").value,
    };
    S.noise = { level: $("nLevel").value, flicker: +$("nFlicker").value };
    S.palette = $("nPalette").value;
    save();
  }

  ["tab-dot", "tab-noise"].forEach(function (id) {
    $(id).addEventListener("click", function () {
      var k = this.getAttribute("data-captcha");
      if (k === current) return;
      current = k;
      try {
        history.replaceState(null, "", "#" + k);
      } catch (e) {
        /* ignore */
      }
      widget.configure({ captcha: k, options: S[k], palette: S.palette });
      showInfo();
      setMsg("", "");
    });
  });
  ["dProfile", "dDots", "dTremor", "dTime", "nLevel", "nFlicker"].forEach(
    function (id) {
      $(id).addEventListener("change", function () {
        readSettings();
        widget.configure({ options: S[current] });
        showInfo();
      });
    },
  );
  $("nPalette").addEventListener("change", function () {
    readSettings();
    widget.configure({ palette: S.palette });
  });
  $("btnDefaults").addEventListener("click", function () {
    S = JSON.parse(JSON.stringify(DEFAULTS));
    save();
    fillSettings();
    widget.configure({ options: S[current], palette: S.palette });
    showInfo();
  });

  function setMsg(text, cls) {
    var m = $("formMsg");
    m.textContent = text;
    m.className = "formmsg" + (cls ? " " + cls : "");
  }
  $("signup").addEventListener("submit", function (e) {
    e.preventDefault();
    var f = e.target,
      token = widget.getToken();
    if (!token) {
      setMsg("Please solve the CAPTCHA first.", "bad");
      return;
    }
    $("submit").disabled = true;
    setMsg("Sending…", "");
    fetch("/demo/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: f.name.value,
        email: f.email.value,
        captchaToken: token,
      }),
    })
      .then(function (r) {
        return r.json().then(function (b) {
          return { ok: r.ok, b: b };
        });
      })
      .then(function (x) {
        if (x.ok) {
          setMsg(x.b.message, "ok");
          widget.reset();
        } else {
          setMsg(x.b.error || "Something went wrong.", "bad");
          if (/CAPTCHA/.test(x.b.error || "")) widget.reset();
          else $("submit").disabled = !widget.getToken();
        }
        refreshStats();
      })
      .catch(function () {
        setMsg("Could not reach the server.", "bad");
        $("submit").disabled = !widget.getToken();
      });
  });

  function settingsLabel(e) {
    var s = e.settings || {};
    if (e.captcha === "dot")
      return (
        (LABELS.profile[s.profile] || s.profile) +
        ", " +
        s.dots +
        " dots, " +
        (LABELS.tremor[s.tremor] || s.tremor) +
        ", " +
        s.time +
        " s"
      );
    return (
      (LABELS.level[s.level] || s.level) +
      ", flicker " +
      (+s.flicker ? Math.round(s.flicker * 100) + "%" : "off")
    );
  }
  function refreshStats() {
    fetch("/api/stats")
      .then(function (r) {
        return r.json();
      })
      .then(function (d) {
        var box = $("stats");
        box.textContent = "";
        $("btnStatsReset").hidden = !d.canReset;
        if (!d.entries.length) {
          var p = document.createElement("p");
          p.className = "muted small";
          p.textContent = "No finished rounds yet.";
          box.appendChild(p);
          return;
        }
        var t = document.createElement("table"),
          head = t.insertRow();
        [
          "CAPTCHA",
          "Settings",
          "Rounds",
          "Passed",
          "Pass rate",
          "Left early",
          "Avg. time to pass",
        ].forEach(function (h, i) {
          var th = document.createElement("th");
          th.textContent = h;
          if (i > 1) th.className = "n";
          head.appendChild(th);
        });
        d.entries
          .sort(function (a, b) {
            return a.captcha < b.captcha
              ? -1
              : a.captcha > b.captcha
                ? 1
                : b.attempts - a.attempts;
          })
          .forEach(function (e) {
            var row = t.insertRow(),
              done = e.passed + e.failed;
            [
              INFO[e.captcha] ? INFO[e.captcha].title : e.captcha,
              settingsLabel(e),
              e.attempts,
              e.passed,
              done ? Math.round((100 * e.passed) / done) + "%" : "–",
              e.abandoned,
              e.passed ? (e.passSeconds / e.passed).toFixed(1) + " s" : "–",
            ].forEach(function (v, i) {
              var c = row.insertCell();
              c.textContent = v;
              if (i > 1) c.className = "n";
            });
          });
        box.appendChild(t);
      })
      .catch(function () {
        /* server unreachable: keep the old table */
      });
  }
  $("btnStats").addEventListener("click", refreshStats);
  $("btnStatsReset").addEventListener("click", function () {
    fetch("/api/stats/reset", { method: "POST" }).then(refreshStats);
  });

  fillSettings();
  showInfo();
  refreshStats();
  setInterval(refreshStats, 15000);
})();
