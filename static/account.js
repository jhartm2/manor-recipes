// Account page: your name, your households (switch, start one, leave), and the current
// household's members and invites. Everything goes through /api/household.
(function () {
  "use strict";
  var K = window.Kitchen, el = K.el;
  var status = document.querySelector(".ac-status"), d = null;
  function $(s) { return document.querySelector(s); }
  function say(msg, err) { status.textContent = msg || ""; status.classList.toggle("err", !!err); }

  function act(body, done) {
    say("Saving…");
    return K.api("POST", "/api/household", body).then(function (r) { d = r; draw(); say(done || "Saved."); return r; })
      .catch(function (e) { say(e.message, true); });
  }

  function draw() {
    K.showMe(d);
    var cur = d.current, owner = cur.role === "owner";
    var nameIn = $("#ac-name input");
    if (document.activeElement !== nameIn) nameIn.value = d.me.named ? d.me.name : "";
    nameIn.placeholder = d.me.name;
    $("#ac-email").textContent = "Signed in as " + d.me.email + ".";

    var hl = $("#ac-households"); hl.textContent = "";
    d.households.forEach(function (h) {
      var isCur = h.id === cur.id;
      hl.append(el("li", { class: isCur ? "is-cur" : "" }, [
        el("div", {}, [el("strong", { text: h.name }), el("small", { text: (h.role === "owner" ? "Owner" : "Member") + " · " + h.size + (h.size === 1 ? " person" : " people") + (isCur ? " · you're working here" : "") })]),
        el("div", { class: "ac-acts" }, [
          isCur ? null : el("button", { type: "button", class: "btn btn-ghost", "data-switch": h.id, text: "Switch" }),
          d.households.length > 1 ? el("button", { type: "button", class: "linkish", "data-leave": h.id, "data-name": h.name, text: "Leave" }) : null])]));
    });

    $("#ac-hh-title").textContent = cur.name;
    var rn = $("#ac-rename"); rn.hidden = !owner;
    if (document.activeElement !== rn.querySelector("input")) rn.querySelector("input").value = cur.name;

    var ml = $("#ac-members"); ml.textContent = "";
    cur.members.forEach(function (m) {
      var me = m.email === d.me.email;
      ml.append(el("li", {}, [
        el("div", {}, [el("strong", { text: (m.name || m.email) + (me ? " (you)" : "") }), el("small", { text: m.email + " · " + (m.role === "owner" ? "Owner" : "Member") + (m.last_seen ? "" : " · hasn't signed in yet") })]),
        owner && !me ? el("div", { class: "ac-acts" }, [
          el("button", { type: "button", class: "linkish", "data-role": m.role === "owner" ? "member" : "owner", "data-email": m.email, text: m.role === "owner" ? "Make member" : "Make owner" }),
          el("button", { type: "button", class: "linkish", "data-remove": m.email, "data-name": m.name || m.email, text: "Remove" })]) : null]));
    });

    var il = $("#ac-invites"); il.textContent = "";
    if (cur.invites.length) il.append(el("li", { class: "ac-sub", text: "Waiting to sign in for the first time" }));
    cur.invites.forEach(function (i) {
      il.append(el("li", {}, [
        el("div", {}, [el("strong", { text: i.email }), el("small", { text: "Invited by " + i.invited_by })]),
        el("div", { class: "ac-acts" }, [el("button", { type: "button", class: "linkish", "data-uninvite": i.email, text: "Cancel invite" })])]));
    });
  }

  $("#ac-name").addEventListener("submit", function (e) { e.preventDefault(); act({ action: "name", name: $("#ac-name input").value }, "Name saved."); });
  $("#ac-create").addEventListener("submit", function (e) {
    e.preventDefault();
    var input = $("#ac-create input");
    act({ action: "create", name: input.value }, "Household created. You're working in it now.").then(function (r) { if (r) { input.value = ""; $(".ac-new").open = false; } });
  });
  $("#ac-rename").addEventListener("submit", function (e) { e.preventDefault(); act({ action: "rename", name: $("#ac-rename input").value }, "Renamed."); });
  $("#ac-invite").addEventListener("submit", function (e) {
    e.preventDefault();
    var input = $("#ac-invite input"), email = input.value.trim();
    act({ action: "invite", email: email }, "Invited " + email + ". Tell them to sign in at " + location.host + ".").then(function (r) { if (r) input.value = ""; });
  });
  document.querySelector("main.account").addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.switch) act({ action: "switch", id: +b.dataset.switch }, "Switched. The grocery list and meal plan are this household's now.");
    else if (b.dataset.leave && confirm("Leave " + b.dataset.name + "? If you're the last one in it, its grocery list and meal plan are deleted."))
      act({ action: "leave", id: +b.dataset.leave }, "You left " + b.dataset.name + ".");
    else if (b.dataset.remove && confirm("Take " + b.dataset.name + " out of " + d.current.name + "?"))
      act({ action: "remove", email: b.dataset.remove }, "Removed.");
    else if (b.dataset.role) act({ action: "role", email: b.dataset.email, role: b.dataset.role });
    else if (b.dataset.uninvite) act({ action: "uninvite", email: b.dataset.uninvite }, "Invite cancelled.");
  });

  document.querySelectorAll(".site-host").forEach(function (s) { s.textContent = location.host; });
  say("Loading…");
  K.me().then(function (r) { d = r; draw(); say(""); }).catch(function (e) { say(e.message, true); });
})();
