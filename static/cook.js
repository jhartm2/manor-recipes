// Cook mode: a full-screen, big-text view of the recipe for the phone or tablet on the counter.
// The screen stays awake (Wake Lock), ingredients and steps check off with a tap, times in the
// steps ("simmer 15 minutes") become timers, and progress is remembered on this device.
(function () {
  "use strict";
  var openBtn = document.getElementById("cook-open");
  var main = document.querySelector("main.recipe");
  if (!openBtn || !main) return;
  var el = window.Kitchen ? Kitchen.el : null;
  var KEY = "cook:" + main.dataset.path;

  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  function save(st) { try { st.at = Date.now(); localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} }

  // "15 minutes", "1 1/2 hours", "3 to 4 min", "about 2 hrs", "30 seconds"
  var TIME = /(\d+(?:\.\d+)?(?:\s+\d\/\d)?|\d\/\d|½)(?:\s*(?:-|–|to|or)\s*(\d+(?:\.\d+)?))?\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/gi;
  function seconds(a, b, unit) {
    var n = parseFloat(b || a);
    if (/\d\/\d/.test(a) && !b) { var p = a.split(/\s+/), f = p.pop().split("/"); n = (p.length ? +p[0] : 0) + f[0] / f[1]; }
    if (a === "½") n = 0.5;
    unit = unit.toLowerCase();
    return Math.round(n * (unit[0] === "h" ? 3600 : unit[0] === "m" ? 60 : 1));
  }
  function fmt(s) {
    s = Math.max(0, Math.round(s));
    var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0");
  }

  function clock() {
    var s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
    s.innerHTML = '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9.5 2.5h5"/>';
    return s;
  }

  // Copy a step's content, turning time phrases into timer buttons.
  function stepNode(li) {
    var div = el("div", { class: "ck-text" });
    div.innerHTML = li.innerHTML;
    var walker = document.createTreeWalker(div, NodeFilter.SHOW_TEXT, null), nodes = [], n;
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach(function (t) {
      var s = t.nodeValue, last = 0, frag = document.createDocumentFragment(), m, hit = false;
      TIME.lastIndex = 0;
      while ((m = TIME.exec(s))) {
        var secs = seconds(m[1], m[2], m[3]);
        if (secs < 10 || secs > 24 * 3600) continue;
        hit = true;
        frag.append(s.slice(last, m.index));
        frag.append(el("button", { type: "button", class: "ck-timer-link", "data-secs": secs, "data-label": m[0], title: "Start a " + m[0] + " timer" },
          [clock(), document.createTextNode(m[0])]));
        last = m.index + m[0].length;
      }
      if (hit) { frag.append(s.slice(last)); t.replaceWith(frag); }
    });
    return div;
  }

  var ui = null, st = null, wake = null, timers = [], tick = null, audio = null;

  function build() {
    var steps = [], panel = document.querySelector(".steps"), phase = "";
    Array.prototype.forEach.call(panel.children, function (c) {
      if (c.matches("h3.phase")) phase = c.textContent.trim();
      if (c.tagName === "OL") Array.prototype.forEach.call(c.children, function (li) { steps.push({ li: li, phase: phase }); phase = ""; });
    });
    var ings = Array.prototype.map.call(document.querySelectorAll(".ingredients > ul > li, .ingredients > h3"), function (x) {
      return x.tagName === "H3" ? { head: x.textContent.trim() } : { text: x.textContent.replace(/\s+/g, " ").trim() };
    });

    var stepList = el("ol", { class: "ck-steps" });
    steps.forEach(function (s, i) {
      if (s.phase) stepList.append(el("li", { class: "ck-phase", text: s.phase }));
      var li = el("li", { class: "ck-step", "data-i": i }, [el("span", { class: "ck-num", text: String(i + 1) }), stepNode(s.li)]);
      stepList.append(li);
    });
    var ingList = el("ul", { class: "ck-ings" });
    var ii = 0;
    ings.forEach(function (x) {
      if (x.head) { ingList.append(el("li", { class: "ck-ihead", text: x.head })); return; }
      var box = el("input", { type: "checkbox", "data-i": ii++ });
      ingList.append(el("li", {}, [el("label", {}, [box, el("span", { text: x.text })])]));
    });

    var scaled = document.querySelector(".scale-note:not([hidden]) b");
    var root = el("div", { class: "ck", role: "dialog", "aria-modal": "true", "aria-label": "Cook mode" }, [
      el("header", { class: "ck-top" }, [
        el("div", { class: "ck-title" }, [el("strong", { text: main.dataset.title }),
          el("span", { class: "ck-sub", text: (scaled ? scaled.textContent + " · " : "") })]),
        el("div", { class: "ck-timers", "aria-live": "polite" }),
        el("button", { type: "button", class: "ck-x", "aria-label": "Close cook mode", text: "×" })]),
      el("nav", { class: "ck-tabs" }, [
        el("button", { type: "button", "data-tab": "ings", text: "Ingredients" }),
        el("button", { type: "button", "data-tab": "steps", text: "Steps" })]),
      el("div", { class: "ck-body" }, [
        el("section", { class: "ck-col ck-col-ings" }, [el("h2", { text: "Ingredients" }), ingList]),
        el("section", { class: "ck-col ck-col-steps" }, [el("h2", { text: "Steps" }), stepList,
          el("p", { class: "ck-done", text: "All done. Enjoy!" })])]),
      el("footer", { class: "ck-foot" }, [
        el("button", { type: "button", class: "btn btn-ghost ck-prev", text: "‹ Back" }),
        el("span", { class: "ck-pos" }),
        el("button", { type: "button", class: "btn ck-next", text: "Next step ›" }),
        el("button", { type: "button", class: "linkish ck-reset", text: "Start over" }),
        el("span", { class: "ck-wake" })])
    ]);
    root._steps = steps.length;
    return root;
  }

  function render() {
    var n = ui._steps, cur = Math.min(st.step || 0, n);
    ui.querySelectorAll(".ck-step").forEach(function (li) {
      var i = +li.dataset.i;
      li.classList.toggle("is-done", i < cur);
      li.classList.toggle("is-cur", i === cur);
    });
    ui.querySelectorAll(".ck-ings input").forEach(function (b) {
      b.checked = (st.ings || []).indexOf(+b.dataset.i) > -1;
      b.closest("li").classList.toggle("done", b.checked);
    });
    ui.querySelector(".ck-pos").textContent = n ? (cur >= n ? "Finished" : "Step " + (cur + 1) + " of " + n) : "";
    ui.querySelector(".ck-prev").disabled = cur <= 0;
    var next = ui.querySelector(".ck-next");
    next.disabled = cur >= n;
    next.textContent = cur >= n - 1 ? "Finish ✓" : "Next step ›";
    ui.querySelector(".ck-done").hidden = cur < n;
    save(st);
  }

  function scrollToCur() {
    var c = ui.querySelector(".ck-step.is-cur");
    if (c) c.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  function go(i) { st.step = Math.max(0, Math.min(ui._steps, i)); render(); scrollToCur(); }

  function tab(name) {
    ui.dataset.tab = name;
    ui.querySelectorAll(".ck-tabs button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.tab === name)); });
  }

  // ---- screen wake lock ----
  function lockScreen() {
    var w = ui && ui.querySelector(".ck-wake");
    if (!("wakeLock" in navigator)) { if (w) w.textContent = "Tip: this browser may let the screen sleep."; return; }
    navigator.wakeLock.request("screen").then(function (l) {
      wake = l;
      if (w) w.textContent = "Screen stays on";
      l.addEventListener("release", function () { if (w && ui && ui.isConnected) w.textContent = ""; });
    }).catch(function () { if (w) w.textContent = ""; });
  }
  document.addEventListener("visibilitychange", function () {
    if (ui && ui.isConnected && document.visibilityState === "visible") lockScreen();
  });

  // ---- timers ----
  function beep() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.35, 0.7].forEach(function (t) {
        var o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = 880; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(0.0001, audio.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.4, audio.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + t + 0.28);
        o.start(audio.currentTime + t); o.stop(audio.currentTime + t + 0.3);
      });
    } catch (e) {}
    if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]);
  }
  function startTimer(secs, label) {
    try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) {}  // unlock sound on this tap
    timers.push({ id: Date.now() + Math.random(), end: Date.now() + secs * 1000, label: label, rang: false });
    drawTimers();
    if (!tick) tick = setInterval(drawTimers, 500);
  }
  function drawTimers() {
    if (!ui) return;
    var box = ui.querySelector(".ck-timers");
    box.textContent = "";
    var now = Date.now();
    timers.forEach(function (t) {
      var left = (t.end - now) / 1000;
      if (left <= 0 && !t.rang) { t.rang = true; beep(); }
      var b = el("button", { type: "button", class: "ck-timer" + (left <= 0 ? " ringing" : ""), "data-id": t.id,
        title: left <= 0 ? "Done. Tap to dismiss." : "Tap to cancel" },
        [el("b", { text: left <= 0 ? "Done!" : fmt(left) }), el("span", { text: t.label })]);
      box.append(b);
    });
    if (!timers.length && tick) { clearInterval(tick); tick = null; }
  }

  function open() {
    if (!el) return;
    st = load();
    if (st.at && Date.now() - st.at > 12 * 3600 * 1000) st = {};   // yesterday's progress starts fresh
    ui = build();
    document.body.append(ui);
    document.documentElement.classList.add("ck-open");
    tab(st.tab || "steps");
    render();
    lockScreen();
    ui.querySelector(".ck-next").focus();
    setTimeout(scrollToCur, 50);

    ui.addEventListener("click", function (e) {
      var t = e.target;
      if (t.closest(".ck-x")) return close();
      var tm = t.closest(".ck-timer-link");
      if (tm) { e.stopPropagation(); startTimer(+tm.dataset.secs, tm.dataset.label); return; }
      var running = t.closest(".ck-timer");
      if (running) { timers = timers.filter(function (x) { return String(x.id) !== running.dataset.id; }); drawTimers(); return; }
      if (t.closest(".ck-tabs button")) { tab(t.closest("button").dataset.tab); st.tab = ui.dataset.tab; save(st); return; }
      if (t.closest(".ck-next")) { go((st.step || 0) + 1); if (st.step >= ui._steps) scrollDone(); return; }
      if (t.closest(".ck-prev")) return go((st.step || 0) - 1);
      if (t.closest(".ck-reset")) { st = { tab: "ings" }; tab("ings"); render(); ui.querySelector(".ck-body").scrollTop = 0; return; }
      var step = t.closest(".ck-step");
      if (step && !t.closest("a")) {   // tap a step: it becomes the current one (tap the current one to finish it)
        var i = +step.dataset.i;
        go(i === (st.step || 0) ? i + 1 : i);
      }
    });
    ui.addEventListener("change", function (e) {
      if (!e.target.matches(".ck-ings input")) return;
      var i = +e.target.dataset.i, set = st.ings || [];
      st.ings = e.target.checked ? set.concat([i]) : set.filter(function (x) { return x !== i; });
      render();
    });
    document.addEventListener("keydown", keys);
  }
  function scrollDone() { var d = ui.querySelector(".ck-done"); if (d) d.scrollIntoView({ block: "center", behavior: "smooth" }); }
  function keys(e) {
    if (!ui) return;
    if (e.key === "Escape") close();
    else if (e.key === "ArrowRight" || (e.key === " " && e.target === document.body)) { e.preventDefault(); go((st.step || 0) + 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go((st.step || 0) - 1); }
  }
  function close() {
    document.removeEventListener("keydown", keys);
    if (wake) { wake.release().catch(function () {}); wake = null; }
    if (tick) { clearInterval(tick); tick = null; }
    timers = [];
    ui.remove(); ui = null;
    document.documentElement.classList.remove("ck-open");
    if (location.hash === "#cook") history.replaceState(null, "", location.pathname + location.search);
    openBtn.focus();
  }

  openBtn.addEventListener("click", function () {
    open();
    history.replaceState(null, "", location.pathname + location.search + "#cook");
  });
  if (location.hash === "#cook") document.addEventListener("DOMContentLoaded", open);
})();
