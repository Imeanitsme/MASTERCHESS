/* ==========================================================================
   Piece Workshop — Construction Lobby (spec §2), Stage 1 identity (§3.1),
   Stage 2 Scratch-style script editor + playable test arena (§3.2).
   Classic <script>; needs pieces.js, themes.js and chess.js.
   ========================================================================== */
(function (global) {
  "use strict";

  var P = global.Pieces;
  var FILES = "abcdefgh";

  function $(id) { return document.getElementById(id); }
  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  var state = {
    pieces: [],
    selectedId: null,
    draft: null, // piece being edited (Stage 1 -> Stage 2)
    iconData: "",
    menuOpen: null,
    trigger: "on_select_move", // which script is open in Stage 2
    dirty: false, // unsaved Stage 2 edits — guard against silent discard
  };

  function toast(msg) {
    var el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 2400);
  }

  function copyText(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { done(true); },
        function () { done(fallbackCopy(text)); }
      );
    } else {
      done(fallbackCopy(text));
    }
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  function closeImport() {
    $("import-overlay").hidden = true;
  }

  function selected() {
    for (var i = 0; i < state.pieces.length; i++) {
      if (state.pieces[i].id === state.selectedId) return state.pieces[i];
    }
    return null;
  }

  /* ================================================== registry bar ===== */

  function renderRegistry() {
    var box = $("registry");
    closeMenu();
    qsa(".chip", box).forEach(function (n) { n.remove(); });
    $("registry-empty").hidden = state.pieces.length > 0;

    state.pieces.forEach(function (pc) {
      var chip = document.createElement("button");
      chip.className = "chip" + (pc.id === state.selectedId ? " on" : "");
      chip.setAttribute("role", "listitem");
      chip.dataset.id = pc.id;

      var imgWrap = document.createElement("span");
      imgWrap.className = "chip-img";
      if (pc.icon) {
        var im = document.createElement("img");
        im.src = pc.icon;
        im.alt = "";
        imgWrap.appendChild(im);
      } else {
        imgWrap.textContent = (pc.name || "?").charAt(0).toUpperCase();
      }

      var name = document.createElement("span");
      name.textContent = pc.name;

      chip.appendChild(imgWrap);
      chip.appendChild(name);

      if (pc.imported) {
        var tag = document.createElement("span");
        tag.className = "chip-imported";
        tag.textContent = "IMPORTED";
        chip.appendChild(tag);
      }

      var val = document.createElement("span");
      val.className = "chip-val";
      val.textContent = P.value(pc) + " pts";
      chip.appendChild(val);

      chip.onclick = function (e) {
        e.stopPropagation();
        if (state.menuOpen === pc.id) { closeMenu(); return; }
        openMenu(chip, pc);
      };

      box.appendChild(chip);
    });
  }

  function closeMenu() {
    qsa(".chip-menu").forEach(function (n) { n.remove(); });
    state.menuOpen = null;
  }

  function openMenu(chip, pc) {
    closeMenu();
    // select() re-renders the registry (which detaches `chip`), so re-query
    // the fresh node before attaching the menu to it
    select(pc.id);
    state.menuOpen = pc.id;
    var host = qs('.chip[data-id="' + pc.id + '"]');
    if (!host) return;

    var menu = document.createElement("div");
    menu.className = "chip-menu";

    var edit = document.createElement("button");
    edit.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
    edit.appendChild(document.createTextNode("Edit"));
    edit.onclick = function (e) {
      e.stopPropagation();
      closeMenu();
      startStage2(pc);
    };

    var del = document.createElement("button");
    del.className = "danger";
    del.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>';
    del.appendChild(document.createTextNode("Delete"));
    del.onclick = function (e) {
      e.stopPropagation();
      closeMenu();
      confirmDelete(pc);
    };

    menu.appendChild(edit);
    menu.appendChild(del);
    host.appendChild(menu);
  }

  document.addEventListener("click", function () { closeMenu(); });

  /* ================================================ inspection ======== */

  function select(id) {
    state.selectedId = id;
    renderRegistry();
    renderInspect();
  }

  function triggerBlockCount(pc) {
    var n = 0;
    var t = pc.triggers || {};
    for (var k in t) if (Array.isArray(t[k])) n += t[k].length;
    return n;
  }

  function renderInspect() {
    var pc = selected();
    var img = $("inspect-img");
    var fb = $("inspect-fallback");
    var hasIcon = !!(pc && pc.icon);

    img.hidden = !hasIcon;
    fb.hidden = hasIcon;
    if (hasIcon) img.src = pc.icon;

    $("btn-edit").disabled = !pc;
    $("btn-share").disabled = !pc;
    $("btn-delete").disabled = !pc;

    if (!pc) {
      $("ic-name").textContent = "Nothing selected";
      $("ic-author").textContent = "—";
      $("ic-value").textContent = "0";
      $("ic-move").textContent = "—";
      $("ic-royal").textContent = "No";
      $("ic-blocks").textContent = "0";
      $("ic-created").textContent = "—";
      $("ic-origin").textContent = "Local";
      $("ic-breakdown").hidden = true;
      $("tilt-hint").textContent = "Move your pointer to tilt the preview";
      return;
    }

    var bd = P.breakdown(pc);
    $("ic-name").textContent = pc.name;
    $("ic-author").textContent = pc.author ? "by " + pc.author : "Local author";
    $("ic-value").textContent = String(bd.total);
    $("ic-move").textContent = summarize(pc);
    $("ic-royal").textContent = pc.royalty ? "Yes — royal" : "No";
    $("ic-blocks").textContent =
      String(pc.timeline.length + pc.conditions.length + triggerBlockCount(pc));
    $("ic-created").textContent = new Date(pc.created).toLocaleDateString();
    $("ic-origin").textContent = pc.imported ? "Imported" : "Local";
    $("tilt-hint").textContent = "Move your pointer to tilt " + pc.name;

    // icon chip in the card
    var ic = $("ic-icon");
    ic.innerHTML = "";
    if (pc.icon) {
      var i2 = document.createElement("img");
      i2.src = pc.icon;
      i2.alt = "";
      ic.appendChild(i2);
    } else {
      ic.textContent = (pc.name || "?").charAt(0).toUpperCase();
    }

    // valuation breakdown (spec §4)
    var list = $("ic-breakdown-list");
    list.innerHTML = "";
    bd.parts.forEach(function (part) {
      var li = document.createElement("li");
      if (part.kind === "condition") li.className = "cond";
      var a = document.createElement("span");
      a.textContent = part.label;
      var b = document.createElement("span");
      b.textContent = (part.value > 0 ? "+" : "") + part.value;
      li.appendChild(a);
      li.appendChild(b);
      list.appendChild(li);
    });

    var liBase = document.createElement("li");
    liBase.innerHTML = "<span>Base cost</span><span>+" + bd.base + "</span>";
    list.appendChild(liBase);

    $("ic-total").textContent = String(bd.total);
    $("ic-breakdown").hidden = false;
  }

  function summarize(pc) {
    var parts = [];
    if (pc.timeline.length) {
      parts.push(pc.timeline.map(function (b) { return labelFor(b.type); }).join(" + "));
    }
    var eff = [];
    var t = pc.triggers || {};
    for (var k in t) {
      if (Array.isArray(t[k])) {
        t[k].forEach(function (b) { eff.push(labelFor(b.type)); });
      }
    }
    if (eff.length) parts.push(eff.join(", "));
    return parts.join(" · ") || "No movement blocks";
  }

  /* ================================================== tilt effect ===== */

  (function wireTilt() {
    var box = $("stagebox");
    var tilt = $("tilt");
    var reduced = global.matchMedia &&
      global.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    box.addEventListener("pointermove", function (e) {
      var r = tilt.getBoundingClientRect();
      var px = (e.clientX - r.left) / r.width - 0.5;
      var py = (e.clientY - r.top) / r.height - 0.5;
      tilt.style.transform =
        "rotateY(" + (px * 20).toFixed(2) + "deg) rotateX(" + (-py * 20).toFixed(2) + "deg)";
    });
    box.addEventListener("pointerleave", function () {
      tilt.style.transform = "rotateY(0deg) rotateX(0deg)";
    });
  })();

  /* =================================================== stage 1 ======== */

  function openStage1() {
    state.draft = null;
    state.iconData = "";
    $("piece-name").value = "";
    $("piece-royalty").checked = false;
    $("piece-value").value = "Auto-Calculated";
    $("drop-preview").hidden = true;
    $("drop-inner").hidden = false;
    $("drop-err").hidden = true;
    $("stage1-confirm").disabled = true;
    $("stage1-overlay").hidden = false;
    setTimeout(function () { $("piece-name").focus(); }, 60);
  }

  function closeStage1() { $("stage1-overlay").hidden = true; }

  function stage1Valid() {
    return $("piece-name").value.trim().length > 0 && !!state.iconData;
  }

  function syncStage1() {
    $("stage1-confirm").disabled = !stage1Valid();
  }

  function readFile(file) {
    if (!file) return;
    if (!/image\/(png|svg\+xml)/.test(file.type)) {
      $("drop-err").textContent = "Only transparent PNG or SVG files are accepted.";
      $("drop-err").hidden = false;
      return;
    }
    var fr = new FileReader();
    fr.onload = function () {
      var url = fr.result;
      // spec §6.3c — sprites must fit 256×256; larger uploads are scaled
      // down (aspect preserved) instead of rejected.
      var probe = new Image();
      probe.onload = function () {
        var w = probe.width, h = probe.height;
        if (w > P.MAX_ICON_PX || h > P.MAX_ICON_PX) {
          var scale = Math.min(P.MAX_ICON_PX / w, P.MAX_ICON_PX / h);
          var cw = Math.max(1, Math.round(w * scale));
          var ch = Math.max(1, Math.round(h * scale));
          try {
            var cv = document.createElement("canvas");
            cv.width = cw;
            cv.height = ch;
            var ctx = cv.getContext("2d");
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(probe, 0, 0, cw, ch);
            url = cv.toDataURL("image/png"); // ≤256×256 → within the sprite budget
            toast("Sprite scaled down to " + cw + "×" + ch);
          } catch (e) {
            $("drop-err").textContent =
              "Sprite is " + w + "×" + h + " and could not be scaled down.";
            $("drop-err").hidden = false;
            state.iconData = "";
            syncStage1();
            return;
          }
        }
        $("drop-err").hidden = true;
        state.iconData = url;
        $("drop-preview").src = url;
        $("drop-preview").hidden = false;
        $("drop-inner").hidden = true;
        syncStage1();
      };
      probe.onerror = function () {
        // SVGs without intrinsic size still load as data URLs — accept them
        $("drop-err").hidden = true;
        state.iconData = url;
        $("drop-preview").src = url;
        $("drop-preview").hidden = false;
        $("drop-inner").hidden = true;
        syncStage1();
      };
      probe.src = url;
    };
    fr.readAsDataURL(file);
  }

  /* =================================================== stage 2 ======== */

  // hat / tab copy per trigger (Scratch-style event hats)
  var HATS = {
    on_select_move: { tab: "Move", hat: "when selected — can move", cls: "blue" },
    on_move_execute: { tab: "On move", hat: "when this piece moves", cls: "green" },
    on_capture: { tab: "Capture", hat: "when this piece captures", cls: "red" },
    on_turn_start: { tab: "Turn start", hat: "at the start of my turn", cls: "orange" },
    on_turn_end: { tab: "Turn end", hat: "at the end of my turn", cls: "orange" },
    on_destroyed: { tab: "Destroyed", hat: "when this piece is destroyed", cls: "purple" },
  };

  function startStage2(pc) {
    state.draft = pc ? P.normalize(pc) : P.blank($("piece-name").value.trim() || "New Piece");
    if (!pc) {
      state.draft.icon = state.iconData;
      state.draft.royalty = $("piece-royalty").checked;
    }
    state.trigger = "on_select_move";
    state.dirty = false;
    closeStage1();

    $("ed-name").textContent = state.draft.name;
    $("ed-tag").textContent = state.draft.imported ? "Imported · Stage 2" : "Stage 2 — Scripts";
    $("ed-piece").src = state.draft.icon || "";

    buildBoard();
    buildPalette();
    renderScript();
    renderOverlay();
    syncEditorValue();
    setMode(arena.mode); // re-inits the arena against the new draft

    $("editor").hidden = false;
  }

  function closeEditor() {
    // unsaved script edits would vanish silently — ask first
    if (state.dirty) {
      $("confirm-title").textContent = "Leave without saving?";
      $("confirm-text").textContent = "Your script edits will be lost.";
      $("confirm-overlay").hidden = false;
      $("confirm-no").onclick = function () { $("confirm-overlay").hidden = true; };
      $("confirm-yes").onclick = function () {
        $("confirm-overlay").hidden = true;
        state.dirty = false;
        closeEditor();
      };
      return;
    }
    $("editor").hidden = true;
    state.draft = null;
    arena.game = null;
    clearTimeout(arena._rb);
    reload();
  }

  function buildBoard() {
    var sq = $("ed-sq");
    sq.innerHTML = "";
    for (var r = 0; r < 8; r++) {
      for (var c = 0; c < 8; c++) {
        var i = document.createElement("i");
        i.className = (r + c) % 2 === 0 ? "l" : "d";
        sq.appendChild(i);
      }
    }
  }

  /* ---------------------------------------------- scratch palette ----- */

  function targetOf(type) {
    if (P.EFFECT_PRICES[type] != null) return "effect";
    if (P.CONDITION_PRICES[type] != null) return "condition";
    return "timeline";
  }

  function costOf(b) {
    var t = targetOf(b.type);
    if (t === "effect") return P.EFFECT_PRICES[b.type] || 0;
    if (t === "condition") return P.CONDITION_PRICES[b.type] || 0;
    return P.blockValue(b);
  }

  function palItem(type, label, price, cls) {
    var b = document.createElement("button");
    b.className = "pal-item" + (cls ? " " + cls : "");
    b.dataset.type = type;
    b.innerHTML = "<span></span><b></b>";
    b.children[0].textContent = label;
    b.children[1].textContent = price;
    b.addEventListener("pointerdown", function (e) {
      if (e.button !== 0) return;
      beginDrag(e, { kind: "new", type: type });
    });
    b.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        appendActive(type);
      }
    });
    return b;
  }

  function buildPalette() {
    var isMove = state.trigger === "on_select_move";
    var hMove = $("pal-h-move"), gMove = $("pal-move");
    var hSpec = $("pal-h-special"), gSpec = $("pal-special");
    var hEff = $("pal-h-effects"), gEff = $("pal-effects");
    var hCond = $("pal-h-cond"), gCond = $("pal-conditions");
    gMove.innerHTML = "";
    gSpec.innerHTML = "";
    gEff.innerHTML = "";
    gCond.innerHTML = "";

    function place(h, g, on) { h.hidden = !on; g.hidden = !on; }

    // the palette only offers what the open script can actually receive
    place(hMove, gMove, isMove);
    place(hCond, gCond, isMove);
    hSpec.textContent = isMove ? "Special" : "Actions";

    P.ACTIONS.forEach(function (a) {
      if (!accepts("main", a.type)) return;
      var price = P.blockValue({ type: a.type, params: {} });
      var b = palItem(a.type, a.label, "+" + price, "");
      (isMove && a.group === "movement" ? gMove : gSpec).appendChild(b);
    });

    if (isMove) {
      P.CONDITIONS.forEach(function (c) {
        var price = P.CONDITION_PRICES[c.type];
        var b = palItem(c.type, c.label, (price > 0 ? "+" : "") + price, "cond");
        gCond.appendChild(b);
      });
    } else {
      P.EFFECTS.forEach(function (a) {
        var b = palItem(a.type, a.label, "+" + (P.EFFECT_PRICES[a.type] || 0), "eff");
        gEff.appendChild(b);
      });
    }

    // a group with nothing to offer stays hidden
    place(hSpec, gSpec, gSpec.children.length > 0);
    place(hEff, gEff, gEff.children.length > 0);
  }

  /* --------------------------------------------------- script stacks -- */

  function mainStack() {
    var d = state.draft;
    if (!d) return [];
    if (state.trigger === "on_select_move") return d.timeline;
    if (!d.triggers) d.triggers = {};
    if (!Array.isArray(d.triggers[state.trigger])) d.triggers[state.trigger] = [];
    return d.triggers[state.trigger];
  }

  function stackById(id) {
    if (id === "cond") return state.draft.conditions;
    return mainStack();
  }

  /* --------------------------------------------------- block routing --- */
  // Every action belongs to specific scripts: the Move script holds the
  // movement/combat *capabilities* (they shape move generation), while the
  // event scripts hold what happens *when* something occurs. A block may
  // only be dropped into a script listed here.
  var ALL_EVENTS = [
    "on_move_execute", "on_capture", "on_turn_start", "on_turn_end", "on_destroyed",
  ];
  var TABS_FOR = {
    // movement capabilities — Move script only
    step_ortho: ["on_select_move"], step_diag: ["on_select_move"],
    slide_ortho: ["on_select_move"], slide_diag: ["on_select_move"],
    knight: ["on_select_move"], vector: ["on_select_move"],
    jump: ["on_select_move"], teleport: ["on_select_move"],
    // combat capabilities — Move, plus the events they can fire from
    ranged: ["on_select_move", "on_capture", "on_destroyed"],
    aoe: ["on_select_move", "on_capture", "on_turn_start", "on_turn_end", "on_destroyed"],
    ranged_aoe: ["on_select_move", "on_capture", "on_destroyed"],
    displace: ["on_select_move", "on_capture", "on_destroyed"],
    extra_turn: ["on_select_move", "on_turn_end"],
    // pure effects — every event script
    add_tag: ALL_EVENTS, remove_tag: ALL_EVENTS,
    spawn: ALL_EVENTS, transform: ALL_EVENTS,
  };

  function accepts(id, type) {
    if (id === "cond") return targetOf(type) === "condition";
    var tabs = TABS_FOR[type];
    if (!tabs) return state.trigger === "on_select_move" && targetOf(type) === "timeline";
    return tabs.indexOf(state.trigger) >= 0;
  }

  /** "AOE freeze belongs in: Capture, Turn start, Turn end or Destroyed" */
  function belongsText(type) {
    var tabs = TABS_FOR[type] || [];
    var names = tabs.map(function (k) {
      return k === "on_select_move" ? "the Move script" : HATS[k].tab;
    });
    if (!names.length) return "That block does not belong here";
    var last = names.pop();
    var head = names.length ? names.join(", ") + " or " : "";
    return labelFor(type) + " belongs in " + head + last;
  }

  function appendActive(type) {
    if (!state.draft) return;
    var t = targetOf(type);
    if (t === "condition" && state.trigger !== "on_select_move") {
      state.trigger = "on_select_move"; // restrictions live in the Move script
      renderScript();
      buildPalette();
    }
    var id = t === "condition" ? "cond" : "main";
    if (!accepts(id, type)) {
      toast(belongsText(type));
      return;
    }
    insertBlock(id, stackById(id).length, type);
  }

  function defaultParams(type) {
    var p = {};
    if (type === "step_ortho" || type === "step_diag") p.dirs = 4;
    else if (type === "slide_ortho" || type === "slide_diag") {
      p.lines = 2;
      p.max_distance = 8;
    } else if (type === "vector") p.vectors = [[1, 0]];
    else if (type === "jump") p.dist = 7;
    else if (type === "displace") {
      p.direction = [0, -1];
      p.distance = 1;
      p.range = 1;
      p.land = ""; // optional coordinate override for the landing square
    } else if (type === "add_tag") {
      p.tag = "";
      p.duration = 0;
      p.target = "self";
      p.sq = ""; // used when target === "square"
    } else if (type === "remove_tag") {
      p.tag = "";
      p.target = "self";
      p.sq = "";
    } else if (type === "spawn") {
      p.piece = "p";
      p.count = 1;
      p.where = "";
      p.sq = ""; // used when where === "square"
    } else if (type === "transform") p.to = "q";
    else if (type === "cooldown") p.turns = 2;
    else if (type === "target_value") p.values = [];
    return p;
  }

  function insertBlock(id, idx, type) {
    var b = { type: type, params: defaultParams(type) };
    stackById(id).splice(idx, 0, b);
    structuralEdit();
  }

  function removeBlockAt(id, idx) {
    stackById(id).splice(idx, 1);
    structuralEdit();
  }

  /** A param changed in place: refresh cost + value, maybe rebuild arena. */
  function onParamEdit(el, b) {
    state.dirty = true;
    if (el && b) {
      var c = qs(".scr-cost", el);
      if (c) {
        var cv = costOf(b);
        c.textContent = (cv > 0 ? "+" : "") + cv + " pt" + (Math.abs(cv) === 1 ? "" : "s");
      }
    }
    syncEditorValue();
    renderOverlay(); // param edits (vectors, dirs, reach…) must move the preview
    scheduleArenaRebuild();
  }

  /** Blocks added/removed/reordered: re-render everything. */
  function structuralEdit() {
    state.dirty = true;
    renderScript();
    renderOverlay();
    syncEditorValue();
    scheduleArenaRebuild();
  }

  function syncEditorValue() {
    if (!state.draft) return;
    $("ed-value").textContent = String(P.value(state.draft));
  }

  function renderScript() {
    var d = state.draft;
    if (!d) return;

    // event tabs
    var tabs = $("scr-tabs");
    tabs.innerHTML = "";
    P.TRIGGERS.forEach(function (t) {
      var h = HATS[t.key] || { tab: t.key, hat: t.key, cls: "blue" };
      var b = document.createElement("button");
      b.className = "scr-tab h-" + h.cls + (state.trigger === t.key ? " on" : "");
      b.textContent = h.tab;
      b.title = t.label;
      b.onclick = function () {
        if (state.trigger === t.key) return;
        state.trigger = t.key;
        renderScript();
        buildPalette(); // each script offers only its own blocks
      };
      tabs.appendChild(b);
    });

    var hat = $("scr-hat");
    hat.className = "scr-hat h-" + HATS[state.trigger].cls;
    hat.textContent = HATS[state.trigger].hat;

    // main stack
    var stack = $("scr-stack");
    stack.innerHTML = "";
    var items = mainStack();
    var empty = $("scr-empty");
    empty.hidden = items.length > 0;
    empty.textContent = state.trigger === "on_select_move"
      ? "Drag movement blocks here — they chain top to bottom."
      : "Drag blocks here — they fire when this event happens.";
    items.forEach(function (b, i) {
      stack.appendChild(blockEl(b, "main", i));
    });

    // restrictions sub-stack (Move script only)
    var isMove = state.trigger === "on_select_move";
    $("scr-sub").hidden = !isMove;
    $("scr-restrictions").hidden = !isMove;
    if (isMove) {
      var rs = $("scr-restrictions");
      rs.innerHTML = "";
      d.conditions.forEach(function (b, i) {
        rs.appendChild(blockEl(b, "cond", i));
      });
    }

    $("scr-hint").textContent = isMove
      ? "Blocks chain top → bottom: each block's landing squares feed the next."
      : "These fire when the event happens — they don't change movement.";
  }

  function blockEl(b, stackId, idx) {
    var t = targetOf(b.type);
    var el = document.createElement("div");
    el.className = "scr-block tb-" + t;

    var head = document.createElement("div");
    head.className = "scr-head";

    var name = document.createElement("span");
    name.className = "scr-name";
    name.textContent = labelFor(b.type);
    head.appendChild(name);

    // TAG / region / king-check filter (timeline blocks only)
    if (stackId === "main" && t === "timeline") {
      var fun = document.createElement("button");
      fun.className = "scr-fn" + (b.when ? " on" : "");
      fun.title = "Filter: only active in certain states";
      fun.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="2"><path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z"/></svg>';
      fun.onclick = function (e) {
        e.stopPropagation();
        if (b.when) delete b.when;
        else b.when = {};
        structuralEdit();
      };
      head.appendChild(fun);
    }

    var del = document.createElement("button");
    del.className = "scr-del";
    del.title = "Remove block";
    del.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2.4"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
    del.onclick = function () { removeBlockAt(stackId, idx); };
    head.appendChild(del);
    el.appendChild(head);

    var params = document.createElement("div");
    params.className = "scr-params";
    buildParams(params, b, el);
    el.appendChild(params);

    if (stackId === "main" && t === "timeline" && b.when) {
      el.appendChild(whenPanel(b));
    }

    var cost = document.createElement("span");
    cost.className = "scr-cost";
    var cv = costOf(b);
    cost.textContent = (cv > 0 ? "+" : "") + cv + " pt" + (Math.abs(cv) === 1 ? "" : "s");
    el.appendChild(cost);

    el.addEventListener("pointerdown", function (e) {
      if (e.button !== 0) return;
      if (e.target.closest("input,button,select,label")) return;
      beginDrag(e, { kind: "move", stack: stackId, idx: idx, type: b.type });
    });

    return el;
  }

  /* ---------------------------------------------------- block params -- */

  function buildParams(box, b, el) {
    var p = b.params = b.params || {};
    var ty = b.type;

    function slider(key, label, min, max, def) {
      if (p[key] == null) p[key] = def;
      var row = document.createElement("div");
      row.className = "scr-param";
      var lab = document.createElement("span");
      lab.textContent = label;
      var rng = document.createElement("input");
      rng.type = "range";
      rng.min = String(min);
      rng.max = String(max);
      rng.value = String(p[key]);
      var out = document.createElement("b");
      out.textContent = rng.value;
      rng.oninput = function () {
        p[key] = Number(rng.value);
        out.textContent = rng.value;
        onParamEdit(el, b);
      };
      row.appendChild(lab);
      row.appendChild(rng);
      row.appendChild(out);
      box.appendChild(row);
    }

    function selectRaw(label, options, cur, apply) {
      var row = document.createElement("label");
      row.className = "scr-param";
      var lab = document.createElement("span");
      lab.textContent = label;
      var s = document.createElement("select");
      options.forEach(function (o) {
        var op = document.createElement("option");
        op.value = o[0];
        op.textContent = o[1];
        s.appendChild(op);
      });
      s.value = cur;
      s.onchange = function () { apply(s.value); onParamEdit(el, b); };
      row.appendChild(lab);
      row.appendChild(s);
      box.appendChild(row);
    }

    function num(key, label, min, max, def) {
      if (p[key] == null) p[key] = def;
      var row = document.createElement("label");
      row.className = "scr-param";
      var lab = document.createElement("span");
      lab.textContent = label;
      var inp = document.createElement("input");
      inp.type = "number";
      inp.min = String(min);
      inp.max = String(max);
      inp.value = String(p[key]);
      inp.onchange = function () {
        var v = parseInt(inp.value, 10);
        if (isNaN(v)) v = def;
        v = Math.max(min, Math.min(max, v));
        p[key] = v;
        inp.value = String(v);
        onParamEdit(el, b);
      };
      row.appendChild(lab);
      row.appendChild(inp);
      box.appendChild(row);
    }

    function text(key, label, ph) {
      var row = document.createElement("label");
      row.className = "scr-param";
      var lab = document.createElement("span");
      lab.textContent = label;
      var inp = document.createElement("input");
      inp.type = "text";
      inp.placeholder = ph;
      inp.value = p[key] || "";
      inp.onchange = function () {
        p[key] = inp.value.trim().slice(0, 32);
        onParamEdit(el, b);
      };
      row.appendChild(lab);
      row.appendChild(inp);
      box.appendChild(row);
    }

    // "d4 0,1" style coordinates: algebraic squares, or dx,dy offsets
    // from the piece (dy mirrored for Black — same as Custom vector)
    function coordsOk(raw) {
      return raw.split(/[\s;]+/).every(function (t) {
        if (!t) return true;
        if (/^[a-h][1-8]$/i.test(t)) return true;
        var m = t.match(/^(-?\d+),(-?\d+)$/);
        return !!m && Math.abs(Number(m[1])) <= 7 && Math.abs(Number(m[2])) <= 7;
      });
    }

    function coordText(key, label, ph) {
      var row = document.createElement("label");
      row.className = "scr-param";
      var lab = document.createElement("span");
      lab.textContent = label;
      var inp = document.createElement("input");
      inp.type = "text";
      inp.placeholder = ph;
      inp.value = p[key] || "";
      inp.onchange = function () {
        var raw = inp.value.trim();
        if (raw && !coordsOk(raw)) {
          toast("Squares look like d4 — offsets like 0,1 (each within ±7)");
          inp.value = p[key] || "";
          return;
        }
        p[key] = raw;
        onParamEdit(el, b);
      };
      row.appendChild(lab);
      row.appendChild(inp);
      box.appendChild(row);
    }

    // select whose "coordinate" option reveals a coordText field below it
    function squareMode(label, key, options) {
      var row = document.createElement("label");
      row.className = "scr-param";
      var lab = document.createElement("span");
      lab.textContent = label;
      var s = document.createElement("select");
      options.forEach(function (o) {
        var op = document.createElement("option");
        op.value = o[0];
        op.textContent = o[1];
        s.appendChild(op);
      });
      s.value = p[key] || "";
      s.onchange = function () {
        p[key] = s.value;
        onParamEdit(el, b);
        renderScript(); // reveal / hide the coordinate field
      };
      row.appendChild(lab);
      row.appendChild(s);
      box.appendChild(row);
    }

    function check(key, label) {
      var row = document.createElement("label");
      row.className = "scr-param scr-check";
      var inp = document.createElement("input");
      inp.type = "checkbox";
      inp.checked = !!p[key];
      inp.onchange = function () { p[key] = inp.checked; onParamEdit(el, b); };
      var sp = document.createElement("span");
      sp.textContent = label;
      row.appendChild(inp);
      row.appendChild(sp);
      box.appendChild(row);
    }

    function pieceOptions() {
      var opts = [
        ["p", "Pawn"], ["n", "Knight"], ["b", "Bishop"],
        ["r", "Rook"], ["q", "Queen"],
      ];
      state.pieces.forEach(function (pc) {
        if (state.draft && pc.id === state.draft.id) {
          opts.push([pc.id, pc.name + " (this piece)"]);
        } else {
          opts.push([pc.id, pc.name]);
        }
      });
      return opts;
    }

    if (ty === "step_ortho" || ty === "step_diag") {
      slider("dirs", "dirs", 1, 4, 4);
      slider("max_distance", "reach", 1, 7, 1);
    } else if (ty === "slide_ortho" || ty === "slide_diag") {
      slider("lines", "lines", 1, 2, 2);
      slider("max_distance", "reach", 1, 8, 8);
    } else if (ty === "vector") {
      var row = document.createElement("label");
      row.className = "scr-param";
      var lab = document.createElement("span");
      lab.textContent = "vectors";
      var inp = document.createElement("input");
      inp.type = "text";
      inp.placeholder = "1,0 0,2";
      inp.value = (p.vectors || []).map(function (v) {
        return v[0] + "," + v[1];
      }).join(" ");
      inp.onchange = function () {
        var out = [], ok = true;
        inp.value.trim().split(/[\s;]+/).forEach(function (pair) {
          if (!pair) return;
          var m = pair.match(/^(-?\d+)\s*,\s*(-?\d+)$/);
          if (!m) { ok = false; return; }
          var dx = Number(m[1]), dy = Number(m[2]);
          if (Math.abs(dx) > 7 || Math.abs(dy) > 7) { ok = false; return; }
          out.push([dx, dy]);
        });
        if (!ok || !out.length) {
          toast("Vectors look like 1,0 0,2  (dx,dy — each within ±7)");
          inp.value = (p.vectors || []).map(function (v) {
            return v[0] + "," + v[1];
          }).join(" ");
          return;
        }
        p.vectors = out;
        onParamEdit(el, b);
      };
      row.appendChild(lab);
      row.appendChild(inp);
      box.appendChild(row);
    } else if (ty === "jump") {
      slider("dist", "leap", 1, 7, 7);
      check("all", "all 8 directions");
      check("leap_over_obstacles", "phase through pieces");
    } else if (ty === "aoe" || ty === "ranged_aoe") {
      // in an event script these blocks freeze enemies where they stand
      if (state.trigger !== "on_select_move") num("duration", "plies", 0, 60, 2);
    } else if (ty === "displace") {
      if (!Array.isArray(p.direction)) p.direction = [0, -1];
      selectRaw("shove", [
        ["0,-1", "up"], ["1,0", "right"], ["0,1", "down"], ["-1,0", "left"],
      ], p.direction[0] + "," + p.direction[1], function (v) {
        var a = v.split(",");
        p.direction = [Number(a[0]), Number(a[1])];
      });
      slider("distance", "push", 1, 7, 1);
      slider("range", "gap", 1, 7, 1);
      coordText("land", "land at", "f5  0,-1");
    } else if (ty === "add_tag") {
      text("tag", "tag", "e.g. stunned");
      num("duration", "plies", 0, 60, 0);
      squareMode("target", "target", [
        ["self", "itself"], ["adjacent", "adjacent pieces"], ["square", "coordinate"],
      ]);
      if (p.target === "square") coordText("sq", "square", "d6  0,1");
    } else if (ty === "remove_tag") {
      text("tag", "tag", "e.g. stunned");
      squareMode("target", "target", [
        ["self", "itself"], ["adjacent", "adjacent pieces"], ["square", "coordinate"],
      ]);
      if (p.target === "square") coordText("sq", "square", "d6  0,1");
    } else if (ty === "spawn") {
      selectRaw("piece", pieceOptions(), p.piece || "p",
        function (v) { p.piece = v; });
      num("count", "count", 1, 8, 1);
      squareMode("where", "where", [
        ["", "from origin"], ["adjacent", "adjacent squares"], ["square", "coordinate"],
      ]);
      if (p.where === "square") coordText("sq", "square", "a5  0,1");
    } else if (ty === "transform") {
      selectRaw("into", pieceOptions(), p.to || "q",
        function (v) { p.to = v; });
    } else if (ty === "cooldown") {
      num("turns", "turns", 2, 20, 2);
    } else if (ty === "target_value") {
      var vrow = document.createElement("div");
      vrow.className = "scr-param";
      var vlab = document.createElement("span");
      vlab.textContent = "values";
      vrow.appendChild(vlab);
      if (!Array.isArray(p.values)) p.values = [];
      [1, 3, 5, 9].forEach(function (v) {
        var lb = document.createElement("label");
        lb.className = "scr-chip";
        var cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = p.values.indexOf(v) >= 0;
        var sp = document.createElement("span");
        sp.textContent = String(v);
        cb.onchange = function () {
          var i = p.values.indexOf(v);
          if (cb.checked && i < 0) p.values.push(v);
          else if (!cb.checked && i >= 0) p.values.splice(i, 1);
          onParamEdit(el, b);
        };
        lb.appendChild(cb);
        lb.appendChild(sp);
        vrow.appendChild(lb);
      });
      box.appendChild(vrow);
    }
  }

  /* -------------------------------------------- per-block "when" filter */

  function whenPanel(b) {
    var w = b.when;
    var panel = document.createElement("div");
    panel.className = "scr-when";

    function wselect(label, key, options) {
      var row = document.createElement("label");
      row.className = "scr-wrow";
      var sp = document.createElement("span");
      sp.textContent = label;
      var s = document.createElement("select");
      options.forEach(function (o) {
        var op = document.createElement("option");
        op.value = o[0];
        op.textContent = o[1];
        s.appendChild(op);
      });
      var cur = w[key];
      s.value = cur == null ? "" : String(cur);
      s.onchange = function () {
        if (s.value === "") delete w[key];
        else if (s.value === "true") w[key] = true;
        else if (s.value === "false") w[key] = false;
        else w[key] = s.value;
        structuralEdit();
      };
      row.appendChild(sp);
      row.appendChild(s);
      panel.appendChild(row);
    }

    function wtext(label, key, ph) {
      var row = document.createElement("label");
      row.className = "scr-wrow";
      var sp = document.createElement("span");
      sp.textContent = label;
      var inp = document.createElement("input");
      inp.type = "text";
      inp.placeholder = ph;
      inp.value = w[key] || "";
      inp.onchange = function () {
        var v = inp.value.trim().slice(0, 32);
        if (v) w[key] = v;
        else delete w[key];
        structuralEdit();
      };
      row.appendChild(sp);
      row.appendChild(inp);
      panel.appendChild(row);
    }

    wselect("Piece has", "has_moved", [
      ["", "any state"], ["false", "not moved yet"], ["true", "moved before"],
    ]);
    wtext("Carries tag", "tag", "e.g. stunned");
    wselect("Standing in", "region", [
      ["", "anywhere"], ["home", "home rows"], ["enemy_territory", "enemy half"],
    ]);
    wselect("Landing on", "target_region", [
      ["", "anywhere"], ["home", "home rows"], ["enemy_territory", "enemy half"],
    ]);
    wselect("In check", "in_check", [
      ["", "any"], ["true", "only in check"], ["false", "only safe"],
    ]);
    return panel;
  }

  /* ------------------------------------------------- drag & drop ------ */

  var drag = null;

  function beginDrag(e, info) {
    if (!state.draft || drag) return;
    e.preventDefault();
    if (info.kind === "move") info.arr = stackById(info.stack);

    var ghost = document.createElement("div");
    ghost.className = "scr-ghost tb-" + targetOf(info.type);
    ghost.textContent = labelFor(info.type);
    document.body.appendChild(ghost);

    drag = {
      info: info,
      ghost: ghost,
      sx: e.clientX,
      sy: e.clientY,
      moved: false,
      target: null,
      ind: null,
    };
    moveDrag(e);
    document.addEventListener("pointermove", moveDrag);
    document.addEventListener("pointerup", endDrag);
    document.addEventListener("pointercancel", cancelDrag);
  }

  function clearIndicator() {
    if (drag && drag.ind && drag.ind.parentNode) {
      drag.ind.parentNode.removeChild(drag.ind);
    }
    if (drag) drag.ind = null;
  }

  function insertIndex(stack, y) {
    var kids = Array.prototype.filter.call(stack.children, function (n) {
      return n.classList.contains("scr-block");
    });
    for (var i = 0; i < kids.length; i++) {
      var r = kids[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return i;
    }
    return kids.length;
  }

  function moveDrag(e) {
    if (!drag) return;
    drag.ghost.style.left = e.clientX + 14 + "px";
    drag.ghost.style.top = e.clientY - 12 + "px";
    if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 6) {
      drag.moved = true;
    }
    if (!drag.moved) return;
    drag.ghost.classList.add("dragging");

    var under = document.elementFromPoint(e.clientX, e.clientY);
    var stack = under && under.closest ? under.closest(".scr-stack") : null;
    clearIndicator();
    drag.target = null;
    drag.ghost.classList.remove("bad");

    if (stack) {
      var id = stack.id === "scr-restrictions" ? "cond" : "main";
      if (accepts(id, drag.info.type)) {
        var idx = insertIndex(stack, e.clientY);
        var ind = document.createElement("div");
        ind.className = "scr-ind";
        stack.insertBefore(ind, stack.children[idx] || null);
        drag.target = { id: id, idx: idx };
        drag.ind = ind;
      } else {
        drag.ghost.classList.add("bad"); // wrong script for this block
      }
    }
  }

  function teardownDrag() {
    if (!drag) return;
    clearIndicator();
    if (drag.ghost.parentNode) drag.ghost.parentNode.removeChild(drag.ghost);
    document.removeEventListener("pointermove", moveDrag);
    document.removeEventListener("pointerup", endDrag);
    document.removeEventListener("pointercancel", cancelDrag);
    drag = null;
  }

  function endDrag(e) {
    if (!drag) return;
    var d = drag;
    teardownDrag();

    if (!d.moved) {
      // a plain click on a palette block appends it
      if (d.info.kind === "new") appendActive(d.info.type);
      return;
    }

    if (d.target) {
      var arr = stackById(d.target.id);
      var idx = d.target.idx;
      if (d.info.kind === "move") {
        var from = Math.max(0, Math.min(d.info.idx, d.info.arr.length - 1));
        var blk = d.info.arr.splice(from, 1)[0];
        // only shift the insert point when moving inside the same array
        if (d.info.arr === arr && from < idx) idx--;
        arr.splice(idx, 0, blk);
      } else {
        arr.splice(idx, 0, { type: d.info.type, params: defaultParams(d.info.type) });
      }
      structuralEdit();
      return;
    }

    // dropped outside every compatible stack
    if (d.info.kind === "move") {
      var under = document.elementFromPoint(e.clientX, e.clientY);
      var inScript = under && under.closest && under.closest(".ed-script");
      if (!inScript) removeBlockAt(d.info.stack, d.info.idx); // drag out = delete
    }
  }

  function cancelDrag() { teardownDrag(); }

  /* ------------------------------------ board overlay (blue/red/yellow/purple) */

  function renderOverlay() {
    var ov = $("ed-overlay");
    ov.innerHTML = "";
    var d = state.draft;
    if (!d) return;

    var cell = 12.5;
    // the piece sits on d4 (spec §3) — index 27
    var homeCol = 3, homeRow = 4;

    function put(cls, col, row, sizePct, offPct) {
      var el = document.createElement("div");
      el.className = cls;
      var s = sizePct == null ? cell * 0.62 : sizePct;
      el.style.width = s + "%";
      el.style.height = s + "%";
      el.style.left = (col * cell + (cell - s) / 2 + (offPct || 0)) + "%";
      el.style.top = (row * cell + (cell - s) / 2) + "%";
      ov.appendChild(el);
      return el;
    }

    d.timeline.forEach(function (b) {
      var i;
      if (b.type === "step_ortho" || b.type === "slide_ortho") {
        var dirs = b.params.dirs || 4;
        var ortho = [[0, -1], [1, 0], [0, 1], [-1, 0]].slice(0, dirs);
        for (i = 0; i < ortho.length; i++) {
          var reach = b.type === "slide_ortho" ? 3 : 1;
          for (var s = 1; s <= reach; s++) {
            var c1 = homeCol + ortho[i][0] * s, r1 = homeRow + ortho[i][1] * s;
            if (c1 < 0 || c1 > 7 || r1 < 0 || r1 > 7) break;
            put("sq-dest", c1, r1);
          }
        }
      } else if (b.type === "step_diag" || b.type === "slide_diag") {
        var dd = b.params.dirs || 4;
        var diag = [[-1, -1], [1, -1], [1, 1], [-1, 1]].slice(0, dd);
        for (i = 0; i < diag.length; i++) {
          var reach2 = b.type === "slide_diag" ? 3 : 1;
          for (var t = 1; t <= reach2; t++) {
            var c2 = homeCol + diag[i][0] * t, r2 = homeRow + diag[i][1] * t;
            if (c2 < 0 || c2 > 7 || r2 < 0 || r2 > 7) break;
            put("sq-dest", c2, r2);
          }
        }
      } else if (b.type === "knight") {
        var jumps = [[1, -2], [2, -1], [2, 1], [1, 2], [-1, 2], [-2, 1], [-2, -1], [-1, -2]];
        for (i = 0; i < jumps.length; i++) {
          var c3 = homeCol + jumps[i][0], r3 = homeRow + jumps[i][1];
          if (c3 < 0 || c3 > 7 || r3 < 0 || r3 > 7) continue;
          put("sq-capture", c3, r3);
          drawArc(homeCol, homeRow, c3, r3, ov);
        }
      } else if (b.type === "vector") {
        // exactly the offsets the engine steps to (preview piece is White at
        // d4, so dy needs no mirroring — the engine only flips it for Black)
        var vs = b.params.vectors || [];
        for (i = 0; i < vs.length; i++) {
          if (!Array.isArray(vs[i]) || vs[i].length < 2) continue;
          var vdc = Number(vs[i][0]), vdr = Number(vs[i][1]);
          if (!isFinite(vdc) || !isFinite(vdr) || (vdc === 0 && vdr === 0)) continue;
          var vc = homeCol + vdc, vr = homeRow + vdr;
          if (vc < 0 || vc > 7 || vr < 0 || vr > 7) continue;
          put("sq-dest", vc, vr);
          drawArc(homeCol, homeRow, vc, vr, ov);
        }
      } else if (b.type === "jump") {
        // leaps of `dist` squares along each ray, blockers ignored
        var rays = b.params.all
          ? [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]]
          : [[0, -1], [1, 0], [0, 1], [-1, 0]];
        var jdist = Math.max(1, Math.min(7, Number(b.params.dist) || 7));
        for (i = 0; i < rays.length; i++) {
          for (var k = 1; k <= jdist; k++) {
            var jc = homeCol + rays[i][0] * k, jr = homeRow + rays[i][1] * k;
            if (jc < 0 || jc > 7 || jr < 0 || jr > 7) break;
            put("sq-dest", jc, jr, cell * 0.34);
          }
        }
      } else if (b.type === "teleport") {
        for (var rr = 0; rr < 8; rr++) {
          for (var cc = 0; cc < 8; cc++) {
            if (rr === homeRow && cc === homeCol) continue;
            put("sq-dest", cc, rr, cell * 0.3);
          }
        }
      } else if (b.type === "ranged" || b.type === "ranged_aoe") {
        for (i = 0; i < 8; i++) {
          if (i !== homeCol) put("sq-capture", i, homeRow, cell * 0.5);
          if (i !== homeRow) put("sq-capture", homeCol, i, cell * 0.5);
        }
        if (b.type === "ranged_aoe") putAoe(ov, homeCol, homeRow, 1.6);
      } else if (b.type === "aoe") {
        putAoe(ov, homeCol, homeRow, 1.6);
      } else if (b.type === "extra_turn") {
        put("sq-dest", homeCol, homeRow, cell * 0.9);
      }
    });

    d.conditions.forEach(function (b) {
      if (b.type === "target_value") {
        put("sq-aoe-border", homeCol, homeRow, cell * 0.9);
      }
    });
  }

  function putAoe(ov, col, row, radiusCells) {
    var cell = 12.5;
    var d = radiusCells * cell * 2;
    var el = document.createElement("div");
    el.className = "sq-aoe";
    el.style.width = d + "%";
    el.style.height = d + "%";
    el.style.left = (col * cell + cell / 2 - d / 2) + "%";
    el.style.top = (row * cell + cell / 2 - d / 2) + "%";
    ov.appendChild(el);
  }

  function drawArc(c1, r1, c2, r2, ov) {
    var cell = 12.5;
    var x1 = c1 * cell + cell / 2, y1 = r1 * cell + cell / 2;
    var x2 = c2 * cell + cell / 2, y2 = r2 * cell + cell / 2;
    var dx = x2 - x1, dy = y2 - y1;
    var len = Math.sqrt(dx * dx + dy * dy);
    var ang = Math.atan2(dy, dx) * 180 / Math.PI;
    var el = document.createElement("div");
    el.className = "sq-jump";
    el.style.left = x1 + "%";
    el.style.top = y1 + "%";
    el.style.width = len + "%";
    el.style.transform = "rotate(" + ang + "deg)";
    ov.appendChild(el);
  }

  /* ================================================= test arena ====== */

  var ARENA_FEN = "4k3/8/8/8/3A4/8/8/4K3 w - - 0 1";

  var arena = {
    mode: "preview",   // "preview" | "test"
    game: null,
    sel: -1,
    dests: {},         // sq -> capture?
    arm: null,         // "erase" | { letter:"p" } | { custom:true } | null
    side: "w",
    over: false,
    _rb: 0,
  };

  function engine() { return global.ChessEngine; }

  function arenaInit() {
    var E = engine();
    if (!E || !state.draft) {
      arena.game = null;
      return;
    }
    try {
      arena.game = new E.ChessGame(ARENA_FEN, {
        variant: "custom",
        customs: [P.normalize(state.draft)],
      });
    } catch (err) {
      arena.game = null;
      toast("Arena unavailable: " + (err && err.message));
    }
    arena.sel = -1;
    arena.dests = {};
    arena.arm = null;
    arena.over = false;
  }

  function rescanKings(g) {
    g.kingPos = { w: -1, b: -1 };
    for (var i = 0; i < 64; i++) {
      if (g.board[i] === "K") g.kingPos.w = i;
      else if (g.board[i] === "k") g.kingPos.b = i;
    }
  }

  function scheduleArenaRebuild() {
    if (arena.mode !== "test") return;
    clearTimeout(arena._rb);
    arena._rb = setTimeout(arenaRebuild, 350);
  }

  /** Rebuild the engine after a script edit, keeping the arrangement. */
  function arenaRebuild() {
    if (arena.mode !== "test" || !state.draft) return;
    var old = arena.game;
    arenaInit();
    var g = arena.game;
    if (old && g) {
      g.board = old.board.slice();
      g.turn = old.turn;
      g.cmoved = new Array(64).fill(false);
      g.clock = new Array(64).fill(0);
      g.tags = new Array(64).fill(null);
      g.pm = new Array(64).fill(false);
      g._history = [];
      g._keys = [];
      g.halfmove = 0;
      g.ep = -1;
      rescanKings(g);
      arena.sel = -1;
      arena.dests = {};
      arena.over = false;
    }
    arenaRender();
  }

  function arenaPieceSrc(letter) {
    var E = engine();
    if (!E) return "";
    var up = String(letter).toUpperCase();
    var g = arena.game;
    if (g && g.customByType && g.customByType[up] && state.draft && state.draft.icon) {
      return state.draft.icon;
    }
    var color = letter === up ? "w" : "b";
    var T = global.Themes;
    if (!T) return "";
    return T.pieceUrl(T.DEFAULT_PIECES, color + up.toLowerCase());
  }

  function putHl(host, sq, cls) {
    var el = document.createElement("div");
    el.className = cls;
    el.style.left = ((sq & 7) * 12.5) + "%";
    el.style.top = ((sq >> 3) * 12.5) + "%";
    host.appendChild(el);
  }

  function arenaRender() {
    var g = arena.game;
    if (!g) return;

    var wrap = $("ed-pieces");
    wrap.innerHTML = "";
    var hl = $("ed-hl");
    hl.innerHTML = "";

    for (var sq = 0; sq < 64; sq++) {
      var p = g.board[sq];
      if (!p) continue;
      var src = arenaPieceSrc(p);
      if (!src) continue;
      var im = document.createElement("img");
      im.src = src;
      im.alt = "";
      im.style.left = ((sq & 7) * 12.5) + "%";
      im.style.top = ((sq >> 3) * 12.5) + "%";
      wrap.appendChild(im);
    }

    if (arena.sel >= 0) putHl(hl, arena.sel, "ar-sel");
    for (var d in arena.dests) {
      if (!Object.prototype.hasOwnProperty.call(arena.dests, d)) continue;
      putHl(hl, Number(d), arena.dests[d] ? "ar-cap" : "ar-dest");
    }

    var txt = (g.turn === "w" ? "White" : "Black") + " to move";
    if (g.inCheck(g.turn)) txt += " · check";
    var st = g.status();
    if (st.over) txt += " · " + st.result;
    $("arena-turn").textContent = txt;
  }

  function buildTray() {
    var box = $("tray-pieces");
    box.innerHTML = "";
    var T = global.Themes;
    if (!T) return;

    function mk(key, title, src) {
      var b = document.createElement("button");
      b.className = "tray-pi";
      b.dataset.key = key;
      b.title = title;
      var im = document.createElement("img");
      im.src = src;
      im.alt = "";
      b.appendChild(im);
      b.onclick = function () {
        arena.arm = { letter: key };
        syncTray();
      };
      box.appendChild(b);
    }

    ["p", "n", "b", "r", "q"].forEach(function (t) {
      mk(t, t.toUpperCase(),
        T.pieceUrl(T.DEFAULT_PIECES, (arena.side === "w" ? "w" : "b") + t));
    });

    if (state.draft && state.draft.icon) {
      var custom = document.createElement("button");
      custom.className = "tray-pi";
      custom.dataset.key = "custom";
      custom.title = state.draft.name + " (this piece)";
      var cim = document.createElement("img");
      cim.src = state.draft.icon;
      cim.alt = "";
      custom.appendChild(cim);
      custom.onclick = function () {
        arena.arm = { custom: true };
        syncTray();
      };
      box.appendChild(custom);
    }

    syncTray();
  }

  function syncTray() {
    var key = "";
    if (arena.arm === "erase") key = "erase";
    else if (arena.arm && arena.arm.custom) key = "custom";
    else if (arena.arm && arena.arm.letter) key = arena.arm.letter;
    qsa(".tray-pi").forEach(function (b) {
      b.classList.toggle("on", b.dataset.key === key);
    });
    qsa("[data-arm]").forEach(function (b) {
      b.classList.toggle("on", b.dataset.arm === key);
    });
  }

  function arenaResetArrays(g) {
    g.cmoved = new Array(64).fill(false);
    g.clock = new Array(64).fill(0);
    g.tags = new Array(64).fill(null);
    g.pm = new Array(64).fill(false);
    g._history = [];
    g._keys = [];
    g.halfmove = 0;
    g.ep = -1;
  }

  function arenaPlace(sq) {
    var g = arena.game;
    if (!g) return;
    var cur = g.board[sq];
    if (cur === "K" || cur === "k") {
      toast("The kings stay in the arena");
      return;
    }
    var letter;
    if (arena.arm.custom) letter = g.letters[0];
    else letter = arena.arm.letter;
    letter = arena.side === "w" ? letter.toUpperCase() : letter.toLowerCase();

    g.board[sq] = letter;
    g.cmoved[sq] = false;
    g.clock[sq] = 0;
    g.tags[sq] = null;
    g.pm[sq] = false;
    if (letter === "K") g.kingPos.w = sq;
    if (letter === "k") g.kingPos.b = sq;
    arenaResetArrays(g);
    arena.sel = -1;
    arena.dests = {};
    arena.over = false;
    arenaRender();
  }

  function arenaErase(sq) {
    var g = arena.game;
    if (!g) return;
    var cur = g.board[sq];
    if (!cur) return;
    if (cur === "K" || cur === "k") {
      toast("The kings stay in the arena");
      return;
    }
    g.board[sq] = null;
    g.cmoved[sq] = false;
    g.clock[sq] = 0;
    g.tags[sq] = null;
    g.pm[sq] = false;
    arenaResetArrays(g);
    arena.sel = -1;
    arena.dests = {};
    arena.over = false;
    arenaRender();
  }

  function arenaClear() {
    var g = arena.game;
    if (!g) return;
    for (var i = 0; i < 64; i++) {
      var p = g.board[i];
      if (p === "K" || p === "k") continue;
      g.board[i] = null;
    }
    arenaResetArrays(g);
    arena.sel = -1;
    arena.dests = {};
    arena.over = false;
    arenaRender();
    toast("Board cleared — the kings remain");
  }

  function arenaTap(sq) {
    var E = engine();
    var g = arena.game;
    if (!E || !g || sq < 0) return;

    if (arena.arm === "erase") { arenaErase(sq); return; }
    if (arena.arm) { arenaPlace(sq); return; }

    var moves = g.moves();

    if (arena.sel >= 0 && arena.dests[sq] != null) {
      var promo = null;
      for (var i = 0; i < moves.length; i++) {
        if (moves[i].from === arena.sel && moves[i].to === sq && moves[i].promotion) {
          promo = "q";
          break;
        }
      }
      var spec = { from: E.squareName(arena.sel), to: E.squareName(sq) };
      if (promo) spec.promotion = promo;
      var res = g.move(spec);
      if (!res) {
        toast("That move is not legal here");
        arena.sel = -1;
        arena.dests = {};
        arenaRender();
        return;
      }
      arena.sel = -1;
      arena.dests = {};
      var st = g.status();
      if (st.over && !arena.over) {
        toast("Game over — " + st.result + " (" + st.reason + ")");
      }
      arena.over = st.over;
      arenaRender();
      return;
    }

    var p = g.board[sq];
    if (p && E.colorOf(p) === g.turn) {
      arena.sel = sq;
      arena.dests = {};
      for (var j = 0; j < moves.length; j++) {
        if (moves[j].from === sq) arena.dests[moves[j].to] = !!moves[j].captured;
      }
    } else {
      arena.sel = -1;
      arena.dests = {};
    }
    arenaRender();
  }

  function sqFromEvent(e) {
    var r = $("ed-board").getBoundingClientRect();
    if (!r.width) return -1;
    var col = Math.floor((e.clientX - r.left) / (r.width / 8));
    var row = Math.floor((e.clientY - r.top) / (r.height / 8));
    if (col < 0 || col > 7 || row < 0 || row > 7) return -1;
    return row * 8 + col;
  }

  function setMode(mode) {
    if (!state.draft) return;
    arena.mode = mode === "test" ? "test" : "preview";
    qsa(".mode-btn").forEach(function (b) {
      b.classList.toggle("on", b.dataset.mode === arena.mode);
    });
    var test = arena.mode === "test";
    $("ed-overlay").hidden = test;
    $("ed-piece").hidden = test || !state.draft.icon;
    $("ed-hl").hidden = !test;
    $("ed-pieces").hidden = !test;
    $("arena-tray").hidden = !test;
    $("ed-legend").hidden = test;
    if (test) {
      arenaInit();
      buildTray();
      arenaRender();
    } else {
      clearTimeout(arena._rb);
      arena.sel = -1;
      arena.dests = {};
      arena.arm = null;
      renderOverlay();
    }
  }

  /* =================================================== persistence ===== */

  function reload() {
    state.pieces = P.list();
    if (state.selectedId && !selected()) state.selectedId = null;
    if (!state.selectedId && state.pieces.length) state.selectedId = state.pieces[0].id;
    renderRegistry();
    renderInspect();
  }

  function saveDraft() {
    var d = state.draft;
    if (!d) return;
    d.name = ($("ed-name").textContent || d.name || "Piece").slice(0, 40);
    if (!P.save(d)) {
      toast("Could not save — storage is full");
      return;
    }
    state.selectedId = d.id;
    state.dirty = false;
    closeEditor();
    toast('Saved "' + d.name + '" · ' + P.value(d) + " pts");
  }

  function confirmDelete(pc) {
    $("confirm-title").textContent = 'Delete "' + pc.name + '"?';
    $("confirm-text").textContent = "This removes it from local storage permanently.";
    $("confirm-overlay").hidden = false;
    $("confirm-yes").onclick = function () {
      P.remove(pc.id);
      $("confirm-overlay").hidden = true;
      if (state.selectedId === pc.id) state.selectedId = null;
      reload();
      toast("Piece deleted");
    };
  }

  /* ======================================================== wire ======= */

  function labelFor(type) {
    var all = P.ACTIONS.concat(P.EFFECTS, P.CONDITIONS);
    for (var i = 0; i < all.length; i++) {
      if (all[i].type === type) return all[i].label;
    }
    return type;
  }

  function wire() {
    $("btn-new").onclick = openStage1;
    $("stage1-close").onclick = closeStage1;
    $("stage1-cancel").onclick = closeStage1;
    $("btn-edit").onclick = function () {
      var pc = selected();
      if (pc) startStage2(pc);
    };
    $("btn-delete").onclick = function () {
      var pc = selected();
      if (pc) confirmDelete(pc);
    };
    $("btn-share").onclick = function () {
      var pc = selected();
      if (!pc) return;
      var code = P.shareCode(pc);
      copyText(code, function (ok) {
        toast(ok ? "Share code copied — send it to a friend" : "Copy failed: " + code);
      });
    };

    // share-code import
    $("btn-import").onclick = function () {
      $("import-err").hidden = true;
      $("import-code").value = "";
      $("import-overlay").hidden = false;
      $("import-code").focus();
    };
    $("import-close").onclick = closeImport;
    $("import-cancel").onclick = closeImport;
    $("import-confirm").onclick = function () {
      var res = P.parseShareCode($("import-code").value);
      if (!res.ok) {
        var err = $("import-err");
        err.textContent = res.errors.join(" · ");
        err.hidden = false;
        return;
      }
      res.piece.id = P.uid(); // always a fresh local copy
      if (!P.save(res.piece)) {
        var err2 = $("import-err");
        err2.textContent = "Could not save — storage is full";
        err2.hidden = false;
        return;
      }
      closeImport();
      state.selectedId = res.piece.id;
      reload();
      toast('Imported "' + res.piece.name + '" · ' + P.value(res.piece) + " pts");
    };

    $("piece-name").oninput = syncStage1;

    $("stage1-confirm").onclick = function () {
      var draft = P.blank($("piece-name").value.trim());
      draft.icon = state.iconData;
      draft.royalty = $("piece-royalty").checked;
      startStage2(draft);
    };

    // file input + drag/drop
    var drop = $("drop");
    $("file").onchange = function (e) { readFile(e.target.files[0]); };
    drop.onclick = function () { $("file").click(); };
    drop.ondragover = function (e) { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = function () { drop.classList.remove("over"); };
    drop.ondrop = function (e) {
      e.preventDefault();
      drop.classList.remove("over");
      if (e.dataTransfer.files && e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]);
    };

    $("confirm-no").onclick = function () { $("confirm-overlay").hidden = true; };
    $("confirm-yes").onclick = function () { $("confirm-overlay").hidden = true; };

    $("ed-back").onclick = closeEditor;
    $("ed-save").onclick = saveDraft;

    // preview / test-arena switch
    qsa(".mode-btn").forEach(function (b) {
      b.onclick = function () { setMode(b.dataset.mode); };
    });

    // arena tray
    qsa(".side-btn").forEach(function (b) {
      b.onclick = function () {
        arena.side = b.dataset.side === "b" ? "b" : "w";
        qsa(".side-btn").forEach(function (n) {
          n.classList.toggle("on", n === b);
        });
        buildTray();
      };
    });
    qsa("[data-arm]").forEach(function (b) {
      b.onclick = function () {
        arena.arm = b.dataset.arm === "erase" ? "erase" : b.dataset.arm;
        syncTray();
      };
    });
    $("arena-pass").onclick = function () {
      var E = engine();
      var g = arena.game;
      if (!E || !g) return;
      g.turn = E.opposite(g.turn);
      arena.sel = -1;
      arena.dests = {};
      arenaRender();
    };
    $("arena-clear").onclick = arenaClear;
    $("arena-reset").onclick = function () {
      arenaInit();
      buildTray();
      arenaRender();
      toast("Arena reset");
    };

    $("ed-board").addEventListener("click", function (e) {
      if (arena.mode !== "test" || !arena.game || !state.draft) return;
      var sq = sqFromEvent(e);
      if (sq >= 0) arenaTap(sq);
    });

    qsa("[data-go]").forEach(function (b) {
      b.onclick = function () { location.href = b.dataset.go; };
    });

    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (!$("confirm-overlay").hidden) { $("confirm-overlay").hidden = true; return; }
      if (!$("stage1-overlay").hidden) { closeStage1(); return; }
      if (!$("editor").hidden) { closeEditor(); return; }
      closeMenu();
    });
  }

  function init() {
    wire();
    reload();
    if (global.lucide) global.lucide.createIcons();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
