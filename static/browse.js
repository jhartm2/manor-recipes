// Browse page: filter every recipe by search text (names and ingredients), category, tag and favorites.
// Filters are kept in the URL (?q=&space=&cat=&tag=&fav=1&fam=1) so a filtered view can be shared or bookmarked.
(function () {
  "use strict";
  var q = document.getElementById("br-q"), fav = document.getElementById("br-fav"), fam = document.getElementById("br-famfav");
  var items = Array.prototype.slice.call(document.querySelectorAll(".browse .item"));
  var count = document.querySelector(".br-count"), none = document.querySelector(".browse .none");
  var mine = [], famous = {};
  var url = new URL(location.href);
  var state = { q: url.searchParams.get("q") || "", space: url.searchParams.get("space") || "", cat: url.searchParams.get("cat") || "", tag: url.searchParams.get("tag") || "",
    fav: url.searchParams.get("fav") === "1", fam: url.searchParams.get("fam") === "1" };

  function press(sel, attr, val) {
    document.querySelectorAll(sel).forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset[attr] === val)); });
  }

  function apply() {
    var words = state.q.toLowerCase().split(/\s+/).filter(Boolean), n = 0;
    items.forEach(function (a) {
      var ok = words.every(function (w) { return a.dataset.q.indexOf(w) > -1; })
        && (!state.space || a.dataset.space === state.space)
        && (!state.cat || a.dataset.cat === state.cat)
        && (!state.tag || (" " + a.dataset.tags + " ").indexOf(" " + state.tag + " ") > -1)
        && (!state.fav || mine.indexOf(a.dataset.path) > -1)
        && (!state.fam || famous[a.dataset.path]);
      a.hidden = !ok;
      if (ok) n++;
    });
    count.textContent = n === items.length ? items.length + " recipes" : n + " of " + items.length + " recipes";
    none.hidden = n > 0;
    press(".chip[data-space]", "space", state.space);
    press(".chip[data-cat]", "cat", state.cat);
    press(".chip[data-tag]", "tag", state.tag);
    fav.setAttribute("aria-pressed", String(state.fav));
    fam.setAttribute("aria-pressed", String(state.fam));
    var u = new URL(location.href);
    ["q", "space", "cat", "tag"].forEach(function (k) { if (state[k]) u.searchParams.set(k, state[k]); else u.searchParams.delete(k); });
    ["fav", "fam"].forEach(function (k) { if (state[k]) u.searchParams.set(k, "1"); else u.searchParams.delete(k); });
    history.replaceState(null, "", u.pathname + u.search);
  }

  q.value = state.q;
  q.addEventListener("input", function () { state.q = q.value.trim(); apply(); });
  document.querySelector(".browse").addEventListener("click", function (e) {
    var b = e.target.closest(".chip[data-space], .chip[data-cat], .chip[data-tag]");
    if (!b) return;
    var k = b.dataset.space !== undefined ? "space" : b.dataset.cat !== undefined ? "cat" : "tag";
    state[k] = state[k] === b.dataset[k] ? "" : b.dataset[k];
    apply();
  });
  fav.addEventListener("click", function () { state.fav = !state.fav; apply(); });
  fam.addEventListener("click", function () { state.fam = !state.fam; apply(); });
  document.getElementById("br-clear").addEventListener("click", function () {
    state = { q: "", space: "", cat: "", tag: "", fav: false, fam: false }; q.value = ""; apply();
  });

  apply();
  Kitchen.favorites().then(function (d) {
    mine = d.mine || []; famous = d.all || {};
    items.forEach(function (a) {
      var who = famous[a.dataset.path];
      var mark = a.querySelector(".fav-mark");
      if (who && mark) { mark.hidden = false; mark.title = "A favorite of " + Kitchen.names(who); mark.classList.toggle("mine", mine.indexOf(a.dataset.path) > -1); }
    });
    apply();
  });
})();
