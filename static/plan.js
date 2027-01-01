// Meal plan page: a shared week (Sunday to Saturday) from /api/plan. Add recipes or free-text
// entries to a day, move them with the day menu (or drag on a computer), and send the week's
// ingredients, scaled to the planned servings, to the grocery list.
(function () {
  "use strict";
  var K = window.Kitchen, el = K.el, L = window.GroceryLib;
  var weekBox = document.getElementById("pl-week"), range = document.getElementById("pl-range");
  var status = document.querySelector(".pl-status");
  var addDlg = document.getElementById("pl-add"), addQ = document.getElementById("pl-add-q"), pick = document.getElementById("pl-pick");
  var entries = [], idx = null, favs = { mine: [], all: {} }, addDay = null;

  function sunday(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay()); }
  var url = new URL(location.href);
  var start = sunday(url.searchParams.get("week") ? new Date(url.searchParams.get("week") + "T12:00:00") : new Date());
  if (isNaN(start)) start = sunday(new Date());

  function days() {
    var out = [];
    for (var i = 0; i < 7; i++) out.push(K.isoDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)));
    return out;
  }
  function say(msg, err) { status.textContent = msg || ""; status.classList.toggle("err", !!err); }

  function load() {
    var ds = days();
    var u = new URL(location.href);
    if (ds.indexOf(K.isoDay(new Date())) > -1) u.searchParams.delete("week"); else u.searchParams.set("week", ds[0]);
    history.replaceState(null, "", u.pathname + u.search);
    range.textContent = K.dayLabel(ds[0], { month: "long", day: "numeric" }) + " – " +
      K.dayLabel(ds[6], { month: ds[0].slice(5, 7) === ds[6].slice(5, 7) ? undefined : "long", day: "numeric", year: "numeric" });
    return K.api("GET", "/api/plan?from=" + ds[0] + "&days=7").then(function (d) {
      var h = document.querySelector(".planner h1");
      if (d.household && h) h.textContent = "Meal plan · " + d.household;
      entries = d.entries; draw(); say("");
    })
      .catch(function (e) { say(e.message, true); draw(); });
  }

  function draw() {
    var ds = days(), today = K.isoDay(new Date());
    weekBox.textContent = "";
    ds.forEach(function (day) {
      var list = el("ul", { class: "pl-list" });
      entries.filter(function (e) { return e.day === day; }).forEach(function (e) { list.append(entryRow(e, ds)); });
      var card = el("section", { class: "pl-day" + (day === today ? " is-today" : "") + (day < today ? " is-past" : ""), "data-day": day }, [
        el("h3", {}, [el("span", { text: K.dayLabel(day, { weekday: "long" }) }), el("small", { text: K.dayLabel(day, { month: "short", day: "numeric" }) + (day === today ? " · Today" : "") })]),
        list, el("button", { type: "button", class: "pl-add linkish", "data-day": day, text: "+ Add" })]);
      card.addEventListener("dragover", function (ev) { ev.preventDefault(); card.classList.add("drop"); });
      card.addEventListener("dragleave", function () { card.classList.remove("drop"); });
      card.addEventListener("drop", function (ev) {
        ev.preventDefault(); card.classList.remove("drop");
        var id = +ev.dataTransfer.getData("text/plain");
        if (id) move(id, day);
      });
      weekBox.append(card);
    });
    if (!draw.scrolled && window.innerWidth < 1000) {   // on a phone, start at today rather than Sunday
      draw.scrolled = true;
      var t = weekBox.querySelector(".is-today");
      if (t && t.previousElementSibling) setTimeout(function () { t.scrollIntoView({ block: "start" }); }, 0);
    }
    var planned = entries.filter(function (e) { return e.path; }).length;
    var shop = document.getElementById("pl-shop");
    shop.disabled = !planned;
  }

  function entryRow(e, ds) {
    var r = idx && e.path ? idx.by[e.path] : null;
    var title = e.path ? el("a", { href: "/" + e.path + "/" + (e.servings && r && r.b && e.servings !== r.b ? "?serves=" + e.servings : ""), text: e.title })
      : el("span", { class: "pl-free-t", text: e.title });
    var mv = el("select", { class: "pl-move", "aria-label": "Move " + e.title });
    mv.append(el("option", { value: "", text: "Move…" }));
    ds.forEach(function (d) { if (d !== e.day) mv.append(el("option", { value: d, text: K.dayLabel(d, { weekday: "long" }) })); });
    var next = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
    mv.append(el("option", { value: K.isoDay(next), text: "Next week" }));
    mv.addEventListener("change", function () { if (mv.value) move(e.id, mv.value); });
    var li = el("li", { class: "pl-entry", draggable: "true", "data-id": e.id }, [
      r && r.img ? el("img", { src: r.img, alt: "", loading: "lazy" }) : null,
      el("div", { class: "pl-what" }, [title, el("small", { text: [e.servings ? "Serves " + e.servings : "", e.added_by ? "added by " + e.added_by : ""].filter(Boolean).join(" · ") })]),
      el("div", { class: "pl-tools" }, [mv, el("button", { type: "button", class: "gl-x", "aria-label": "Remove " + e.title, "data-del": e.id, text: "×" })])]);
    li.addEventListener("dragstart", function (ev) { ev.dataTransfer.setData("text/plain", String(e.id)); });
    return li;
  }

  function move(id, day) {
    var e = entries.filter(function (x) { return x.id === id; })[0];
    if (!e || e.day === day) return;
    e.day = day; draw();
    K.api("PATCH", "/api/plan", { id: id, day: day }).then(load).catch(function (err) { say(err.message, true); load(); });
  }

  weekBox.addEventListener("click", function (ev) {
    var del = ev.target.closest("[data-del]");
    if (del) {
      var id = +del.dataset.del;
      entries = entries.filter(function (x) { return x.id !== id; }); draw();
      K.api("DELETE", "/api/plan", { id: id }).catch(function (err) { say(err.message, true); }).finally(load);
      return;
    }
    var add = ev.target.closest(".pl-add");
    if (add) openAdd(add.dataset.day);
  });

  // ---- add dialog ----
  function openAdd(day) {
    addDay = day;
    document.getElementById("pl-add-day").textContent = K.dayLabel(day);
    addQ.value = ""; document.getElementById("pl-free").value = "";
    drawPick();
    addDlg.showModal();
    addQ.focus();
  }
  function drawPick() {
    pick.textContent = "";
    if (!idx) { pick.append(el("p", { class: "kd-help", text: "Loading recipes…" })); return; }
    var words = addQ.value.toLowerCase().split(/\s+/).filter(Boolean);
    var list = idx.list.filter(function (r) {
      var hay = (r.t + " " + r.cat + " " + r.c).toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) > -1; });
    });
    var rank = function (r) { return favs.mine.indexOf(r.p) > -1 ? 0 : favs.all[r.p] ? 1 : 2; };
    list.sort(function (a, b) { return rank(a) - rank(b) || a.t.localeCompare(b.t); });
    if (!words.length) list = list.slice(0, 40);
    if (!list.length) pick.append(el("p", { class: "kd-help", text: "No recipes match. You can write it in below." }));
    list.forEach(function (r) {
      pick.append(el("button", { type: "button", class: "pl-opt", "data-p": r.p }, [
        r.img ? el("img", { src: r.img, alt: "", loading: "lazy" }) : el("span", { class: "pl-noimg" }),
        el("span", {}, [el("strong", { text: (rank(r) < 2 ? "♥ " : "") + r.t }), el("small", { text: r.c + " · " + r.cat + (r.s ? " · Serves " + r.s : "") })])]));
    });
    if (!words.length && idx.list.length > 40) pick.append(el("p", { class: "kd-help", text: "Type to search all " + idx.list.length + " recipes." }));
  }
  addQ.addEventListener("input", drawPick);
  pick.addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-p]");
    if (!b) return;
    var r = idx.by[b.dataset.p];
    addDlg.close();
    add({ day: addDay, path: r.p, title: r.t, servings: r.b || null });
  });
  function addFree() {
    var t = document.getElementById("pl-free").value.trim();
    if (!t) return;
    addDlg.close();
    add({ day: addDay, title: t });
  }
  document.getElementById("pl-free-add").addEventListener("click", addFree);
  document.getElementById("pl-free").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); addFree(); } });
  function add(body) {
    entries.push({ id: -Date.now(), day: body.day, path: body.path || null, title: body.title, servings: body.servings, added_by: "" });
    draw();
    K.api("POST", "/api/plan", body).catch(function (err) { say(err.message, true); }).finally(load);
  }

  // ---- whole week -> grocery list ----
  document.getElementById("pl-shop").addEventListener("click", function () {
    if (!idx) return;
    var today = K.isoDay(new Date());   // meals already eaten don't need shopping for
    var groups = entries.filter(function (e) { return e.path && idx.by[e.path] && e.day >= today; }).map(function (e) {
      var r = idx.by[e.path], k = r.b && e.servings ? e.servings / r.b : 1;
      return { title: r.t, path: r.p, lines: r.ing.map(function (t) { return L.scaleLine(t, k); }) };
    });
    if (!groups.length) { say("Nothing left to cook this week."); return; }
    K.pickIngredients(groups, "Shop for " + range.textContent).then(K.addToList);
  });

  document.getElementById("pl-prev").addEventListener("click", function () { start = new Date(start.getFullYear(), start.getMonth(), start.getDate() - 7); load(); });
  document.getElementById("pl-next").addEventListener("click", function () { start = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7); load(); });
  document.getElementById("pl-today").addEventListener("click", function () { start = sunday(new Date()); load(); });

  K.index().then(function (i) { idx = i; draw(); });
  K.favorites().then(function (f) { favs = f; });
  say("Loading…");
  load();
  setInterval(function () { if (document.visibilityState === "visible" && !addDlg.open) load(); }, 30000);
})();
