/* ==========================================================================
   Piece Workshop — Construction Lobby (spec §2), Stage 1 identity (§3.1),
   Stage 2 timeline editor (§3.2). Classic <script>; needs pieces.js.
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
  };

  function toast(msg) {
    var el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 2400);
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

  function renderInspect() {
    var pc = selected();
    var img = $("inspect-img");
    var fb = $("inspect-fallback");
    var hasIcon = !!(pc && pc.icon);

    img.hidden = !hasIcon;
    fb.hidden = hasIcon;
    if (hasIcon) img.src = pc.icon;

    $("btn-edit").disabled = !pc;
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
    $("ic-blocks").textContent = String(pc.timeline.length + pc.conditions.length);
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
    if (!pc.timeline.length) return "No movement blocks";
    return pc.timeline.map(function (b) {
      var a = null;
      for (var i = 0; i < P.ACTIONS.length; i++) {
        if (P.ACTIONS[i].type === b.type) { a = P.ACTIONS[i]; break; }
      }
      return a ? a.label : b.type;
    }).join(" + ");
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
      // spec §6.3c — verify the raster really is <= 256x256
      var probe = new Image();
      probe.onload = function () {
        if (probe.width > P.MAX_ICON_PX || probe.height > P.MAX_ICON_PX) {
          $("drop-err").textContent =
            "Sprite is " + probe.width + "×" + probe.height +
            " — the maximum is " + P.MAX_ICON_PX + "×" + P.MAX_ICON_PX + ".";
          $("drop-err").hidden = false;
          state.iconData = "";
          syncStage1();
          return;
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

  function startStage2(pc) {
    state.draft = pc ? P.normalize(pc) : P.blank($("piece-name").value.trim() || "New Piece");
    if (!pc) {
      state.draft.icon = state.iconData;
      state.draft.royalty = $("piece-royalty").checked;
    }
    closeStage1();

    $("ed-name").textContent = state.draft.name;
    $("ed-tag").textContent = state.draft.imported ? "Imported · Stage 2" : "Stage 2 — Timeline";
    $("ed-piece").src = state.draft.icon || "";
    $("ed-piece").hidden = !state.draft.icon;

    buildBoard();
    buildPalette();
    renderTimeline();
    renderOverlay();
    syncEditorValue();

    $("editor").hidden = false;
  }

  function closeEditor() {
    $("editor").hidden = true;
    state.draft = null;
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

  function buildPalette() {
    var act = $("pal-actions");
    var con = $("pal-conditions");
    act.innerHTML = "";
    con.innerHTML = "";

    P.ACTIONS.forEach(function (a) {
      var b = document.createElement("button");
      b.className = "pal-item";
      b.innerHTML = "<span></span><b></b>";
      b.children[0].textContent = a.label;
      b.children[1].textContent = "+" + P.blockValue({ type: a.type, params: {} });
      b.onclick = function () { addBlock(a.type, "action"); };
      act.appendChild(b);
    });

    P.CONDITIONS.forEach(function (c) {
      var b = document.createElement("button");
      b.className = "pal-item cond";
      b.innerHTML = "<span></span><b></b>";
      b.children[0].textContent = c.label;
      b.children[1].textContent = P.CONDITION_PRICES[c.type];
      b.onclick = function () { addBlock(c.type, "condition"); };
      con.appendChild(b);
    });
  }

  function addBlock(type, kind) {
    var d = state.draft;
    if (!d) return;
    var block = { type: type, params: {} };
    // direction-driven blocks get a slider straight away
    if (type === "step_ortho" || type === "step_diag") block.params.dirs = 4;
    else if (type === "slide_ortho" || type === "slide_diag") block.params.lines = 2;
    else if (type === "vector") block.params.vectors = [[1, 0]];

    if (kind === "condition") d.conditions.push(block);
    else d.timeline.push(block);

    renderTimeline();
    renderOverlay();
    syncEditorValue();
  }

  function removeBlock(kind, idx) {
    var d = state.draft;
    if (!d) return;
    if (kind === "condition") d.conditions.splice(idx, 1);
    else d.timeline.splice(idx, 1);
    renderTimeline();
    renderOverlay();
    syncEditorValue();
  }

  function syncEditorValue() {
    if (!state.draft) return;
    $("ed-value").textContent = String(P.value(state.draft));
  }

  function renderTimeline() {
    var d = state.draft;
    var track = $("tl-track");
    track.innerHTML = "";

    var items = [];
    d.timeline.forEach(function (b, i) { items.push({ b: b, kind: "action", i: i }); });
    d.conditions.forEach(function (b, i) { items.push({ b: b, kind: "condition", i: i }); });

    $("tl-empty").hidden = items.length > 0;

    items.forEach(function (it, n) {
      var step = document.createElement("div");
      step.className = "tl-step" + (it.kind === "condition" ? " cond" : "");

      var num = document.createElement("span");
      num.className = "tl-num";
      num.textContent = it.kind === "condition"
        ? "Condition"
        : "Step " + (it.i + 1);

      var name = document.createElement("span");
      name.className = "tl-name";
      name.textContent = labelFor(it.b.type);

      var del = document.createElement("button");
      del.className = "tl-del";
      del.title = "Remove block";
      del.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="2.4"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
      del.onclick = function () { removeBlock(it.kind, it.i); };

      step.appendChild(num);
      step.appendChild(name);
      step.appendChild(del);

      // inline parameter configuration (spec §3, timeline track)
      var dirTypes = ["step_ortho", "step_diag", "slide_ortho", "slide_diag"];
      if (dirTypes.indexOf(it.b.type) >= 0) {
        var isSlide = it.b.type.indexOf("slide") === 0;
        var key = isSlide ? "lines" : "dirs";
        var max = isSlide ? 2 : 4;
        if (it.b.params[key] == null) it.b.params[key] = max;

        var row = document.createElement("div");
        row.className = "tl-param";
        var lab = document.createElement("span");
        lab.textContent = isSlide ? "lines" : "dirs";
        var rng = document.createElement("input");
        rng.type = "range";
        rng.min = "1";
        rng.max = String(max);
        rng.value = String(it.b.params[key]);
        var out = document.createElement("b");
        out.textContent = String(it.b.params[key]);
        rng.oninput = function () {
          it.b.params[key] = Number(rng.value);
          out.textContent = rng.value;
          syncEditorValue();
        };
        row.appendChild(lab);
        row.appendChild(rng);
        row.appendChild(out);
        step.appendChild(row);
      }

      var cost = document.createElement("span");
      cost.className = "tl-cost";
      var cv = P.blockValue(it.b);
      cost.textContent = (cv > 0 ? "+" : "") + cv + " pt" + (Math.abs(cv) === 1 ? "" : "s");
      step.appendChild(cost);

      track.appendChild(step);

      if (n < items.length - 1) {
        var arrow = document.createElement("span");
        arrow.className = "tl-arrow";
        arrow.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
          'stroke-width="2"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>';
        track.appendChild(arrow);
      }
    });
  }

  function labelFor(type) {
    var all = P.ACTIONS.concat(P.CONDITIONS);
    for (var i = 0; i < all.length; i++) if (all[i].type === type) return all[i].label;
    return type;
  }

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
      } else if (b.type === "knight" || b.type === "jump" || b.type === "vector") {
        var jumps = [[1, -2], [2, -1], [2, 1], [1, 2], [-1, 2], [-2, 1], [-2, -1], [-1, -2]];
        for (i = 0; i < jumps.length; i++) {
          var c3 = homeCol + jumps[i][0], r3 = homeRow + jumps[i][1];
          if (c3 < 0 || c3 > 7 || r3 < 0 || r3 > 7) continue;
          put("sq-capture", c3, r3);
          drawArc(homeCol, homeRow, c3, r3, ov);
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
