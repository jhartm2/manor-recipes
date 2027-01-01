// Scale a recipe's ingredient quantities by servings (or by a multiplier when the recipe has
// no serving count). Only the leading quantity of each ingredient line is changed, plus a
// "plus 2 tbsp" style second quantity; package sizes in parentheses and unquantified lines
// ("Dash salt") are left alone. The choice lives in the URL (?serves=8 or ?x=2) for sharing/printing.
(function () {
  var box = document.querySelector(".scaler");
  if (!box) return;
  var items = Array.prototype.slice.call(document.querySelectorAll(".ingredients li"));
  var base = parseFloat(box.dataset.base) || 0;
  var UNI = { "½": 1 / 2, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 1 / 4, "¾": 3 / 4, "⅛": 1 / 8, "⅜": 3 / 8, "⅝": 5 / 8, "⅞": 7 / 8 };
  var Q = "(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:\\.\\d+)?(?:\\s?[½⅓⅔¼¾⅛⅜⅝⅞])?|[½⅓⅔¼¾⅛⅜⅝⅞])";
  var LEAD = new RegExp("^(\\s*)(" + Q + ")(\\s*(?:–|—|-|to|or)\\s*(" + Q + "))?(?=\\s|$|[a-zA-Z(\"'])");
  var PLUS = new RegExp("(\\bplus\\s+)(" + Q + ")", "g");

  function parse(q) {
    q = q.trim();
    var m;
    if ((m = q.match(/^(\d+)\s+(\d+)\/(\d+)$/))) return +m[1] + m[2] / m[3];
    if ((m = q.match(/^(\d+)\/(\d+)$/))) return m[1] / m[2];
    if ((m = q.match(/^(\d+(?:\.\d+)?)?\s?([½⅓⅔¼¾⅛⅜⅝⅞])?$/))) return (m[1] ? +m[1] : 0) + (m[2] ? UNI[m[2]] : 0);
    return NaN;
  }
  var FRACS = [[0, ""], [1 / 8, "1/8"], [1 / 4, "1/4"], [1 / 3, "1/3"], [3 / 8, "3/8"], [1 / 2, "1/2"],
               [5 / 8, "5/8"], [2 / 3, "2/3"], [3 / 4, "3/4"], [7 / 8, "7/8"], [1, ""]];
  var TOUNI = { "1/8": "⅛", "1/4": "¼", "1/3": "⅓", "3/8": "⅜", "1/2": "½", "5/8": "⅝", "2/3": "⅔", "3/4": "¾", "7/8": "⅞" };
  function fmt(v, uni) {
    if (v >= 20) return String(Math.round(v));
    if (v < 1 / 8) v = 1 / 8;
    var whole = Math.floor(v), frac = v - whole, best = FRACS[0];
    FRACS.forEach(function (f) { if (Math.abs(f[0] - frac) < Math.abs(best[0] - frac)) best = f; });
    if (best[0] === 1) { whole += 1; best = FRACS[0]; }
    if (!best[1]) return String(whole);
    var f = uni ? TOUNI[best[1]] : best[1];
    return whole ? whole + (uni ? "" : " ") + f : f;
  }
  function scaleQ(q, k) {
    var v = parse(q);
    return isNaN(v) ? q : fmt(v * k, /[½⅓⅔¼¾⅛⅜⅝⅞]/.test(q));
  }

  // remember each ingredient's original leading text node
  items.forEach(function (li) {
    var w = document.createTreeWalker(li, NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = w.nextNode())) if (n.nodeValue.trim()) { li._qnode = n; li._orig = n.nodeValue; break; }
  });

  function apply(k) {
    items.forEach(function (li) {
      if (!li._qnode) return;
      var t = li._orig;
      if (k !== 1) {
        t = t.replace(LEAD, function (all, sp, a, rng, b) {
          return sp + scaleQ(a, k) + (rng ? rng.replace(b, scaleQ(b, k)) : "");
        }).replace(PLUS, function (all, p, q) { return p + scaleQ(q, k); });
      }
      li._qnode.nodeValue = t;
      li.classList.toggle("scaled", k !== 1 && t !== li._orig);
    });
    var note = document.querySelector(".scale-note");
    if (note) note.hidden = k === 1;
  }

  var url = new URL(location.href);
  function setParam(key, val) {
    url.searchParams.delete("serves"); url.searchParams.delete("x");
    if (val != null) url.searchParams.set(key, val);
    history.replaceState(null, "", url.pathname + (url.search || "") + url.hash);
  }

  if (base) {
    var input = box.querySelector("input");
    var start = parseFloat(url.searchParams.get("serves")) || base;
    input.value = start;
    var update = function () {
      var n = Math.max(1, Math.min(500, Math.round(parseFloat(input.value) || base)));
      input.value = n;
      apply(n / base);
      setParam("serves", n === base ? null : n);
      var noteN = document.querySelector(".scale-note b");
      if (noteN) noteN.textContent = n + (n === 1 ? " serving" : " servings");
    };
    box.querySelector(".sc-minus").addEventListener("click", function () { input.value = (+input.value || base) - 1; update(); });
    box.querySelector(".sc-plus").addEventListener("click", function () { input.value = (+input.value || base) + 1; update(); });
    box.querySelector(".sc-reset").addEventListener("click", function () { input.value = base; update(); });
    input.addEventListener("change", update);
    update();
  } else {
    var btns = Array.prototype.slice.call(box.querySelectorAll("button[data-x]"));
    var pick = function (x) {
      btns.forEach(function (b) { b.setAttribute("aria-pressed", String(+b.dataset.x === x)); });
      apply(x);
      setParam("x", x === 1 ? null : x);
      var noteN = document.querySelector(".scale-note b");
      if (noteN) noteN.textContent = fmt(x, true) + "× the recipe";
    };
    btns.forEach(function (b) { b.addEventListener("click", function () { pick(+b.dataset.x); }); });
    var x0 = parseFloat(url.searchParams.get("x"));
    pick([0.5, 1, 2, 3].indexOf(x0) > -1 ? x0 : 1);
  }
})();
