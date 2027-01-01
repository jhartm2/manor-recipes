// Shared kitchen helpers on every page: the API wrapper, the recipe index, favorites, the
// grocery-count badge, and the recipe-page buttons (Favorite, Grocery list, Plan it).
// Favorites, the grocery list and the meal plan live in D1 through /api/*; see db/schema.sql.
(function () {
  "use strict";
  var K = (window.Kitchen = {});

  K.api = function (method, path, body) {
    return fetch(path, {
      method: method, credentials: "same-origin", cache: "no-store",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error(d.error || (r.status === 401 ? "Please sign in again (reload the page)." : "Something went wrong."));
        return d;
      });
    });
  };

  var indexP = null;
  K.index = function () {
    if (!indexP) indexP = fetch("/recipes.json", { credentials: "same-origin" }).then(function (r) { return r.json(); })
      .then(function (list) { var by = {}; list.forEach(function (r) { by[r.p] = r; }); return { list: list, by: by }; });
    return indexP;
  };

  var favP = null;
  K.favorites = function (fresh) {
    if (!favP || fresh) favP = K.api("GET", "/api/favorites").catch(function () { return { mine: [], all: {}, failed: true }; });
    return favP;
  };

  K.el = function (tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "text") e.textContent = attrs[k];
      else if (k === "class") e.className = attrs[k];
      else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) e.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.append(c); });
    return e;
  };
  var el = K.el;

  var toastTimer;
  K.toast = function (msg, link) {
    var t = document.querySelector(".k-toast");
    if (!t) { t = el("div", { class: "k-toast", role: "status" }); document.body.append(t); }
    t.textContent = msg;
    if (link) { t.append(" "); t.append(el("a", { href: link.href, text: link.text })); }
    t.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("on"); }, 4200);
  };

  K.names = function (list) {
    if (list.length <= 2) return list.join(" and ");
    return list.slice(0, -1).join(", ") + " and " + list[list.length - 1];
  };

  K.isoDay = function (d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  };
  K.dayLabel = function (iso, opts) {
    return new Date(iso + "T12:00:00").toLocaleDateString("en-US", opts || { weekday: "long", month: "short", day: "numeric" });
  };

  // ---- grocery badge in the header ----
  K.setGroceryCount = function (n) {
    document.querySelectorAll(".gl-count").forEach(function (b) { b.textContent = n; b.hidden = !n; });
  };
  var meP = null;
  K.me = function (fresh) {
    if (!meP || fresh) meP = K.api("GET", "/api/household");
    return meP;
  };
  K.memberOf = function (d, slug) { return d.households.some(function (h) { return h.slug === slug; }); };
  K.showMe = function (d) {
    K.setGroceryCount(d.open);
    // your family's recipes, first in the header
    document.querySelectorAll("header.site nav.sections").forEach(function (nav) {
      nav.textContent = "";
      nav.append(el("a", { href: "/" + d.current.slug + "/", text: d.current.name }));
    });
    // only a recipe's own family edits it; everyone else can copy it into their family
    var recipe = document.querySelector("main.recipe[data-space]");
    if (recipe) {
      var mine = K.memberOf(d, recipe.dataset.space);
      document.querySelectorAll(".edit-btn").forEach(function (b) { b.hidden = !mine; });
      document.querySelectorAll(".copy-btn").forEach(function (b) { b.hidden = mine; });
    }
    var home = document.querySelector("main.home[data-space]");
    if (home && K.memberOf(d, home.dataset.space)) document.querySelectorAll(".new-recipe").forEach(function (b) { b.hidden = false; });
    var many = d.households.length > 1;
    document.querySelectorAll(".acct-name").forEach(function (s) {
      s.textContent = d.me.name + (many ? " · " + d.current.name : "");
    });
    document.querySelectorAll(".acct-link").forEach(function (a) { a.title = "Signed in as " + d.me.email + " · " + d.current.name; });
    if (!d.me.named && !document.querySelector("main.account") && !document.querySelector(".k-welcome")) {
      var bar = el("div", { class: "k-welcome" }, [el("div", { class: "wrap" }, [
        document.createTextNode("Welcome to " + (document.body.dataset.site || "the recipe site") + "! You're in " + d.current.name + ". "),
        el("a", { href: "/account/", text: "Pick the name everyone will see" })])]);
      var head = document.querySelector("header.site");
      if (head) head.after(bar);
    }
  };
  K.refreshGroceryCount = function () {
    return K.me(true).then(K.showMe).catch(function () {});
  };

  // Things most kitchens already have: offered on the picker but left unticked.
  var STAPLE = /^(salt|kosher salt|sea salt|table salt|pepper|black pepper|salt and pepper|salt & pepper|water|ice|cooking spray|nonstick spray|oil|vegetable oil|neutral oil|canola oil|olive oil|sugar|flour|all-purpose flour|baking soda|baking powder)$/;

  // Ask which ingredients to put on the list. groups: [{ title, path, lines: [text] }]
  K.pickIngredients = function (groups, heading) {
    return new Promise(function (resolve) {
      var dlg = el("dialog", { class: "ed-dialog kd kd-pick" });
      var form = el("form", { method: "dialog", class: "kd-form" });
      var boxes = [];
      form.append(el("h2", { text: heading || "Add to the grocery list" }),
        el("p", { class: "kd-help", text: "Untick anything you already have. Pantry staples start unticked." }));
      var list = el("div", { class: "kd-list" });
      groups.forEach(function (g) {
        if (groups.length > 1) list.append(el("h3", { text: g.title }));
        g.lines.forEach(function (line) {
          var key = window.GroceryLib ? GroceryLib.parseLine(line).key : line.toLowerCase();
          var box = el("input", { type: "checkbox" });
          box.checked = !STAPLE.test(key) && !/^(water|ice)\b/.test(key) && !/\bwater$/.test(key);
          boxes.push({ box: box, item: { text: line, recipe_path: g.path, recipe_title: g.title } });
          list.append(el("label", { class: "kd-row" }, [box, el("span", { text: line })]));
        });
      });
      var count = el("button", { class: "btn", value: "add" });
      var sync = function () {
        var n = boxes.filter(function (b) { return b.box.checked; }).length;
        count.textContent = n ? "Add " + n + " item" + (n === 1 ? "" : "s") : "Nothing ticked";
        count.disabled = !n;
      };
      list.addEventListener("change", sync);
      var all = el("button", { type: "button", class: "linkish", text: "Tick all", onclick: function () { boxes.forEach(function (b) { b.box.checked = true; }); sync(); } });
      var none = el("button", { type: "button", class: "linkish", text: "Untick all", onclick: function () { boxes.forEach(function (b) { b.box.checked = false; }); sync(); } });
      form.append(el("p", { class: "kd-tools" }, [all, document.createTextNode(" · "), none]), list,
        el("div", { class: "ed-dialog-actions" }, [count, el("button", { class: "btn btn-ghost", value: "cancel", text: "Cancel" })]));
      sync();
      dlg.append(form);
      document.body.append(dlg);
      dlg.addEventListener("close", function () {
        var picked = dlg.returnValue === "add" ? boxes.filter(function (b) { return b.box.checked; }).map(function (b) { return b.item; }) : null;
        dlg.remove();
        resolve(picked);
      });
      dlg.showModal();
    });
  };

  K.addToList = function (items) {
    if (!items || !items.length) return Promise.resolve(null);
    var chunks = [];
    for (var i = 0; i < items.length; i += 150) chunks.push(items.slice(i, i + 150));
    return chunks.reduce(function (p, c) { return p.then(function () { return K.api("POST", "/api/grocery", { items: c }); }); }, Promise.resolve())
      .then(function (d) {
        K.setGroceryCount(d.items.filter(function (i) { return !i.checked; }).length);
        K.toast("Added " + items.length + " item" + (items.length === 1 ? "" : "s") + " to the grocery list.", { href: "/grocery/", text: "Open the list" });
        return d;
      })
      .catch(function (e) { K.toast(e.message); });
  };

  // ---- recipe page ----
  function recipePage(main) {
    var path = main.dataset.path, title = main.dataset.title;

    // favorites
    var btn = document.querySelector(".fav-btn"), by = document.querySelector(".fav-by");
    function showFav(d) {
      var on = d.mine.indexOf(path) > -1, who = (d.all[path] || []);
      btn.setAttribute("aria-pressed", String(on));
      btn.title = on ? "Remove from your favorites" : "Add to your favorites";
      by.hidden = !who.length;
      by.textContent = who.length ? "♥ A favorite of " + K.names(who) : "";
    }
    if (btn) K.favorites().then(function (d) {
      if (d.failed) return;
      btn.hidden = false;
      showFav(d);
      btn.addEventListener("click", function () {
        var on = btn.getAttribute("aria-pressed") !== "true";
        btn.disabled = true;
        K.api("POST", "/api/favorites", { path: path, on: on }).then(function () { return K.favorites(true); })
          .then(function (d2) { showFav(d2); K.toast(on ? "Saved to your favorites." : "Removed from your favorites."); })
          .catch(function (e) { K.toast(e.message); })
          .finally(function () { btn.disabled = false; });
      });
    });

    // grocery list: the ingredient lines exactly as shown (so a scaled recipe adds scaled amounts)
    var add = document.getElementById("add-to-list");
    if (add) add.addEventListener("click", function () {
      var lines = Array.prototype.map.call(document.querySelectorAll(".ingredients li"), function (li) {
        return li.textContent.replace(/\s+/g, " ").trim();
      }).filter(Boolean);
      var scaled = document.querySelector(".scale-note:not([hidden]) b");
      K.pickIngredients([{ title: title, path: path, lines: lines }],
        "Add " + title + (scaled ? " (" + scaled.textContent + ")" : "") + " to the grocery list").then(K.addToList);
    });

    // plan it
    var plan = document.getElementById("plan-it");
    if (plan) plan.addEventListener("click", function () { planDialog(path, title, main.dataset.base); });
  }

  function planDialog(path, title, base) {
    var dlg = el("dialog", { class: "ed-dialog kd" });
    var form = el("form", { method: "dialog", class: "kd-form" });
    var days = el("div", { class: "kd-days" });
    var chosen = null;
    var today = new Date();
    for (var i = 0; i < 14; i++) {
      var d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i), iso = K.isoDay(d);
      var b = el("button", { type: "button", class: "chip", "aria-pressed": "false", "data-day": iso,
        text: i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) });
      days.append(b);
    }
    days.addEventListener("click", function (e) {
      var b = e.target.closest("[data-day]");
      if (!b) return;
      chosen = b.dataset.day;
      days.querySelectorAll("[data-day]").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      go.disabled = false;
    });
    var serv = null;
    if (base) {
      var cur = document.querySelector(".scaler input");
      serv = el("input", { type: "number", min: "1", max: "500", value: (cur && cur.value) || base, inputmode: "numeric", "aria-label": "Servings" });
    }
    var go = el("button", { class: "btn", value: "add", text: "Add to the plan", disabled: true });
    form.append(el("h2", { text: "Plan " + title }), el("p", { class: "kd-help", text: "Which day?" }), days,
      serv ? el("label", { class: "kd-serv" }, [document.createTextNode("Servings "), serv]) : null,
      el("div", { class: "ed-dialog-actions" }, [go, el("button", { class: "btn btn-ghost", value: "cancel", text: "Cancel" })]));
    dlg.append(form);
    document.body.append(dlg);
    dlg.addEventListener("close", function () {
      if (dlg.returnValue === "add" && chosen) {
        K.api("POST", "/api/plan", { day: chosen, path: path, title: title, servings: serv ? Number(serv.value) || null : null })
          .then(function () { K.toast("On the plan for " + K.dayLabel(chosen) + ".", { href: "/plan/?week=" + chosen, text: "See the plan" }); })
          .catch(function (e) { K.toast(e.message); });
      }
      dlg.remove();
    });
    dlg.showModal();
  }
  K.planDialog = planDialog;

  // ---- home page: your favorites ----
  function homeFavorites() {
    var head = document.querySelector("main.home .home-head");
    if (!head || location.pathname !== "/") return;
    Promise.all([K.favorites(), K.index()]).then(function (r) {
      var mine = r[0].mine.map(function (p) { return r[1].by[p]; }).filter(Boolean);
      if (!mine.length) return;
      var row = el("div", { class: "fav-strip" });
      mine.slice(0, 12).forEach(function (m) {
        row.append(el("a", { class: "fav-card", href: "/" + m.p + "/" }, [
          m.img ? el("img", { src: m.img, alt: "", loading: "lazy" }) : el("span", { class: "fav-noimg", text: "♥" }),
          el("strong", { text: m.t })]));
      });
      var sec = el("section", { class: "cat favs" }, [
        el("h2", {}, [document.createTextNode("Your favorites "), el("a", { href: "/browse/?fav=1", text: "See all" })]), row]);
      head.after(sec);
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    var main = document.querySelector("main.recipe");
    if (main) recipePage(main);
    homeFavorites();
    if (!document.querySelector("main.account")) K.me().then(K.showMe).catch(function () {});
  });
})();
