// Grocery list page: the family's shared list from /api/grocery, merged and sorted by aisle
// (static/grocery-lib.js). Checking an item updates everyone; the page re-reads the list every
// few seconds while it's open, so two people can shop from it at once.
(function () {
  "use strict";
  var K = window.Kitchen, el = K.el, L = window.GroceryLib;
  var listBox = document.getElementById("gl-list"), status = document.querySelector(".gl-status");
  var recipesBox = document.getElementById("gl-recipes");
  var clearChecked = document.getElementById("gl-clear-checked"), clearAll = document.getElementById("gl-clear-all");
  var items = [], busy = 0, last = "";

  function say(msg, err) { status.textContent = msg || ""; status.classList.toggle("err", !!err); }

  function draw() {
    var sig = JSON.stringify(items);
    if (sig === last) return;
    last = sig;
    var open = items.filter(function (i) { return !i.checked; }), done = items.filter(function (i) { return i.checked; });
    K.setGroceryCount(open.length);
    listBox.textContent = "";
    if (!items.length) {
      listBox.append(el("div", { class: "gl-empty" }, [
        el("p", { text: "The list is empty." }),
        el("p", {}, [document.createTextNode("Open a recipe and press "), el("strong", { text: "Grocery list" }),
          document.createTextNode(", or add this week's meals from the "), el("a", { href: "/plan/", text: "meal plan" }), document.createTextNode(".")])]));
    }
    L.combine(open).forEach(function (g) { listBox.append(section(g.aisle, g.rows)); });
    if (done.length) {
      var rows = [];
      L.combine(done).forEach(function (g) { rows = rows.concat(g.rows); });
      listBox.append(section("In the cart", rows, true));
    }
    clearChecked.hidden = !done.length;
    clearAll.hidden = !items.length;

    // recipes on the list, each removable in one tap
    recipesBox.textContent = "";
    var by = {};
    items.forEach(function (i) { if (i.recipe_title) (by[i.recipe_title] = by[i.recipe_title] || { path: i.recipe_path, ids: [] }).ids.push(i.id); });
    var names = Object.keys(by);
    if (names.length) {
      recipesBox.append(el("span", { class: "br-label", text: "For" }));
      names.forEach(function (n) {
        recipesBox.append(el("span", { class: "chip gl-rchip" }, [
          el("a", { href: "/" + by[n].path + "/", text: n }),
          el("button", { type: "button", class: "gl-rx", "aria-label": "Remove " + n + " from the list", title: "Remove its items", "data-ids": by[n].ids.join(","), text: "×" })]));
      });
    }
  }

  function section(title, rows, cart) {
    var ul = el("ul", { class: "gl-rows" });
    rows.forEach(function (r) {
      var box = el("input", { type: "checkbox", "data-ids": r.ids.join(","), "aria-label": r.label });
      box.checked = r.checked;
      var meta = r.recipes.length ? r.recipes.join(" · ") : "";
      var more = r.lines.length > 1 || (r.lines[0] && r.lines[0].toLowerCase() !== (r.amount + " " + r.label).toLowerCase());
      ul.append(el("li", { class: "gl-row" + (r.checked ? " done" : "") }, [
        el("label", {}, [box, el("span", { class: "gl-what" }, [
          r.amount ? el("b", { text: r.amount + " " }) : null, document.createTextNode(r.label),
          meta || more ? el("small", { text: [meta, more ? r.lines.join("; ").replace(/\(\(/g, "(").replace(/\)\s*\)/g, ")") : ""].filter(Boolean).join(" — ") }) : null])]),
        el("button", { type: "button", class: "gl-x", "data-ids": r.ids.join(","), "aria-label": "Remove " + r.label, text: "×" })]));
    });
    return el("section", { class: "gl-aisle" + (cart ? " gl-cart" : "") }, [el("h2", { text: title }), ul]);
  }

  function showHousehold(name) {
    var h = document.querySelector(".grocery h1");
    if (name && h) h.textContent = "Grocery list · " + name;
  }

  function ids(s) { return s.split(",").map(Number); }

  function send(method, body, optimistic) {
    busy++;
    if (optimistic) { optimistic(); draw(); }
    return K.api(method, "/api/grocery", body).then(function (d) { items = d.items; say(""); })
      .catch(function (e) { say(e.message, true); })
      .finally(function () { busy--; draw(); });
  }

  function refresh() {
    if (busy || document.visibilityState !== "visible") return Promise.resolve();
    return K.api("GET", "/api/grocery").then(function (d) { showHousehold(d.household); if (!busy) { items = d.items; draw(); } say(""); })
      .catch(function (e) { say(e.message, true); });
  }

  listBox.addEventListener("change", function (e) {
    if (!e.target.matches("input[data-ids]")) return;
    var sel = ids(e.target.dataset.ids), on = e.target.checked;
    send("PATCH", { ids: sel, checked: on }, function () { items.forEach(function (i) { if (sel.indexOf(i.id) > -1) i.checked = on ? 1 : 0; }); });
  });
  document.querySelector("main.grocery").addEventListener("click", function (e) {
    var x = e.target.closest(".gl-x, .gl-rx");
    if (!x) return;
    var sel = ids(x.dataset.ids);
    send("DELETE", { ids: sel }, function () { items = items.filter(function (i) { return sel.indexOf(i.id) < 0; }); });
  });
  clearChecked.addEventListener("click", function () {
    send("DELETE", { checked: true }, function () { items = items.filter(function (i) { return !i.checked; }); });
  });
  clearAll.addEventListener("click", function () {
    if (!confirm("Clear the whole grocery list for everyone?")) return;
    send("DELETE", { all: true }, function () { items = []; });
  });
  document.getElementById("gl-add").addEventListener("submit", function (e) {
    e.preventDefault();
    var input = document.getElementById("gl-new"), text = input.value.trim();
    if (!text) return;
    input.value = "";
    send("POST", { items: text.split(/\s*[;\n]\s*/).filter(Boolean).map(function (t) { return { text: t }; }) });
    input.focus();
  });

  say("Loading…");
  refresh();
  setInterval(refresh, 6000);
  document.addEventListener("visibilitychange", refresh);
})();
