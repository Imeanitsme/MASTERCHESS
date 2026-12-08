/* ==========================================================================
   Army Draft — spec §5: drag a custom piece onto a standard piece type to
   swap every instance of it on that side, with a 39-point budget lockout.
   Classic <script>; needs themes.js + pieces.js.
   ========================================================================== */
(function (global) {
  "use strict";

  var P = global.Pieces;
  var Themes = global.Themes;
  var BUDGET = P.ARMY_BUDGET;

  function $(id) { return document.getElementById(id); }
  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  /** Standard reserve: how many of each type, and its baseline cost each. */
  var RESERVE = P.STANDARD_ARMY;

  var TYPE_ORDER = ["P", "N", "B", "R", "Q", "K"];
  var TYPE_NAME = {
    P: "Pawns", N: "Knights", B: "Bishops",
    R: "Rooks", Q: "Queen", K: "King",
  };

  /**
   * roster[side][TYPE] = custom piece id (or undefined for the standard piece).
   * Dragging a custom piece onto a type replaces EVERY instance of that type.
   */
  var roster = { w: {}, b: {} };
  var customById = {};
  var pieces = [];
  var dragId = null;

  function toast(msg) {
    var el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 2400);
  }

  /* -------------------------------------------------------- budget ---- */

  /**
   * Points for one side: every type costs count × each, unless swapped for a
   * custom piece — then it costs count × that piece's value (spec §5).
   */
  function sideBudget(side) {
    var total = 0;
    TYPE_ORDER.forEach(function (t) {
      var def = customById[roster[side][t]];
      var each = def ? P.value(def) : RESERVE[t].each;
      total += RESERVE[t].count * each;
    });
    return total;
  }

  function overBudget(side) { return sideBudget(side) > BUDGET; }

  function isOnline() { return $("draft-mode").value === "online"; }

  /**
   * Online matches assemble the army AFTER the opponent joins (in-game
   * popup), so the budget board is pointless there — hide it and relax the
   * Ready gating. Local matches keep the spec §5 replace-all budget flow.
   */
  function syncModeUI() {
    var on = isOnline();
    document.body.classList.toggle("draft-online", on);
    $("online-note").hidden = !on;
    renderBudget();
  }

  function renderBudget() {
    var w = sideBudget("w");
    var b = sideBudget("b");
    var wOver = w > BUDGET;
    var bOver = b > BUDGET;

    $("budget-w").textContent = w + " / " + BUDGET + " Pts";
    $("budget-b").textContent = b + " / " + BUDGET + " Pts";
    $("budget-w").classList.toggle("over", wOver);
    $("budget-b").classList.toggle("over", bOver);

    paintMeter($("meter-w"), w, wOver);
    paintMeter($("meter-b"), b, bOver);

    // spec §5: the Ready button is locked while either side is over budget
    var warn = $("budget-warn");
    var over = wOver || bOver;
    warn.hidden = !over;
    if (over) {
      var side = wOver ? "White" : "Black";
      var pts = wOver ? w : b;
      warn.textContent =
        "Army budget exceeded (" + side + " " + pts + " / " + BUDGET +
        " Pts). You must bench or swap pieces to balance your roster to " +
        BUDGET + " points or fewer.";
    }

    var ready = $("btn-ready");
    if (isOnline()) {
      ready.disabled = false;
      $("df-hint").textContent = "You'll assemble your army after your opponent joins.";
      return;
    }
    ready.disabled = over || (w === 0 && b === 0);
    $("df-hint").textContent = over
      ? "Locked — one side is over budget."
      : (w === 0 && b === 0
          ? "Drag a custom piece onto a piece type to begin."
          : "Both armies within budget.");
  }

  function paintMeter(fill, pts, over) {
    var pct = Math.min(100, (pts / BUDGET) * 100);
    fill.style.width = pct + "%";
    fill.classList.toggle("over", over);
    fill.classList.toggle("tight", !over && pts >= BUDGET * 0.9);
  }

  /* ---------------------------------------------------------- armies -- */

  function renderArmies() {
    ["w", "b"].forEach(function (side) {
      var ul = $("army-" + side);
      ul.innerHTML = "";
      TYPE_ORDER.forEach(function (t) {
        ul.appendChild(armyRow(side, t));
      });
    });
    renderBudget();
  }

  function armyRow(side, t) {
    var li = document.createElement("li");
    li.className = "army-row";
    li.dataset.side = side;
    li.dataset.type = t;

    var def = customById[roster[side][t]];
    var each = def ? P.value(def) : RESERVE[t].each;
    var count = RESERVE[t].count;
    var cost = count * each;
    var over = cost > RESERVE[t].count * RESERVE[t].each && overBudget(side);

    var sprite = document.createElement("span");
    sprite.className = "ar-sprite";
    if (def && def.icon) {
      var im = document.createElement("img");
      im.src = def.icon;
      im.alt = "";
      sprite.appendChild(im);
    } else {
      var si = document.createElement("img");
      si.src = Themes.pieceUrl(
        Themes.DEFAULT_PIECES,
        (side === "w" ? "w" : "b") + t.toLowerCase()
      );
      si.alt = "";
      sprite.appendChild(si);
    }

    var id = document.createElement("span");
    id.className = "ar-id";
    var nm = document.createElement("b");
    nm.className = "ar-name";
    nm.textContent = def ? def.name : TYPE_NAME[t];
    var sub = document.createElement("small");
    sub.className = "ar-sub";
    sub.textContent = def
      ? "replaces " + count + " " + TYPE_NAME[t].toLowerCase()
      : count + " × " + each + " pt" + (each === 1 ? "" : "s");
    id.appendChild(nm);
    id.appendChild(sub);

    var cnt = document.createElement("span");
    cnt.className = "ar-count";
    cnt.textContent = "×" + count;

    var costEl = document.createElement("span");
    costEl.className = "ar-cost" + (over ? " over" : "");
    costEl.textContent = cost + " pts";

    li.appendChild(sprite);
    li.appendChild(id);
    li.appendChild(cnt);
    li.appendChild(costEl);

    wireDropTarget(li, side, t);

    // clicking a swapped row benches the custom piece again
    if (def) {
      li.style.cursor = "pointer";
      li.title = "Click to bench " + def.name;
      li.onclick = function (e) {
        e.stopPropagation(); // must not also reach the armed tap-to-swap
        armedId = null;
        delete roster[side][t];
        renderArmies();
        toast("Benched " + def.name + " from the " + TYPE_NAME[t].toLowerCase());
      };
    }
    return li;
  }

  /* -------------------------------------------------- drag & drop ----- */

  function wireDropTarget(el, side, type) {
    el.addEventListener("dragover", function (e) {
      if (!dragId) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      el.classList.add("drop-over");
    });
    el.addEventListener("dragleave", function () {
      el.classList.remove("drop-over");
    });
    el.addEventListener("drop", function (e) {
      e.preventDefault();
      el.classList.remove("drop-over");
      var id = dragId || e.dataTransfer.getData("text/plain");
      if (!id || !customById[id]) return;
      if (type === "K") {
        // spec §5: the King is mandatory royal and carries 0 points
        toast("The King is mandatory royal — it cannot be swapped.");
        return;
      }
      roster[side][type] = id;
      renderArmies();
      var row = qs('.army-row[data-side="' + side + '"][data-type="' + type + '"]');
      if (row) {
        var c = qs(".ar-cost", row);
        if (c) { c.classList.add("bump"); setTimeout(function () { c.classList.remove("bump"); }, 320); }
      }
      toast(customById[id].name + " now replaces the " + TYPE_NAME[type].toLowerCase() +
            " on " + (side === "w" ? "White" : "Black"));
    });
  }

  function renderPool() {
    var box = $("pool");
    box.innerHTML = "";
    $("pool-empty").hidden = pieces.length > 0;

    pieces.forEach(function (def) {
      var el = document.createElement("div");
      el.className = "pool-piece";
      el.draggable = true;
      el.dataset.id = def.id;

      var icon = document.createElement("span");
      icon.className = "pp-icon";
      if (def.icon) {
        var im = document.createElement("img");
        im.src = def.icon;
        im.alt = "";
        icon.appendChild(im);
      } else {
        icon.textContent = (def.name || "?").charAt(0).toUpperCase();
      }

      var id = document.createElement("span");
      id.className = "pp-id";
      var nm = document.createElement("b");
      nm.className = "pp-name";
      nm.textContent = def.name;
      var mv = document.createElement("small");
      mv.className = "pp-move";
      mv.textContent = summarize(def);
      id.appendChild(nm);
      id.appendChild(mv);

      var val = document.createElement("span");
      val.className = "pp-val";
      val.textContent = P.value(def) + " pts";

      el.appendChild(icon);
      el.appendChild(id);
      el.appendChild(val);

      el.addEventListener("dragstart", function (e) {
        dragId = def.id;
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("text/plain", def.id);
        el.classList.add("dragging");
      });
      el.addEventListener("dragend", function () {
        dragId = null;
        el.classList.remove("dragging");
        qsa(".army-row").forEach(function (r) { r.classList.remove("drop-over"); });
      });

      // clicking a pool piece arms it for tap-to-swap (touch friendly)
      el.onclick = function () {
        toast('Now tap a piece type to swap it with "' + def.name + '"');
        armedId = def.id;
      };

      box.appendChild(el);
    });
  }

  var armedId = null;

  // tap-to-swap fallback: tap a pool piece, then tap a target row
  function wireArmed() {
    document.addEventListener("click", function (e) {
      if (!armedId) return;
      var row = e.target.closest ? e.target.closest(".army-row") : null;
      if (!row || !customById[armedId]) return;
      var type = row.dataset.type;
      if (type === "K") { toast("The King is mandatory royal — it cannot be swapped."); return; }
      roster[row.dataset.side][type] = armedId;
      armedId = null;
      renderArmies();
    });
  }

  function summarize(def) {
    var tl = def.timeline || [];
    if (!tl.length) return "No movement blocks";
    var names = [];
    for (var i = 0; i < tl.length; i++) {
      var a = null;
      var all = P.ACTIONS;
      for (var j = 0; j < all.length; j++) if (all[j].type === tl[i].type) a = all[j];
      names.push(a ? a.label : tl[i].type);
    }
    return names.join(" + ");
  }

  /* --------------------------------------------------------- launch --- */

  function resetAll() {
    roster = { w: {}, b: {} };
    renderArmies();
    toast("Armies reset to the standard reserve");
  }

  function launch() {
    var online = isOnline();
    if (!online && (overBudget("w") || overBudget("b"))) return;
    var chosen = [];
    if (online) {
      // the whole Workshop becomes the pool — armies are assembled in the
      // popup after the opponent joins (no replace-all roster step)
      pieces.forEach(function (pc) {
        if (pc && pc.id && chosen.indexOf(pc.id) < 0) chosen.push(pc.id);
      });
    } else {
      ["w", "b"].forEach(function (side) {
        TYPE_ORDER.forEach(function (t) {
          var id = roster[side][t];
          if (id && customById[id] && chosen.indexOf(id) < 0) chosen.push(id);
        });
      });
    }

    var defs = chosen.map(function (id) { return customById[id]; });

    // hand the match config to game.html through localStorage
    try {
      global.localStorage.setItem("chess.custommatch", JSON.stringify({
        customs: defs,
        roster: online ? null : roster,
        tc: $("draft-tc").value,
        ts: Date.now(),
      }));
    } catch (err) {
      toast("Could not save the match setup");
      return;
    }
    global.location.href =
      "game.html?mode=" + (online ? "online" : "local") +
      "&custom=1";
  }

  function wire() {
    qsa("[data-go]").forEach(function (b) {
      b.onclick = function () { global.location.href = b.dataset.go; };
    });
    $("btn-reset").onclick = resetAll;
    $("btn-ready").onclick = launch;
    $("draft-mode").onchange = syncModeUI;
    wireArmed();
  }

  function init() {
    pieces = P.list() || [];
    customById = {};
    pieces.forEach(function (d) { customById[d.id] = d; });
    wire();
    renderPool();
    renderArmies();
    syncModeUI(); // online hides the budget board (assembly happens in-game)
    if (global.lucide) global.lucide.createIcons();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
