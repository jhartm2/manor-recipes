// Recipe editor.
//   /edit/?r=<path>              edit an existing recipe (loaded fresh from GitHub)
//   /edit/?new=1&space=<family>&section=<s>   create a new recipe in your family, optionally imported from a URL
//   /edit/?new=1&copy=<path>     new recipe in your family, copied from another family's recipe
//   /edit/?new=1#clip=<json>     new recipe pre-filled by the "Save to <site>" bookmarklet
// Only members of a family can edit or add its recipes (functions/api/recipe.js checks; this page explains).
(function () {
  var $ = function (s) { return document.querySelector(s); };
  var params = new URLSearchParams(location.search);
  var SECTIONS = JSON.parse($("#ed-sections").textContent);
  var state = { mode: params.get("new") ? "new" : "edit", path: params.get("r") || "", sha: null, front: {}, dirty: false, space: "" };
  var me = window.Kitchen ? Kitchen.me() : Promise.reject(new Error("no kitchen"));
  var status = $("#ed-status"), form = $("#ed-form"), saveBtn = $("#ed-save");
  var FIELDS = ["title", "subtitle", "category", "from", "serves", "source", "source_url", "image"];

  function say(msg, kind, html) {
    if (html) status.innerHTML = msg; else status.textContent = msg;
    status.className = "ed-status " + (kind || "");
  }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function slugify(s) { return String(s).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, ""); }
  function api(method, url, body) {
    return fetch(url, { method: method, credentials: "same-origin", headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error(d.error || "Something went wrong."); e.data = d; throw e; } return d; }); });
  }

  marked.use({ renderer: { html: function (t) { return esc(typeof t === "string" ? t : t.text); } } });
  function preview() { $("#ed-preview").innerHTML = marked.parse($("#ed-body").value || ""); }

  function split(md) {
    var m = md.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
    if (!m) return { front: {}, body: md };
    return { front: jsyaml.load(m[1]) || {}, body: m[2].replace(/^\n+/, "") };
  }
  function metaToText(meta) { return Object.keys(meta || {}).map(function (k) { return k + ": " + meta[k]; }).join("\n"); }
  function textToMeta(text) {
    var out = {}, bad = [];
    text.split("\n").forEach(function (line) {
      if (!line.trim()) return;
      var i = line.indexOf(":");
      if (i < 1) { bad.push(line.trim()); return; }
      out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    });
    return { meta: out, bad: bad };
  }

  function fill(front, body) {
    state.front = front;
    FIELDS.forEach(function (f) { $("#ed-" + f).value = front[f] != null ? front[f] : ""; });
    $("#ed-meta").value = metaToText(front.meta);
    $("#ed-tags").value = (front.tags || []).join(", ");
    $("#ed-body").value = body;
    preview(); updateSlug(); photo();
  }

  // ----- photo -----
  function photo() {
    var v = $("#ed-image").value.trim(), img = $("#ed-photo-img"), wrap = $("#ed-photo");
    if (v && (/^https?:\/\//i.test(v) || /^\/images\//.test(v))) { img.src = v; wrap.hidden = false; }
    else { img.removeAttribute("src"); wrap.hidden = true; }
  }
  $("#ed-photo-remove").addEventListener("click", function () { $("#ed-image").value = ""; state.dirty = true; photo(); });
  $("#ed-photo-img").addEventListener("error", function () { $("#ed-photo-note").textContent = "This photo couldn't be shown here, but it may still download when you save."; });
  $("#ed-photo-img").addEventListener("load", function () { $("#ed-photo-note").textContent = ""; });

  // ----- the "saved" pop-up -----
  function done(title, html, href) {
    var dlg = $("#ed-done");
    $("#ed-done-title").textContent = title;
    $("#ed-done-msg").innerHTML = html;
    $("#ed-done-view").href = href;
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
    $("#ed-done-view").focus();
  }
  $("#ed-done-close").addEventListener("click", function () { $("#ed-done").close(); });

  // ----- new-recipe helpers -----
  function sectionPrefix() { var s = $("#ed-section").value; return state.space + "/" + (s ? s + "/" : ""); }
  function updateSlug() {
    if (state.mode !== "new") return;
    var slug = slugify($("#ed-title").value);
    $("#ed-slug").textContent = slug ? location.host + "/" + sectionPrefix() + slug + "/" : "(type a title)";
  }
  function guessCategory(hint) {
    if (!hint) return "";
    var cats = Array.prototype.map.call(document.querySelectorAll("#ed-cats option"), function (o) { return o.value; });
    var words = hint.toLowerCase().split(/[,/&]| and /).map(function (w) { return w.trim().replace(/s$/, ""); }).filter(Boolean);
    for (var i = 0; i < words.length; i++)
      for (var j = 0; j < cats.length; j++)
        if (cats[j].toLowerCase().indexOf(words[i]) > -1) return cats[j];
    return "";
  }
  function applyDraft(draft) {
    var f = draft.front;
    var cat = guessCategory(f.category_hint); delete f.category_hint;
    if (cat) f.category = cat;
    f.tags = ["imported"];
    fill(f, draft.body);
    state.dirty = true;
    say("Imported. Check the details, pick a category, and save.", "ok");
  }
  function importUrl() {
    var url = $("#ed-url").value.trim();
    if (!url) return;
    $("#ed-import").disabled = true; say("Reading the recipe from that page…");
    api("POST", "/api/import", { url: url })
      .then(function (d) { applyDraft(d.draft); })
      .catch(function (e) {
        if (e.data && e.data.blocked)
          say(esc(e.message) + ' Open the recipe in your browser and use the <strong>' + esc($("#ed-bookmarklet").textContent) + '</strong> bookmark (below) instead.', "err", true);
        else say(e.message, "err");
      })
      .finally(function () { $("#ed-import").disabled = false; });
  }
  function fromClip() {
    var m = location.hash.match(/^#clip=(.*)$/);
    if (!m) return false;
    history.replaceState(null, "", location.pathname + location.search);
    var clip;
    try { clip = JSON.parse(decodeURIComponent(m[1])); } catch (e) { say("The bookmark sent something I couldn't read.", "err"); return true; }
    // rebuild a minimal page for the shared extractor
    var html = (clip.ld || []).map(function (s) { return '<script type="application/ld+json">' + s + "</script>"; }).join("") +
      '<meta property="og:site_name" content="' + esc(clip.site || "") + '">' +
      '<meta property="og:title" content="' + esc(clip.title || "") + '">' +
      '<meta property="og:image" content="' + esc(clip.image || "") + '">';
    import("/recipe-import.js").then(function (mod) {
      var draft = mod.extractRecipe(html, clip.url);
      if (!draft) { say("Couldn't find a recipe on that page. You can type or paste it in below.", "err"); $("#ed-source_url").value = clip.url || ""; return; }
      applyDraft(draft);
    });
    return true;
  }
  function setupNew() {
    say("Loading…");
    me.then(function (d) {
      var want = params.get("space");
      state.space = want && Kitchen.memberOf(d, want) ? want : d.current.slug;
      var fam = d.households.filter(function (h) { return h.slug === state.space; })[0];
      $("#ed-space-note").textContent = "in " + (fam ? fam.name : state.space);
      startNew();
    }).catch(function (e) { say(e.message, "err"); });
  }
  function startNew() {
    say("");
    document.body.classList.add("ed-new");
    var sel = $("#ed-section");
    var mine = SECTIONS.filter(function (s) { return s.space === state.space; });
    if (!mine.length) mine = [{ space: state.space, slug: "", title: "Recipes" }];   // a family's first recipe
    mine.forEach(function (s) { var o = document.createElement("option"); o.value = s.slug; o.textContent = s.title; sel.appendChild(o); });
    sel.value = mine.some(function (s) { return s.slug === params.get("section"); }) ? params.get("section") : "";
    $("#ed-heading").textContent = "New recipe";
    document.title = "New recipe";
    $("#ed-back").href = "/" + sectionPrefix();
    $("#ed-back").textContent = "← Back to recipes";
    $("#ed-save").textContent = "Create recipe";
    var bm = "(function(){var s=[].map.call(document.querySelectorAll('script[type=\"application/ld+json\"]'),function(e){return e.textContent});" +
      "function m(p){var e=document.querySelector('meta[property=\"'+p+'\"],meta[name=\"'+p+'\"]');return e?e.content:''}" +
      "window.open('" + location.origin + "/edit/?new=1#clip='+encodeURIComponent(JSON.stringify({url:location.href,site:m('og:site_name'),title:m('og:title'),image:m('og:image'),ld:s})))})()";
    $("#ed-bookmarklet").href = "javascript:" + bm;
    $("#ed-import").addEventListener("click", importUrl);
    $("#ed-url").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); importUrl(); } });
    sel.addEventListener("change", updateSlug);
    fill({ title: "", tags: [] }, "## Ingredients\n\n- \n\n## Method\n\n1. \n");
    form.hidden = false;
    if (params.get("copy")) copyFrom(params.get("copy"));
    else if (!fromClip()) $("#ed-url").focus();
  }
  // "Copy to my family": start from another family's recipe, crediting it, without its Kitchen Notes
  function copyFrom(path) {
    if (!/^[a-z0-9-]+\/([a-z0-9-]+\/)?[a-z0-9-]+$/.test(path)) return;
    say("Copying…");
    Promise.all([api("GET", "/api/recipe?r=" + encodeURIComponent(path)),
                 fetch("/spaces.json", { credentials: "same-origin" }).then(function (r) { return r.json(); }).catch(function () { return {}; })])
      .then(function (r) {
        var parts = split(r[0].content), f = parts.front, fam = r[1][path.split("/")[0]] || path.split("/")[0];
        delete f.added;
        if (!f.source && !f.source_url) { f.source = fam; f.source_url = location.origin + "/" + path + "/"; }
        var body = parts.body.replace(/\n## Kitchen Notes\n[\s\S]*?(?=\n## |$)/, "\n").trim() + "\n";
        fill(f, body);
        state.dirty = true;
        $("#ed-heading").textContent = "Copy " + (f.title || "recipe") + " to your family";
        say("This is your own copy of a recipe from " + fam + ". Change anything you like, then save.", "ok");
      })
      .catch(function (e) { say(e.message, "err"); });
  }

  function load() {
    if (!/^[a-z0-9-]+\/([a-z0-9-]+\/)?[a-z0-9-]+$/.test(state.path)) { say("No recipe was chosen. Open a recipe and click Edit.", "err"); return; }

    $("#ed-back").href = "/" + state.path + "/";
    say("Loading…");
    api("GET", "/api/recipe?r=" + encodeURIComponent(state.path))
      .then(function (d) {
        var parts = split(d.content);
        state.sha = d.sha;
        fill(parts.front, parts.body);
        document.title = "Edit: " + (parts.front.title || state.path);
        $("#ed-heading").textContent = "Edit " + (parts.front.title || "recipe");
        form.hidden = false; state.dirty = false;
        say("");
        checkOwner();
      })
      .catch(function (e) { say(e.message, "err"); });
  }

  function checkOwner() {
    me.then(function (d) {
      if (Kitchen.memberOf(d, state.path.split("/")[0])) return;
      saveBtn.disabled = true;
      say('This recipe belongs to another family, so you can\'t change it. <a href="/edit/?new=1&amp;copy=' + encodeURIComponent(state.path) +
          '">Copy it to your family</a> to make your own version.', "err", true);
    }).catch(function () {});
  }

  function build() {
    var front = JSON.parse(JSON.stringify(state.front));
    FIELDS.forEach(function (f) {
      var v = $("#ed-" + f).value.trim();
      if (v) front[f] = /^\d+$/.test(v) && f === "serves" ? Number(v) : v; else delete front[f];
    });
    if (front.source_url && !/^https?:\/\//i.test(front.source_url)) throw new Error("The source link should start with http:// or https://");
    if (front.image && !/^https?:\/\//i.test(front.image) && !/^\/images\/[a-z0-9\/-]+\.(jpg|png|webp|gif|avif)$/.test(front.image))
      throw new Error("The photo should be a web address starting with http:// or https://");
    var m = textToMeta($("#ed-meta").value);
    if (m.bad.length) throw new Error('Each detail needs a label and a value, like "Oven: 350°F". Check: ' + m.bad[0]);
    if (Object.keys(m.meta).length) front.meta = m.meta; else delete front.meta;
    var tags = $("#ed-tags").value.split(",").map(function (t) { return t.trim(); }).filter(Boolean);
    if (tags.length) front.tags = tags; else delete front.tags;
    if (!front.title) throw new Error("The recipe needs a title.");
    if (!front.category) throw new Error("Pick a category for the recipe, like Main Dishes or Salads.");
    if (state.mode === "new" && !front.added) front.added = new Date().toISOString().slice(0, 10);
    var yaml = jsyaml.dump(front, { lineWidth: -1, quotingType: '"', flowLevel: 1 });
    return "---\n" + yaml + "---\n\n" + $("#ed-body").value.replace(/\r\n?/g, "\n").trim() + "\n";
  }

  form.addEventListener("input", function (e) {
    state.dirty = true;
    if (e.target.id === "ed-body") preview();
    if (e.target.id === "ed-title") updateSlug();
    if (e.target.id === "ed-image") photo();
  });
  window.addEventListener("beforeunload", function (e) { if (state.dirty) { e.preventDefault(); e.returnValue = ""; } });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var content;
    try { content = build(); } catch (err) { say(err.message, "err"); return; }
    saveBtn.disabled = true; say("Saving…");
    var req = state.mode === "new"
      ? api("POST", "/api/recipe", { space: state.space, section: $("#ed-section").value, slug: slugify($("#ed-title").value), content: content, summary: $("#ed-summary").value })
      : api("PUT", "/api/recipe", { recipe: state.path, sha: state.sha, content: content, summary: $("#ed-summary").value });
    req.then(function (d) {
        if (d.sha) state.sha = d.sha;
        if (d.content) { var saved = split(d.content); content = d.content; $("#ed-image").value = saved.front.image || ""; photo(); }
        state.front = split(content).front; state.dirty = false;
        $("#ed-summary").value = "";
        var warn = d.photoWarning ? '<p class="ed-done-warn">' + esc(d.photoWarning) + "</p>" : "";
        if (state.mode === "new") {
          // from now on this page edits the recipe we just created
          state.mode = "edit"; state.path = d.recipe;
          document.body.classList.remove("ed-new");
          history.replaceState(null, "", "/edit/?r=" + encodeURIComponent(d.recipe));
          $("#ed-back").href = "/" + d.recipe + "/"; $("#ed-back").textContent = "← Back to the recipe";
          $("#ed-heading").textContent = "Edit " + state.front.title;
          $("#ed-save").textContent = "Save changes";
          say("Created.", "ok");
          done("Recipe created", "<p><strong>" + esc(state.front.title) + "</strong> will be live in about a minute at</p><p><a href=\"/" + esc(d.recipe) + "/\">" +
               esc(location.host + "/" + d.recipe + "/") + "</a></p>" + warn, "/" + d.recipe + "/");
        } else {
          say("Saved.", "ok");
          done("Changes saved", "<p>The recipe page will update in about a minute.</p>" + warn, "/" + state.path + "/");
        }
      })
      .catch(function (err) { say(err.message, "err"); })
      .finally(function () { saveBtn.disabled = false; });
  });

  $("#ed-tab-edit").addEventListener("click", function () { document.body.classList.remove("ed-show-preview"); });
  $("#ed-tab-preview").addEventListener("click", function () { preview(); document.body.classList.add("ed-show-preview"); });
  if (state.mode === "new") setupNew(); else load();
})();
