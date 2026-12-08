/* ==========================================================================
 * app.js — game controller
 *
 * Wires together the rules engine (chess.js), the board UI (ui.js), the
 * computer opponent (ai.js), online play (net.js), sounds and settings.
 *
 * Modes:  vs Computer · Two Players (local) · Online (PeerJS rooms)
 * ========================================================================== */
(function (global) {
  "use strict";

  var E = global.ChessEngine;
  var Themes = global.Themes;
  var Sound = global.Sound;
  var AI = global.AI;
  var Analyzer = global.Analyzer;
  var Net = global.Net;
  var UI = global.UI;

  function $(id) { return document.getElementById(id); }
  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  // ------------------------------------------------------------ settings ---

  var STORE_KEY = "chess.settings";

  var DEFAULTS = {
    theme: "dark",
    board: "brown",
    pieces: "ejgfv",
    sound: true,
    volume: 60,
    hints: true,
    coords: true,
    anim: true,
    mode: "ai",
    level: 4,
    side: "rand",
    tc: "10+0",
    variant: "standard",
    analyze: false,
    name: "",
  };

  var settings = Object.assign({}, DEFAULTS);
  try {
    Object.assign(settings, JSON.parse(localStorage.getItem(STORE_KEY) || "{}"));
  } catch (e) { /* corrupted storage — fall back to defaults */ }
  if (!settings.name) {
    settings.name = "Player" + Math.floor(Math.random() * 900 + 100);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch (e) {}
  }

  // Display name for online play. sessionStorage is per tab, so two tabs on
  // one machine get different names — while a reload of the same tab keeps
  // the same name (important for reclaiming your seat after a reconnect).
  var playerName = "";
  try { playerName = sessionStorage.getItem("chess.name") || ""; } catch (e) {}
  if (!playerName) {
    playerName = "Player" + Math.floor(Math.random() * 900 + 100);
    try { sessionStorage.setItem("chess.name", playerName); } catch (e) {}
  }

  function saveSettings() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch (e) {}
  }

  // --------------------------------------------------------------- state ---

  var game = new E.ChessGame();

  var S = {
    started: false,
    over: false,
    result: null,        // "1-0" | "0-1" | "1/2-1/2"
    reason: null,
    loser: null,
    mode: "ai",
    level: 4,
    tc: "10+0",
    variant: "standard",
    analyze: false,
    startFen: E.START_FEN,
    marks: [],           // per-move classification while analyzing
    evals: [],           // per-position eval (white POV centipawns) while analyzing
    matchId: null,       // archive id of the current game once it ends
    analyzed: false,     // whether the archived game carries analysis
    reviewMode: false,   // opened from the lobby archive (read-only)
    dropType: null,      // crazyhouse piece type selected for dropping
    mySide: null,        // "w" | "b" | null (local 2P / spectator)
    hostSide: null,      // online: colour the host plays
    orientation: "w",
    fens: [E.START_FEN],
    viewPly: null,       // null = live position
    viewGame: null,
    clocks: { w: 0, b: 0 },
    turnStart: 0,
    turnBase: 0,
    running: false,
    thinking: false,
    onlineNames: null,   // { w: name, b: name }
    awaitingState: false,
    pendingOnline: null, // { hostSide, tc, variant, analyze } while waiting
    pendingTb: null,     // online takeback awaiting an answer
  };

  var V = { P: 1, N: 3, B: 3, R: 5, Q: 9 };

  // ------------------------------------------------------------ helpers ----

  function other(c) { return c === "w" ? "b" : "w"; }
  function colorName(c) { return c === "w" ? "White" : "Black"; }

  function nameOf(color) {
    if (S.reviewMode && S.names && S.names[color]) return S.names[color];
    if (S.mode === "online" && S.onlineNames && S.onlineNames[color]) return S.onlineNames[color];
    if (S.mode === "ai") return color === S.mySide ? "You" : "Computer";
    return colorName(color);
  }

  function parseTC(tc) {
    if (tc === "inf") return { base: Infinity, inc: 0 };
    var p = String(tc).split("+");
    return { base: parseInt(p[0], 10) * 60000, inc: (parseInt(p[1], 10) || 0) * 1000 };
  }

  function formatTime(ms) {
    if (S.tc === "inf") return "\u221E";
    ms = Math.max(0, ms);
    if (ms >= 20000) {
      var total = Math.ceil(ms / 1000);
      return Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
    }
    return (ms / 1000).toFixed(1);
  }

  // ------------------------------------------------------------ modals -----

  function openModal(id) { var el = $(id); if (el) el.hidden = false; }
  function closeModal(id) { var el = $(id); if (el) el.hidden = true; }
  function isModalOpen(id) { var el = $(id); return el && !el.hidden; }

  function closeGameModals() {
    ["modal-new", "modal-settings", "modal-room", "modal-reconnect", "modal-confirm", "modal-gameover"]
      .forEach(function (id) { closeModal(id); });
  }

  var toastTimer = null;
  function toast(text) {
    var el = $("toast");
    el.textContent = text;
    el.hidden = false;
    el.style.animation = "none";
    void el.offsetWidth; // restart the entrance animation
    el.style.animation = "";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2800);
  }

  var confirmCb = null;
  var confirmNoCb = null;
  function askConfirm(text, onYes, onNo) {
    $("confirm-text").textContent = text;
    confirmCb = onYes;
    confirmNoCb = onNo || null;
    openModal("modal-confirm");
  }

  function closeConfirm(action) {
    closeModal("modal-confirm");
    var yes = confirmCb;
    var no = confirmNoCb;
    confirmCb = confirmNoCb = null;
    if (action === "no") { if (no) no(); }
    else if (yes) yes();
  }

  // ------------------------------------------------------- settings UI -----

  function applySettings() {
    document.documentElement.setAttribute("data-theme", settings.theme === "light" ? "light" : "dark");
    var meta = qs('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", settings.theme === "light" ? "#ece9e4" : "#312e2b");

    $("board").style.backgroundImage = "url('" + Themes.boardUrl(settings.board) + "')";
    global.__pieceSet = settings.pieces;
    UI.refreshPieceSet();
    UI.setHints(settings.hints);

    $("board").classList.toggle("no-coords", !settings.coords);
    // .board-anim is what actually gives pieces their slide transition
    $("board").classList.toggle("board-anim", !!settings.anim);
    $("board").classList.toggle("no-anim", !settings.anim);

    Sound.setEnabled(settings.sound);
    Sound.setVolume(settings.volume / 100);

    setThemeIcon();
    saveSettings();
  }

  function setThemeIcon() {
    var b = $("btn-theme");
    b.innerHTML = '<i data-lucide="' + (settings.theme === "dark" ? "sun" : "moon") + '"></i>';
    if (global.lucide) global.lucide.createIcons();
  }

  function buildThemeGrids() {
    var bg = $("board-grid");
    bg.innerHTML = "";
    Themes.boardIds.forEach(function (id) {
      var b = document.createElement("button");
      b.className = "theme-thumb" + (id === settings.board ? " on" : "");
      b.title = Themes.boardName(id);
      b.style.backgroundImage = "url('" + Themes.boardUrl(id) + "')";
      b.onclick = function () {
        settings.board = id;
        applySettings();
        buildThemeGrids();
      };
      bg.appendChild(b);
    });

    var pg = $("piece-grid");
    pg.innerHTML = "";
    Themes.pieceIds.forEach(function (id) {
      var b = document.createElement("button");
      b.className = "theme-thumb pieces" + (id === settings.pieces ? " on" : "");
      b.title = Themes.pieceName(id);
      ["wk", "bk"].forEach(function (p) {
        var img = document.createElement("img");
        img.src = Themes.pieceUrl(id, p);
        img.alt = "";
        b.appendChild(img);
      });
      b.onclick = function () {
        settings.pieces = id;
        applySettings();
        buildThemeGrids();
      };
      pg.appendChild(b);
    });
  }

  function syncSettingsInputs() {
    $("set-theme").checked = settings.theme !== "dark";
    $("set-sound").checked = !!settings.sound;
    $("set-volume").value = settings.volume;
    $("set-hints").checked = !!settings.hints;
    $("set-coords").checked = !!settings.coords;
    $("set-anim").checked = !!settings.anim;
  }

  // ------------------------------------------------------ new-game modal ---

  var selMode = "ai", selLevel = 4, selSide = "rand", selTc = "10+0",
      selVariant = "standard", selAnalyze = false;

  function wireSeg(id, onPick) {
    var el = $(id);
    el.addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (!b || !b.dataset.v) return;
      qsa("button", el).forEach(function (x) { x.classList.remove("on"); });
      b.classList.add("on");
      onPick(b.dataset.v);
    });
  }

  function updateNewGameUI() {
    qsa(".mode-card").forEach(function (c) {
      c.classList.toggle("selected", c.dataset.mode === selMode);
    });
    $("opt-ai").hidden = selMode !== "ai";
    $("opt-online").hidden = selMode !== "online";
    $("level-hint").textContent = AI.levelHints[selLevel] || "";
    var v = E.VARIANTS[selVariant] || E.VARIANTS.standard;
    $("variant-hint").textContent = v.desc || v.name;
  }

  function selectSeg(id, value) {
    qsa("button", $(id)).forEach(function (b) {
      b.classList.toggle("on", b.dataset.v === value);
    });
  }

  function openNewGame() {
    selMode = settings.mode;
    selLevel = settings.level;
    selSide = settings.side;
    selTc = settings.tc;
    selVariant = settings.variant || "standard";
    selAnalyze = !!settings.analyze;

    // a pending Workshop draft unlocks the Custom variant for P2P (spec §1:
    // custom pieces are never offered alongside the AI)
    var sel = $("sel-variant");
    var customOpt = sel.querySelector('option[value="custom"]');
    if (S.customMatch && !customOpt) {
      customOpt = document.createElement("option");
      customOpt.value = "custom";
      customOpt.textContent = "Custom (Workshop)";
      sel.appendChild(customOpt);
    } else if (!S.customMatch && customOpt) {
      customOpt.remove();
      if (selVariant === "custom") selVariant = "standard";
    }

    selectSeg("seg-level", String(selLevel));
    selectSeg("seg-side", selSide);
    selectSeg("seg-tc", selTc);
    sel.value = selVariant;
    if (sel.value !== selVariant) { selVariant = "standard"; sel.value = "standard"; }
    $("opt-analyze").checked = selAnalyze;
    updateNewGameUI();
    openModal("modal-new");
    AI.preload();
  }

  // ------------------------------------------------------------ chat -------

  function addChat(from, text, sys) {
    var log = $("chat-log");
    var hint = qs(".chat-hint", log);
    if (hint) hint.remove();
    var div = document.createElement("div");
    div.className = "chat-msg" + (sys ? " sys" : "");
    if (sys) {
      // system messages are passed as the first argument
      div.textContent = from || "";
    } else {
      var b = document.createElement("b");
      b.textContent = from + ": ";
      div.appendChild(b);
      div.appendChild(document.createTextNode(text));
    }
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  function showTab(which) {
    var game = which === "game";
    $("tab-game").classList.toggle("on", game);
    $("tab-chat").classList.toggle("on", !game);
    $("panel-game").hidden = !game;
    $("panel-chat").hidden = game;
  }

  // ----------------------------------------------------------- rendering ---

  function capturedData(upto) {
    var hist = game.history().slice(0, upto);
    var cap = { w: [], b: [] };
    var diff = 0;
    hist.forEach(function (m) {
      if (!m.captured) return;
      cap[m.color].push(m.captured);
      diff += (m.color === "w" ? 1 : -1) * (V[m.captured.toUpperCase()] || 0);
    });
    var order = { Q: 5, R: 4, B: 3, N: 2, P: 1 };
    cap.w.sort(function (a, b) { return order[b.toUpperCase()] - order[a.toUpperCase()]; });
    cap.b.sort(function (a, b) { return order[b.toUpperCase()] - order[a.toUpperCase()]; });
    return { cap: cap, diff: diff };
  }

  function fillCard(pos, color) {
    var upto = S.viewPly == null ? game.history().length : S.viewPly;
    var data = capturedData(upto);

    $("name-" + pos).textContent = nameOf(color);
    $("avatar-" + pos).textContent = (nameOf(color) || "?").charAt(0).toUpperCase();

    var wrap = $("cap-" + pos);
    wrap.innerHTML = "";
    // crazyhouse: captured pieces go to the pocket instead of the card
    if (S.variant !== "crazyhouse") {
      data.cap[color].forEach(function (p) {
        var img = document.createElement("img");
        // custom Workshop pieces carry their own imported icon
        img.src = UI.iconFor(p);
        img.alt = p;
        wrap.appendChild(img);
      });
      var lead = color === "w" ? data.diff : -data.diff;
      if (lead > 0) {
        var span = document.createElement("span");
        span.className = "diff";
        span.textContent = "+" + lead;
        wrap.appendChild(span);
      }
    }
  }

  function renderPlayers() {
    var top = other(S.orientation);
    fillCard("top", top);
    fillCard("bottom", S.orientation);
    renderClocks();
  }

  function renderClocks() {
    var top = other(S.orientation);
    [["top", top], ["bottom", S.orientation]].forEach(function (pair) {
      var el = $("clock-" + pair[0]);
      el.textContent = formatTime(S.clocks[pair[1]]);
      var active = S.started && !S.over && S.tc !== "inf" && game.turn === pair[1];
      el.classList.toggle("active", active);
      el.classList.toggle("low", active && S.clocks[pair[1]] <= 10000);
    });
  }

  function renderStatus() {
    var el = $("status-line");
    if (!S.started) {
      el.textContent = "Ready — start a new game";
      return;
    }
    if (S.over) {
      el.textContent = resultHeadline();
      return;
    }
    if (S.viewPly != null) {
      el.textContent = "Viewing history";
      return;
    }
    var text = colorName(game.turn) + " to move";
    if (S.variant !== "standard") {
      text = (E.VARIANTS[S.variant] || {}).name + " \u00B7 " + text;
    }
    if (S.mode === "online" && S.mySide == null) text = "Watching \u00B7 " + text;
    if (S.variant === "threecheck" && game.checks) {
      text += " \u00B7 Checks " + game.checks.w + "\u2013" + game.checks.b;
    }
    if (game.inCheck(game.turn)) text += " \u00B7 Check";
    el.textContent = text;
  }

  function renderThinking() {
    $("thinking").hidden = !S.thinking;
  }

  function renderActions() {
    var playing = S.started && !S.over && (S.mode === "local" || S.mySide != null);
    $("btn-resign").disabled = !playing;
    $("btn-draw").disabled = !playing;
    // takebacks would destroy the analysis trail — off while analyzing
    $("btn-takeback").disabled = !playing || game.ply() === 0 || S.analyze;
  }

  function renderMoveList() {
    var el = $("movelist");
    var hist = game.history();
    if (!hist.length) {
      el.innerHTML = '<div class="mv-empty">Moves will appear here</div>';
      return;
    }
    var current = S.viewPly == null ? hist.length : S.viewPly;
    var html = "";
    for (var i = 0; i < hist.length; i += 2) {
      html += '<div class="mv-row"><span class="mv-no">' + (i / 2 + 1) + "</span>";
      html += mvButton(hist[i], i + 1, current);
      html += hist[i + 1] ? mvButton(hist[i + 1], i + 2, current) : '<span class="mv"></span>';
      html += "</div>";
    }
    el.innerHTML = html;
    if (S.viewPly == null) el.scrollTop = el.scrollHeight;
  }

  var MI_GLYPH = {
    book: "\u2261",
    brilliant: "!!",
    great: "!",
    best: "\u2605",
    excellent: "\u2713",
    good: "\u2713",
    inaccuracy: "?!",
    mistake: "?",
    blunder: "??",
    missed: "\u2260",
  };
  var MI_TITLE = {
    book: "Book move",
    brilliant: "Brilliant move",
    great: "Great move",
    best: "Best move",
    excellent: "Excellent move",
    good: "Good move",
    inaccuracy: "Inaccuracy",
    mistake: "Mistake",
    blunder: "Blunder",
    missed: "Missed win \u2014 a stronger move was available",
  };

  function mvButton(m, ply, current) {
    var cls = S.marks[ply - 1];
    var icon =
      cls && MI_GLYPH[cls]
        ? '<span class="mi mi-' + cls + '" title="' + (MI_TITLE[cls] || cls) + '">' + MI_GLYPH[cls] + "</span>"
        : "";
    return (
      '<button class="mv' + (ply === current ? " current" : "") + '" data-ply="' + ply + '">' +
      m.san + icon + "</button>"
    );
  }

  function refreshViewBar() {
    var bar = $("view-bar");
    if (S.viewPly == null || !S.started) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    var hist = game.history();
    if (S.viewPly === 0) {
      $("view-text").textContent = "Viewing start position";
    } else {
      var m = hist[S.viewPly - 1];
      var no = Math.ceil(S.viewPly / 2);
      var suffix = S.viewPly % 2 ? "." : "\u2026";
      $("view-text").textContent = "Viewing " + no + suffix + " " + m.san;
    }
  }

  function refreshHighlights() {
    var hist = game.history();
    if (S.viewPly != null) {
      var vm = S.viewPly > 0 ? hist[S.viewPly - 1] : null;
      var check = null;
      if (S.viewGame && S.viewGame.status().check) check = S.viewGame.kingPos[S.viewGame.turn];
      UI.setStatic(vm ? [vm.from, vm.to] : null, check);
      return;
    }
    var lm = hist.length ? hist[hist.length - 1] : null;
    var chk = null;
    if (!S.over && game.status().check) chk = game.kingPos[game.turn];
    UI.setStatic(lm ? [lm.from, lm.to] : null, chk);
  }

  function renderAll() {
    renderPlayers();
    renderMoveList();
    renderStatus();
    renderThinking();
    renderActions();
    renderHands();
    updateEvalBar();
    refreshViewBar();
    refreshHighlights();
    updateReplayBar();
    updatePieceBadge();
  }

  // ------------------------------------------------------------ clocks -----

  function newTurnClock() {
    S.turnStart = Date.now();
    S.turnBase = S.clocks[game.turn];
  }

  function syncClocks() {
    if (!S.running || S.tc === "inf") return;
    var t = game.turn;
    S.clocks[t] = Math.max(0, S.turnBase - (Date.now() - S.turnStart));
  }

  function clockTick() {
    if (!S.started || S.over || !S.running || S.tc === "inf") return;

    if (S.mode === "online" && !Net.isHost()) {
      // guests only paint what the host sends them
      renderClocks();
      return;
    }

    syncClocks();
    var t = game.turn;
    if (S.clocks[t] <= 0) {
      renderClocks();
      flag(t);
      return;
    }
    renderClocks();
    if (S.clocks[t] <= 5000) Sound.tick();

    if (S.mode === "online" && Net.isHost() && Date.now() - lastClockBroadcast > 500) {
      lastClockBroadcast = Date.now();
      Net.broadcast({ type: "clock", clocks: { w: S.clocks.w, b: S.clocks.b } });
    }
  }

  var lastClockBroadcast = 0;

  function flag(loser) {
    endGame(loser === "w" ? "0-1" : "1-0", "timeout", { loser: loser });
  }

  // -------------------------------------------------------- move handling ---

  function myTurn() {
    if (!S.started || S.over || S.viewPly != null) return false;
    if (S.reviewMode) return false;
    if (S.mode === "local") return true;
    if (S.mySide == null) return false;
    return game.turn === S.mySide;
  }

  function canMove(sq) {
    if (!myTurn()) return false;
    var p = game.board[sq];
    return !!p && E.colorOf(p) === game.turn;
  }

  function getTargets(sq) {
    var moves = game.moves();
    var out = [], seen = {};
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i];
      if (m.from !== sq || seen[m.to]) continue;
      seen[m.to] = true;
      out.push({ sq: m.to, capture: !!m.captured });
    }
    return out;
  }

  function needsPromotion(from, to) {
    var moves = game.moves();
    for (var i = 0; i < moves.length; i++) {
      if (moves[i].from === from && moves[i].to === to && moves[i].promotion) return true;
    }
    return false;
  }

  function onMove(fromIdx, toIdx, drop) {
    if (!S.started || S.over) return;

    // crazyhouse drop (from === -1 comes from the pocket / drop mode)
    if (fromIdx === -1) {
      var d = drop || S.dropType;
      S.dropType = null;
      if (!d) return;
      if (S.mode === "online" && !Net.isHost()) {
        if (commitMove(-1, toIdx, null, d)) {
          Net.send({ type: "move", drop: d, to: E.squareName(toIdx) });
        }
        return;
      }
      commitMove(-1, toIdx, null, d);
      return;
    }

    var play = function (promo) {
      if (S.mode === "online" && !Net.isHost()) {
        // optimistic apply — the host's state snapshot is authoritative and
        // will correct us if the move was not accepted
        if (commitMove(fromIdx, toIdx, promo)) {
          Net.send({
            type: "move",
            from: E.squareName(fromIdx),
            to: E.squareName(toIdx),
            promotion: promo || null,
          });
        }
        return;
      }
      commitMove(fromIdx, toIdx, promo);
    };

    if (needsPromotion(fromIdx, toIdx)) {
      UI.askPromotion(game.turn, function (piece) {
        if (!piece) { UI.select(fromIdx); return; } // cancelled
        play(piece);
      });
      return;
    }
    play(null);
  }

  /**
   * Apply a move to the live game and update everything.
   * @param {number} fromIdx  board index, or -1 for a drop
   * @param {string} [drop]   crazyhouse piece type for drops
   * @returns {boolean} false when the move was illegal
   */
  function commitMove(fromIdx, toIdx, promotion, drop) {
    if (S.over) return false;

    // charge the mover for the time they used — this must happen BEFORE the
    // move, while it is still their turn
    syncClocks();

    var mv = drop
      ? game.move({ drop: drop, to: E.squareName(toIdx) })
      : game.move({
          from: E.squareName(fromIdx),
          to: E.squareName(toIdx),
          promotion: promotion || undefined,
        });
    if (!mv) {
      Sound.illegal();
      return false;
    }
    S.dropType = null;

    if (S.tc !== "inf") {
      S.clocks[mv.color] = Math.max(0, S.clocks[mv.color]) + S.inc;
      newTurnClock();
    }
    S.fens.push(game.fen());

    // sound
    if (mv.flags.indexOf("k") >= 0 || mv.flags.indexOf("q") >= 0) Sound.castle();
    else if (mv.promotion) Sound.promote();
    else if (mv.captured) Sound.capture();
    else Sound.move();

    // board
    if (settings.anim) UI.syncAnimated(mv);
    else UI.setBoard(game.board);

    var st = game.status();
    refreshHighlights();
    renderMoveList();
    renderPlayers();
    renderStatus();
    renderClocks();
    renderActions();
    renderHands();
    // keep the floating rewind/step controls and the analysis badge in step
    // with the new ply (they only refresh on marks otherwise)
    updateReplayBar();
    updatePieceBadge();

    if (st.check && !st.over) Sound.check();

    syncAnalysis();

    if (st.over) {
      endGame(st.result, st.reason, {});
      return true;
    }

    UI.setInteractive(myTurn());
    maybeScheduleAI();
    if (S.mode === "online" && Net.isHost()) broadcastState();
    return true;
  }

  // ------------------------------------------------------- analysis -------

  function syncAnalysis() {
    if (!S.analyze || !S.started || !Analyzer) return;
    Analyzer.update({
      startFen: S.startFen,
      variant: S.variant,
      sans: game.history().map(function (m) { return m.san; }),
    });
  }

  var lastEval = null;

  function onAnalyzerEval(ev) {
    if (!ev) {
      // head position has no score yet — bar goes pending
      lastEval = null;
      updateEvalBar();
      return;
    }
    var total = game.history().length;
    var isHead = ev.ply == null || ev.ply === total;
    if (S.analyze && ev.cp != null && ev.ply != null) {
      if (S.evals.length < ev.ply + 1) S.evals.length = ev.ply + 1;
      S.evals[ev.ply] = ev.cp;
    }
    // only the head's score is "live"; the rest come from S.evals
    if (isHead) lastEval = ev;
    updateEvalBar();
  }

  function updateEvalBar() {
    var bar = $("eval-bar");
    var show = S.analyze && S.started;
    bar.hidden = !show;
    var col = qs(".board-col");
    if (col) col.classList.toggle("with-bar", show);
    if (!show) return;

    var flip = UI.orientation() === "b";
    bar.classList.toggle("flip", flip);

    // Eval for the position being inspected. Stored evals are indexed by
    // ply, so a finished game replays its own bar without re-running the
    // engine; the live engine result only applies to the head position.
    var total = game.history().length;
    var ply = S.viewPly != null ? S.viewPly : total;
    var atHead = ply === total;
    var cp = null;
    var mate = null;
    if (S.evals && S.evals[ply] != null) {
      cp = S.evals[ply];
      if (atHead && lastEval && lastEval.mate != null) mate = lastEval.mate;
    } else if (atHead && lastEval && lastEval.cp != null) {
      cp = lastEval.cp;
      mate = lastEval.mate != null ? lastEval.mate : null;
    }

    if (cp == null) {
      // no engine score for this ply yet — dim the bar and blank the label
      // so a previous position's number is never shown
      bar.classList.add("pending");
      $("eval-fill").style.height = "50%";
      $("eval-text").textContent = "\u2013";
      $("eval-text").style.color = "#f2f2f2";
      return;
    }
    bar.classList.remove("pending");

    var pct = 100 / (1 + Math.exp(-cp / 400));
    if (pct < 0) pct = 0;
    if (pct > 100) pct = 100;
    $("eval-fill").style.height = pct + "%";

    var label;
    if (mate != null) {
      label = (mate > 0 ? "" : "\u2212") + "M" + Math.abs(mate);
    } else if (cp >= 50000) label = "M";
    else if (cp <= -50000) label = "\u2212M";
    else if (Math.abs(cp) >= 1000) label = (cp >= 0 ? "+" : "\u2212") + Math.abs(Math.round(cp / 100));
    else label = (cp >= 0 ? "+" : "\u2212") + (Math.abs(cp) / 100).toFixed(1);
    $("eval-text").textContent = label;

    // label sits at the bottom of the bar — pick a readable colour
    var overWhite = !flip ? pct >= 15 : pct >= 85;
    $("eval-text").style.color = overWhite ? "#262421" : "#f2f2f2";
  }

  function onAnalyzerMark(i, cls) {
    S.marks[i] = cls;
    renderMoveList();
    updatePieceBadge();
    if (S.over) maybeFinishPostMatch();
  }

  // ---------------------------------------------------- post-match -------

  /**
   * Open an archived match from the lobby in read-only analysis mode.
   * @param {string} id match id, or "last" for the most recent game
   */
  function openReview(id) {
    if (!global.Archive) { setTimeout(openNewGame, 350); return; }
    var rec = id === "last" ? Archive.list()[0] : Archive.get(id);
    if (!rec) {
      toast("No saved match to review");
      setTimeout(openNewGame, 350);
      return;
    }

    startGame({
      mode: rec.mode === "online" ? "local" : rec.mode,
      level: rec.level || settings.level,
      sideChoice: "w",
      tc: rec.tc || "inf",
      variant: rec.variant || "standard",
      startFen: rec.startFen || undefined,
      analyze: false,
      review: true,
      customs: rec.customs || null,
      roster: rec.roster || null,
    });

    // replay the recorded moves onto the archived start position
    var sans = rec.sans || [];
    for (var i = 0; i < sans.length; i++) {
      var mv = game.move(sans[i]);
      if (mv) S.fens.push(game.fen());
      else break; // SAN the engine no longer understands — stop cleanly
    }

    S.names = rec.names || null;
    S.result = rec.result;
    S.reason = rec.reason;
    S.loser = rec.loser;
    S.over = true;
    S.running = false;
    S.reviewMode = true;
    S.matchId = rec.id;
    S.analyzed = !!rec.analyzed;
    if (Array.isArray(rec.marks)) S.marks = rec.marks.slice();
    if (Array.isArray(rec.evals)) S.evals = rec.evals.slice();

    // give the player their own side so the name cards read naturally
    if (rec.mySide) { S.mySide = rec.mySide; S.orientation = rec.mySide; }
    else { S.mySide = null; S.orientation = "w"; }

    S.running = false;
    UI.setOrientation(S.orientation);
    UI.setCustoms(S.customs, game.letters);
    UI.setBoard(game.board);
    UI.setInteractive(false);
    closeGameModals();
    showTab("game");
    renderAll();

    // jump to the start of the game with the floating controls ready
    setView(0);

    // the review screen always shows the eval bar + move icons; re-run the
    // analysis only when the archive does not carry it yet
    S.analyze = true;
    if (Analyzer) {
      Analyzer.reset();
      if (!S.analyzed || S.marks.length === 0) {
        S.analyzed = false;
        S.postMatch = true;
        S.marks = [];
        S.evals = [];
        Analyzer.setEnabled(true);
        toast("Analyzing saved game\u2026");
      } else {
        // marks already stored — just paint the board state from them
        Analyzer.setEnabled(false);
        syncAnalysis();
      }
    }
    renderAll();

    var crumb = $("crumb-mode");
    if (crumb) crumb.textContent = "Review \u00B7 " + sans.length + " ply";
  }
  /**
   * Run the analysis over a finished game on demand. Real-time analysis is
   * still available as an option, but the default flow is: play, then review.
   */
  function startPostMatchAnalysis() {
    if (!S.started) return;
    if (S.analyze) { toast("Analysis is already running"); return; }
    S.analyze = true;
    S.postMatch = true;
    Analyzer.reset();
    Analyzer.setEnabled(true);
    syncAnalysis();
    renderAll();
    toast("Analyzing game\u2026");
    showTab("game");
    // a game with no moves has nothing to classify
    if (game.history().length === 0) maybeFinishPostMatch();
  }

  /** Called after every mark; persists once the whole game is classified. */
  function maybeFinishPostMatch() {
    if (!S.over) return;
    var total = game.history().length;
    var got = 0;
    for (var i = 0; i < total; i++) if (S.marks[i]) got++;
    if (got < total) return;
    if (S.analyzed && S.postMatch === false) return;

    S.postMatch = false;
    updateArchiveAnalysis();
    var el = $("go-saved");
    if (el) {
      el.hidden = false;
      el.textContent = "Analysis saved to your match history";
    }
    if (!S.analyzedOnce) {
      S.analyzedOnce = true;
      toast("Analysis complete");
    }
  }

  // ---------------------------------------------------- crazyhouse pockets -

  function renderHands() {
    var crazy = S.variant === "crazyhouse" && S.started;
    $("hand-top").hidden = !crazy;
    $("hand-bottom").hidden = !crazy;
    if (!crazy) return;
    fillHand($("hand-top"), other(S.orientation));
    fillHand($("hand-bottom"), S.orientation);
  }

  function fillHand(el, color) {
    el.innerHTML = "";
    var h = game.hands[color];
    if (!h) return;
    ["q", "r", "b", "n", "p"].forEach(function (t) {
      if (!h[t]) return;
      var b = document.createElement("button");
      b.className =
        "hand-chip" + (S.dropType === t && game.turn === color && myTurn() ? " active" : "");
      b.title = "Drop " + t.toUpperCase();
      var img = document.createElement("img");
      img.src = Themes.pieceUrl(settings.pieces, color + t);
      img.alt = t.toUpperCase();
      b.appendChild(img);
      var c = document.createElement("span");
      c.className = "hand-count";
      c.textContent = h[t];
      b.appendChild(c);
      b.addEventListener("click", function () { pickHand(color, t); });
      el.appendChild(b);
    });
  }

  function dropTargets(t) {
    var moves = game.moves();
    var out = [], seen = {};
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i];
      if (m.drop !== t || seen[m.to]) continue;
      seen[m.to] = true;
      out.push({ sq: m.to, capture: false });
    }
    return out;
  }

  function pickHand(color, t) {
    if (!S.started || S.over || S.viewPly != null) return;
    if (!myTurn() || game.turn !== color) return;
    if (S.dropType === t) {
      S.dropType = null;
      UI.deselect();
      renderHands();
      return;
    }
    S.dropType = t;
    UI.setDropMode(dropTargets(t), t);
    renderHands();
  }

  function onDeselectDrop() {
    if (S.dropType == null) return;
    S.dropType = null;
    renderHands();
  }

  // -------------------------------------------------------- game lifecycle -

  function startGame(cfg) {
    var tc = parseTC(cfg.tc);
    S.mode = cfg.mode;
    S.level = cfg.level || settings.level;
    S.tc = cfg.tc;
    S.inc = tc.inc;
    S.clocks = { w: tc.base, b: tc.base };
    // settings must win over S.variant: DEFAULTS seeds S.variant with
    // "standard", which is truthy and would otherwise shadow the saved pick
    S.variant = cfg.variant || settings.variant || S.variant || "standard";
    S.analyze = cfg.analyze != null ? !!cfg.analyze : !!settings.analyze;
    S.startFen = cfg.startFen || E.startFen(S.variant);
    S.marks = [];
    S.evals = [];
    S.matchId = null;
    S.analyzed = false;
    S.reviewMode = !!cfg.review;
    S.postMatch = false;
    S.analyzedOnce = false;
    S.dropType = null;
    S.started = true;
    S.over = false;
    S.result = S.reason = S.loser = null;
    S.thinking = false;
    S.viewPly = null;
    S.viewGame = null;
    S.awaitingState = false;
    S.pendingTb = null;
    S.onlineNames = null;
    S.tcInf = tc.base === Infinity;
    S.running = tc.base !== Infinity;
    // Workshop pieces travel with the game so replay/review can rebuild them
    S.customs = cfg.customs || null;
    S.roster = cfg.roster || null;
    if (S.variant === "custom" && !S.customs) S.customs = [];
    if (S.customs && S.customs.length) S.variant = "custom";

    game = new E.ChessGame(S.startFen, {
      variant: S.variant,
      customs: S.customs || [],
      roster: S.roster || null,
    });
    S.startFen = game.fen(); // roster swap is already applied
    S.fens = [S.startFen];
    AI.cancel();

    if (Analyzer) {
      Analyzer.reset();
      Analyzer.setEnabled(S.analyze);
    }

    if (S.mode === "ai") {
      S.mySide = cfg.sideChoice === "rand"
        ? (Math.random() < 0.5 ? "w" : "b")
        : cfg.sideChoice;
      S.hostSide = null;
      S.orientation = S.mySide;
    } else if (S.mode === "local") {
      S.mySide = null;
      S.hostSide = null;
      S.orientation = "w";
    } else {
      S.hostSide = cfg.hostSide;
      S.mySide = cfg.hostSide;
      S.orientation = cfg.hostSide;
      Net.setHostSide(cfg.hostSide);
      S.onlineNames = {};
      S.onlineNames[cfg.hostSide] = Net.myName();
      S.onlineNames[other(cfg.hostSide)] = cfg.guestName || "\u2026";
    }

    newTurnClock();
    UI.setOrientation(S.orientation);
    // custom letters must be registered before the first paint
    UI.setCustoms(S.customs, game.letters);
    UI.setBoard(game.board);
    UI.setHighlights({ selected: null, targets: [], lastMove: null, check: null });
    UI.setInteractive(myTurn());

    closeGameModals();
    $("tab-chat").hidden = S.mode !== "online";
    $("room-line").hidden = S.mode !== "online";
    if (S.mode === "online") $("room-code-side").textContent = Net.code() || "------";
    showTab("game");
    renderAll();
    syncAnalysis();

    Sound.start();
    if (S.mode === "online" && Net.isHost()) broadcastState();
    maybeScheduleAI();
  }

  /**
   * Read the draft.html setup. Consumed once — the key is cleared so a plain
   * reload does not silently restart the same custom match.
   * @returns {?{customs:Array,roster:Object,tc:string,mode:string}}
   */
  function loadCustomMatch() {
    var raw = null;
    try { raw = global.localStorage.getItem("chess.custommatch"); } catch (e) { return null; }
    if (!raw) return null;
    try { global.localStorage.removeItem("chess.custommatch"); } catch (e2) {}
    var cfg;
    try { cfg = JSON.parse(raw); } catch (e3) { return null; }
    if (!cfg || !Array.isArray(cfg.customs) || !cfg.customs.length) return null;
    if (Date.now() - (cfg.ts || 0) > 30 * 60 * 1000) return null; // stale draft
    return cfg;
  }

  /** Host-side rematch: swap colours and re-seat everyone. */
  function hostRematch() {
    var oldHost = S.hostSide;
    var oldGuest = other(oldHost);
    var guest = S.onlineNames ? S.onlineNames[oldGuest] : null;
    S.hostSide = oldGuest;
    Net.setHostSide(S.hostSide);
    if (guest) Net.setSide(guest, oldHost);
    startGame({
      mode: "online",
      tc: S.tc,
      hostSide: S.hostSide,
      guestName: guest,
      variant: S.variant,
      analyze: S.analyze,
    });
  }

  function rematch() {
    if (S.mode === "online") {
      if (!Net.isHost()) { Net.send({ type: "rematch" }); toast("Rematch requested"); return; }
      hostRematch();
      return;
    }
    startGame({
      mode: S.mode,
      level: S.level,
      sideChoice: S.mode === "ai" ? other(S.mySide) : settings.side,
      tc: S.tc,
      variant: S.variant,
      analyze: S.analyze,
    });
    if (S.mode === "ai") toast("You are playing " + colorName(S.mySide) + " this game");
  }

  function backToIdle() {
    AI.cancel();
    S.started = false;
    S.over = false;
    S.thinking = false;
    S.mySide = null;
    S.hostSide = null;
    S.onlineNames = null;
    S.viewPly = null;
    S.viewGame = null;
    S.running = false;
    S.marks = [];
    S.evals = [];
    S.dropType = null;
    S.reviewMode = false;
    S.postMatch = false;
    S.analyzedOnce = false;
    S.analyzed = false;
    S.matchId = null;
    S.names = null;
    S.result = S.reason = S.loser = null;
    game = new E.ChessGame();
    S.fens = [E.START_FEN];
    S.analyze = false;
    S.startFen = E.START_FEN;
    S.orientation = "w";
    lastEval = null;
    if (Analyzer) {
      Analyzer.reset();
      Analyzer.setEnabled(false);
    }
    var crumb = $("crumb-mode");
    if (crumb) crumb.textContent = "Game";
    UI.setBoard(game.board);
    UI.setHighlights({ selected: null, targets: [], lastMove: null, check: null });
    UI.setInteractive(false);
    $("tab-chat").hidden = true;
    $("room-line").hidden = true;
    showTab("game");
    renderAll();
  }

  // ---------------------------------------------------------- game over ----

  function winnerOf(result) {
    if (result === "1-0") return "w";
    if (result === "0-1") return "b";
    return null;
  }

  function resultHeadline() {
    var w = winnerOf(S.result);
    if (!w) return "Draw";
    return nameOf(w) + " wins";
  }

  function reasonLabel() {
    switch (S.reason) {
      case "checkmate": return "Checkmate";
      case "stalemate": return "Stalemate";
      case "insufficient": return "Insufficient material";
      case "threefold": return "Threefold repetition";
      case "fifty": return "Fifty-move rule";
      case "agreement": return "Draw by agreement";
      case "resign": return S.loser != null ? nameOf(S.loser) + " resigned" : "Resigned";
      case "timeout": return S.loser != null ? nameOf(S.loser) + " lost on time" : "Flag fell";
      case "exploded": return "King exploded";
      case "hill": return "King reached the hill";
      case "threecheck": return "Three checks delivered";
      case "arrival": return S.result === "1/2-1/2"
        ? "Both kings reached the 8th"
        : "King reached the 8th rank";
      case "horde": return "The horde was wiped out";
      default: return "Game over";
    }
  }

  /* ======================================================= rating ====== */

  /**
   * Achievement bonuses for a win (house rules, added to the base +10):
   *   +5 checkmate — you delivered the mate yourself
   *   +5 clean sheet — your opponent captured none of your material
   *   +3 quick strike — decided within 20 moves (40 plies)
   */
  function winBonus() {
    var b = 0;
    if (S.reason === "checkmate") b += 5;
    var hist = game.history();
    var w = winnerOf(S.result);
    var lostNothing = true;
    for (var i = 0; i < hist.length; i++) {
      if (hist[i].captured && hist[i].color !== w) { lostNothing = false; break; }
    }
    if (lostNothing) b += 5;
    if (hist.length > 0 && hist.length <= 40) b += 3;
    return b;
  }

  /** The opponent's rating for this pool, or null when unrated. */
  function opponentRating(pool) {
    if (!global.Profile) return null;
    if (S.mode === "ai") return Profile.opponentForLevel(S.level);
    if (S.mode === "online") {
      // the handshake exchanges the whole ratings map — pick this pool
      var r = S.oppRatings;
      if (r && typeof r === "object") return typeof r[pool] === "number" ? r[pool] : null;
      return typeof r === "number" ? r : null;
    }
    return null; // hot-seat has one player — unrated
  }

  /** Apply the house rating rules; result is kept on S.rating. */
  function rateGame() {
    S.rating = null;
    if (!global.Profile || !S.started) return null;
    if (S.mySide == null) return null; // spectators stay unrated
    var pool = Profile.poolForTc(S.tc);
    if (!pool) return null;
    var opp = opponentRating(pool);
    if (opp == null) return null;
    var score = S.result === "1/2-1/2" ? 0.5 : winnerOf(S.result) === S.mySide ? 1 : 0;
    var bonus = score === 1 ? winBonus() : 0;
    var r = Profile.recordResult(pool, score, opp, bonus);
    r.pool = pool;
    // Event Shop crowns: 15 for a win (20 when it was an upset), 6 drawn,
    // 2 for turning up — banked alongside the rating change
    r.coins = score === 1 ? (opp > r.before ? 20 : 15) : score === 0.5 ? 6 : 2;
    Profile.addCoins(r.coins);
    S.rating = r;
    return r;
  }

  function showGameOver() {
    if (!S.over) return;
    var w = winnerOf(S.result);
    $("go-icon").textContent = !w ? "\u00BD" : w === "w" ? "\u2654" : "\u265A";
    $("go-title").textContent = !w ? "Draw" : nameOf(w) + " wins";
    $("go-sub").textContent = reasonLabel();

    // house rating rules — show exactly what the game was worth
    var rt = $("go-rating");
    if (rt) {
      if (S.rating) {
        var cap = S.rating.pool.charAt(0).toUpperCase() + S.rating.pool.slice(1);
        rt.hidden = false;
        rt.textContent = cap + " " + S.rating.before + " \u2192 " + S.rating.rating +
          "  (" + (S.rating.delta >= 0 ? "+" : "") + S.rating.delta +
          (S.rating.bonus ? ", +" + S.rating.bonus + " bonus" : "") + ")" +
          (S.rating.coins ? " · +" + S.rating.coins + " crowns" : "");
      } else {
        rt.hidden = true;
      }
    }

    // no point re-running analysis that already exists
    var analyzeBtn = $("btn-go-analyze");
    analyzeBtn.hidden = S.analyze;
    var saved = $("go-saved");
    if (S.matchId) {
      saved.hidden = false;
      saved.textContent = S.analyzed
        ? "Saved to your match history \u2014 analyzed"
        : "Saved to your match history";
    } else {
      saved.hidden = true;
    }

    openModal("modal-gameover");
  }

  function endGame(result, reason, info) {
    if (S.over) return;
    info = info || {};
    S.over = true;
    S.result = result;
    S.reason = reason;
    S.loser = info.loser != null ? info.loser : (result === "1-0" ? "b" : result === "0-1" ? "w" : null);
    S.running = false;
    S.thinking = false;

    AI.cancel();
    UI.setInteractive(false);
    renderStatus();
    renderClocks();
    renderThinking();
    renderActions();
    refreshHighlights();

    addChat(resultHeadline() + " \u2014 " + reasonLabel(), null, true);

    rateGame(); // house Elo rules — before saveMatch so the record keeps it
    saveMatch();

    if (settings.sound) {
      var w = winnerOf(result);
      var iWon = w != null && (S.mode === "local" ? false : w === S.mySide);
      if (iWon) Sound.win();
      else Sound.end();
    }

    setTimeout(showGameOver, 450);
    if (S.mode === "online" && Net.isHost()) broadcastState();
  }

  /**
   * Persist the finished game to the lobby's match archive so it can be
   * replayed (with its analysis) later. Returns the stored id or null.
   */
  function saveMatch() {
    if (!global.Archive || !S.started) return null;
    // Online games are recorded on whichever side was actually playing;
    // spectators still get a record but with mySide = null.
    var names = S.onlineNames
      ? { w: S.onlineNames.w, b: S.onlineNames.b }
      : { w: null, b: null };
    if (S.mode === "ai") {
      names = { w: null, b: null };
      names[S.mySide || "w"] = "You";
      names[S.mySide === "w" ? "b" : "w"] = "Computer";
    } else if (S.mode === "local") {
      names = { w: "White", b: "Black" };
    }

    var id = Archive.add({
      ts: Date.now(),
      mode: S.mode,
      variant: S.variant,
      tc: S.tc,
      level: S.mode === "ai" ? S.level : null,
      result: S.result,
      reason: S.reason,
      loser: S.loser,
      names: names,
      mySide: S.mySide,
      rating: S.rating || null,
      startFen: S.startFen,
      sans: game.history().map(function (m) { return m.san; }),
      marks: S.marks.slice(),
      evals: S.evals.slice(),
      analyzed: !!S.analyze,
      // Workshop pieces: without these the archived board cannot be rebuilt
      customs: S.customs && S.customs.length ? S.customs : null,
      roster: S.roster || null,
    });

    S.matchId = id;
    S.analyzed = !!S.analyze;
    return id;
  }

  /** Re-persist the archive entry once a post-match analysis has run. */
  function updateArchiveAnalysis() {
    if (!global.Archive || !S.matchId) return;
    Archive.update(S.matchId, {
      marks: S.marks.slice(),
      evals: S.evals.slice(),
      analyzed: true,
    });
    S.analyzed = true;
  }

  // ------------------------------------------------------ takeback / draw --

  function performTakeback(requester) {
    if (S.analyze) return false; // analysis trail must stay intact
    if (game.ply() === 0) return false;
    AI.cancel();
    S.thinking = false;

    var undone = 0;
    if (S.mode === "local") {
      game.undo();
      undone = 1;
    } else {
      while (game.ply() > 0 && (undone === 0 || game.turn !== requester)) {
        game.undo();
        undone++;
      }
    }
    if (!undone) return false;

    S.fens = S.fens.slice(0, game.ply() + 1);
    if (S.viewPly != null) {
      S.viewPly = null;
      S.viewGame = null;
    }
    newTurnClock(); // the side to move may have changed — restart the clock

    UI.setBoard(game.board);
    UI.setHighlights({ selected: null, targets: [], lastMove: null, check: null });
    UI.setInteractive(myTurn());
    renderAll();
    Sound.move();
    return true;
  }

  function requestTakeback() {
    if (!S.started || S.over || game.ply() === 0) return;
    if (S.analyze) {
      toast("Takebacks are off while analyzing");
      return;
    }
    if (S.mode === "online") {
      if (S.mySide == null) return;
      askConfirm("Request a takeback?", function () {
        if (Net.isHost()) {
          S.pendingTb = S.hostSide; // the requester's colour decides the rewind
          Net.broadcast({ type: "tb-request" });
          toast("Takeback requested");
        } else {
          Net.send({ type: "tb-request" });
          toast("Takeback requested");
        }
      });
      return;
    }
    askConfirm("Take back the last move" + (S.mode === "ai" ? "?" : "?"), function () {
      performTakeback(S.mode === "ai" ? S.mySide : game.turn);
      if (S.mode === "ai") maybeScheduleAI();
      renderActions();
    });
  }

  function materialScore() {
    // white-positive, in pawns
    var s = 0;
    game.history().forEach(function (m) {
      if (!m.captured) return;
      s += (m.color === "w" ? 1 : -1) * (V[m.captured.toUpperCase()] || 0);
    });
    return s;
  }

  function aiAcceptsDraw() {
    var aiMat = S.mySide === "w" ? materialScore() : -materialScore();
    // stronger engines only accept when they are actually worse off
    var threshold = S.level >= 7 ? -1 : S.level >= 5 ? -0.5 : 0.5;
    return aiMat <= threshold;
  }

  function requestDraw() {
    if (!S.started || S.over) return;
    if (S.mode === "online") {
      if (S.mySide == null) return;
      askConfirm("Offer a draw?", function () {
        if (Net.isHost()) Net.broadcast({ type: "draw-offer", from: Net.myName() });
        else Net.send({ type: "draw-offer" });
        toast("Draw offer sent");
      });
      return;
    }
    if (S.mode === "local") {
      askConfirm("Agree to a draw?", function () {
        endGame("1/2-1/2", "agreement", {});
      });
      return;
    }
    askConfirm("Offer a draw to the computer?", function () {
      if (aiAcceptsDraw()) endGame("1/2-1/2", "agreement", {});
      else toast("Computer declined the draw");
    });
  }

  function requestResign() {
    if (!S.started || S.over) return;
    if (S.mode === "local") {
      askConfirm(colorName(game.turn) + " resigns?", function () {
        endGame(game.turn === "w" ? "0-1" : "1-0", "resign", { loser: game.turn });
      });
      return;
    }
    if (S.mySide == null) return;
    askConfirm("Resign the game?", function () {
      if (S.mode === "online" && !Net.isHost()) {
        Net.send({ type: "resign" });
        return;
      }
      endGame(S.mySide === "w" ? "0-1" : "1-0", "resign", { loser: S.mySide });
    });
  }

  // ---------------------------------------------------------------- AI -----

  function maybeScheduleAI() {
    if (S.mode !== "ai" || S.over || !S.started || S.viewPly != null) return;
    if (S.reviewMode) return;
    // spec §1 — the AI is bypass-locked for custom pieces: their dynamic
    // timelines would pathfind-loop and crash the static evaluation.
    if (S.variant === "custom" || (S.customs && S.customs.length)) {
      S.mode = "local";
      renderPlayers();
      renderActions();
      return;
    }
    if (game.turn === S.mySide) return;

    S.thinking = true;
    renderThinking();
    var fenAtRequest = game.fen();

    AI.getMove(fenAtRequest, S.level, function (mv) {
      S.thinking = false;
      renderThinking();
      if (S.mode !== "ai" || S.over || !S.started) return;
      if (game.fen() !== fenAtRequest) return; // position changed under us
      if (!mv) return;
      if (mv.drop != null) {
        commitMove(-1, E.squareToIndex(mv.to), null, mv.drop);
        return;
      }
      commitMove(E.squareToIndex(mv.from), E.squareToIndex(mv.to), mv.promotion);
    }, { variant: S.variant });
  }

  // ------------------------------------------------------------ online -----

  function currentState() {
    return {
      moves: game.history().map(function (m) { return m.san; }),
      clocks: { w: S.clocks.w, b: S.clocks.b },
      started: S.started,
      over: S.over,
      result: S.result,
      reason: S.reason,
      loser: S.loser,
      tc: S.tc,
      hostSide: S.hostSide,
      names: S.onlineNames,
      variant: S.variant,
      startFen: S.startFen,
      analyze: S.analyze,
      // Workshop pieces: the guest rebuilds the board from these
      customs: S.customs && S.customs.length ? S.customs : null,
      roster: S.roster || null,
    };
  }

  function broadcastState() {
    if (S.mode === "online" && Net.isHost()) {
      Net.broadcast({ type: "state", state: currentState() });
    }
  }

  function sanList() {
    return game.history().map(function (m) { return m.san; }).join(" ");
  }

  function applyState(st) {
    if (!st) return;
    S.awaitingState = false;
    closeModal("modal-assembly"); // the assembled game is starting

    // we are a guest — this is an online game
    S.mode = "online";
    if (st.tc) S.tc = st.tc;
    S.inc = parseTC(S.tc).inc;
    if (st.hostSide) S.hostSide = st.hostSide;
    if (st.names) S.onlineNames = st.names;

    // variant / start position / analysis (host is authoritative)
    var newVariant = st.variant || S.variant || "standard";
    var newStartFen = st.startFen || E.startFen(newVariant);
    var newAnalyze = st.analyze != null ? !!st.analyze : S.analyze;
    if (st.customs && st.customs.length) {
      S.customs = st.customs;
      S.roster = st.roster || null;
      newVariant = "custom";
      S.variant = "custom";
    }
    var variantChanged = newVariant !== S.variant || newStartFen !== S.startFen;
    var analyzeChanged = newAnalyze !== S.analyze;
    S.variant = newVariant;
    S.startFen = newStartFen;
    S.analyze = newAnalyze;
    if (analyzeChanged && Analyzer) {
      Analyzer.setEnabled(S.analyze);
      if (!S.analyze) S.marks = [];
    }
    if (variantChanged) S.marks = [];

    // determine our own colour from the name map; if the host renamed us
    // (duplicate names) keep the side the host assigned at connect time
    if (S.mode === "online") {
      var me = Net.myName();
      var side = st.names ? (st.names.w === me ? "w" : st.names.b === me ? "b" : null) : null;
      S.mySide = side || S.mySide;
    }

    var incoming = (st.moves || []).join(" ");
    var identical = S.started && !variantChanged && incoming === sanList();

    if (identical) {
      // just refresh clocks / result — no need to rebuild the position
      S.clocks = { w: st.clocks.w, b: st.clocks.b };
      newTurnClock();
      if (st.over && !S.over) {
        endGame(st.result, st.reason, { loser: st.loser });
      } else {
        renderClocks();
        renderPlayers();
        renderStatus();
      }
      if (analyzeChanged) syncAnalysis();
      return;
    }

    // full rebuild
    S.started = !!st.started;
    S.over = !!st.over;
    S.result = st.result;
    S.reason = st.reason;
    S.loser = st.loser;
    S.clocks = { w: st.clocks.w, b: st.clocks.b };
    S.viewPly = null;
    S.viewGame = null;
    S.thinking = false;
    S.running = S.started && !S.over && S.tc !== "inf";
    S.marks = [];
    S.dropType = null;

    game = new E.ChessGame(S.startFen, {
      variant: S.variant,
      customs: S.customs || [],
      roster: null, // the host already applied it — startFen has the letters
    });
    S.fens = [S.startFen];
    (st.moves || []).forEach(function (san) {
      var mv = game.move(san);
      if (mv) S.fens.push(game.fen());
    });

    if (S.mySide) S.orientation = S.mySide;
    newTurnClock();

    UI.setOrientation(S.orientation);
    UI.setCustoms(S.customs, game.letters);
    UI.setBoard(game.board);
    UI.setHighlights({ selected: null, targets: [], lastMove: null, check: null });
    UI.setInteractive(myTurn());

    $("tab-chat").hidden = false;
    $("room-line").hidden = false;
    $("room-code-side").textContent = Net.code() || "------";

    renderAll();
    syncAnalysis();
    if (S.over) setTimeout(showGameOver, 300);
    else if (S.mode === "ai") maybeScheduleAI();
  }

  function handleHostMessage(data) {
    var m = data.msg;
    switch (m.type) {
      case "move": {
        var ok = false;
        if (data.side && data.side === game.turn && !S.over && S.started) {
          if (m.drop != null) {
            ok = commitMove(-1, E.squareToIndex(m.to), null, m.drop);
          } else {
            ok = commitMove(E.squareToIndex(m.from), E.squareToIndex(m.to), m.promotion);
          }
        }
        // reject (or accept) — sync every guest either way
        broadcastState();
        break;
      }
      case "chat":
        addChat(data.from || "Guest", String(m.text || "").slice(0, 200));
        Net.broadcast({ type: "chat", from: data.from, text: String(m.text || "").slice(0, 200) });
        break;
      case "resign":
        if (data.side && !S.over) {
          endGame(data.side === "w" ? "0-1" : "1-0", "resign", { loser: data.side });
        }
        break;
      case "draw-offer":
        askConfirm((data.from || "Opponent") + " offers a draw. Accept?", function () {
          endGame("1/2-1/2", "agreement", {});
        }, function () {
          Net.broadcast({ type: "draw-answer", accept: false });
        });
        Net.broadcast({ type: "system", text: (data.from || "Opponent") + " offered a draw" });
        break;
      case "draw-answer":
        if (m.accept) endGame("1/2-1/2", "agreement", {});
        else toast("Draw declined");
        break;
      case "tb-request":
        askConfirm((data.from || "Opponent") + " requests a takeback. Accept?", function () {
          if (performTakeback(data.side)) broadcastState();
        }, function () {
          Net.broadcast({ type: "tb-answer", accept: false });
        });
        break;
      case "tb-answer":
        if (m.accept) {
          if (performTakeback(S.pendingTb || other(S.hostSide))) broadcastState();
        } else {
          toast("Takeback declined");
        }
        S.pendingTb = null;
        break;
      case "rematch":
        if (S.over) hostRematch();
        break;
      // ---- custom bundle handshake (spec §6) ----
      case "bundle-request": {
        if (!S.customMatch || !global.Bundle) break;
        var pay = Bundle.buildPayload(S.customMatch.customs, bundleAuthor());
        Net.broadcast(pay);
        break;
      }
      case "lobby-ready":
        // both sides hold the bundle — now they assemble their armies
        if (S.bundleWait) {
          S.bundleWait = false;
          clearTimeout(S.bundleWatch);
          Net.broadcast(Bundle.ready());
          openAssembly();
        }
        break;
      case "assembly": {
        // the guest's finished half of the board
        var gside = data.side === "w" || data.side === "b" ? data.side : m.side;
        if (gside !== "w" && gside !== "b") break;
        var gb = Array.isArray(m.back) ? m.back.slice()
          : typeof m.back === "string" ? m.back : null;
        var gp = Array.isArray(m.pawns) ? m.pawns.slice()
          : typeof m.pawns === "string" ? m.pawns : null;
        if (!gb || !gp) break;
        asm.guest = { side: gside, back: gb, pawns: gp };
        if (asm.self) startAssembled();
        break;
      }
      case "bundle-failure":
        S.bundleWait = false;
        clearTimeout(S.bundleWatch);
        toast((data.from || "Opponent") + " declined the piece bundle");
        Net.broadcast({ type: "system", text: "Custom match cancelled — bundle declined" });
        closeModal("modal-room");
        break;
      default:
        break;
    }
  }

  function handleGuestMessage(data) {
    var m = data.msg;
    switch (m.type) {
      case "welcome":
        if (m.side === "w" || m.side === "b") S.mySide = m.side;
        S.myName = m.you;
        closeModal("modal-reconnect");
        if (m.state) applyState(m.state);
        break;
      case "state":
        applyState(m.state);
        closeModal("modal-reconnect");
        break;
      case "clock":
        if (S.started && !S.over && m.clocks) {
          S.clocks = { w: m.clocks.w, b: m.clocks.b };
          newTurnClock();
          renderClocks();
        }
        break;
      case "chat":
        addChat(m.from || "Host", String(m.text || ""));
        break;
      case "draw-offer":
        askConfirm((m.from || "Opponent") + " offers a draw. Accept?", function () {
          Net.send({ type: "draw-answer", accept: true });
          endGame("1/2-1/2", "agreement", {});
        }, function () {
          Net.send({ type: "draw-answer", accept: false });
        });
        break;
      case "draw-answer":
        if (m.accept) endGame("1/2-1/2", "agreement", {});
        else toast("Draw declined");
        break;
      case "tb-request":
        askConfirm("Opponent requests a takeback. Accept?", function () {
          Net.send({ type: "tb-answer", accept: true });
        }, function () {
          Net.send({ type: "tb-answer", accept: false });
        });
        break;
      case "tb-answer":
        if (m.accept) toast("Takeback accepted");
        else toast("Takeback declined");
        break;
      case "system":
        toast(m.text || "");
        addChat(m.text || "", null, true);
        break;
      // ---- custom bundle handshake (spec §6) ----
      case "bundle-manifest":
        onBundleManifest(m);
        break;
      case "bundle-payload":
        onBundlePayload(m);
        break;
      case "lobby-ready":
        // the host holds the bundle too — time to assemble our army
        openAssembly();
        break;
      default:
        break;
    }
  }

  /* --------------------------------------- custom bundle (spec §6) ----- */

  function bundleAuthor() {
    return (S.onlineNames && (S.onlineNames.w || S.onlineNames.b)) ||
           Net.myName() || "Opponent";
  }

  /**
   * spec §6 phase 1 insurance: keep re-announcing the manifest until the
   * guest asks for the data. A single broadcast lost while the connection
   * settles would otherwise leave both players staring at a waiting screen.
   */
  function armBundleWatchdog() {
    clearTimeout(S.bundleWatch);
    var tries = 0;
    function tick() {
      if (!S.bundleWait || !S.customMatch || !global.Bundle) return;
      if (tries++ >= 5) return;
      Net.broadcast(Bundle.buildManifest(S.customMatch.customs, bundleAuthor()));
      S.bundleWatch = setTimeout(tick, 4000);
    }
    S.bundleWatch = setTimeout(tick, 4000);
  }

  /** Phase 1 (guest): cached hash means skip straight to ready. */
  function onBundleManifest(msg) {
    if (!global.Bundle) return;
    if (Bundle.isCached(msg.hash)) {
      var ps = Bundle.cachedPieces && Bundle.cachedPieces(msg.hash);
      if (ps) {
        S.customs = ps; // rebuild the pool without re-downloading
        Net.send(Bundle.ready());
        toast("Bundle already cached — no download needed");
        return;
      }
      // stale cache entry (old format / pruned storage) — fetch it again
    }
    Net.send({ type: Bundle.MSG.REQUEST, bundleId: msg.bundleId, hash: msg.hash });
  }

  /** Phase 3+4 (guest): validate, then ask the player before importing. */
  function onBundlePayload(msg) {
    if (!global.Bundle) return;
    var res = Bundle.validate(msg);

    $("bundle-title").textContent = "Opponent custom piece bundle received";
    $("bundle-sub").textContent =
      (msg.pieces && msg.pieces.length ? msg.pieces.length + " piece" +
        (msg.pieces.length === 1 ? "" : "s") : "Bundle") +
      " from " + (msg.author || "your opponent");

    var list = $("bundle-list");
    list.innerHTML = "";
    if (res.ok) {
      res.pieces.forEach(function (p) {
        var li = document.createElement("li");
        var nm = document.createElement("b");
        nm.textContent = p.name;
        var mv = document.createElement("small");
        mv.textContent = summarizePiece(p) + " · " + Pieces.value(p) + " pts";
        li.appendChild(nm);
        li.appendChild(mv);
        list.appendChild(li);
      });
      $("bundle-status").textContent = "Validated — 3-pass security check passed.";
      $("bundle-actions").hidden = false;
    } else {
      $("bundle-status").textContent = "Rejected: " + res.reason;
      $("bundle-actions").hidden = true;
      Net.send(Bundle.failure(res.reason));
      setTimeout(function () { closeModal("modal-bundle"); }, 1800);
      toast("Bundle rejected — " + res.reason);
      return;
    }

    $("btn-bundle-accept").onclick = function () {
      var again = Bundle.importBundle(msg, res);
      closeModal("modal-bundle");
      if (!again.ok) {
        Net.send(Bundle.failure(again.reason));
        toast("Could not save the bundle — " + again.reason);
        return;
      }
      S.customs = res.pieces; // the assembly pool — host letter order
      Net.send(Bundle.ready());
      toast("Bundle accepted and imported");
    };
    $("btn-bundle-decline").onclick = function () {
      closeModal("modal-bundle");
      Net.send(Bundle.failure("declined by player"));
      toast("Bundle declined");
      backToIdle();
    };

    openModal("modal-bundle");
    Sound.notify();
  }

  function summarizePiece(p) {
    var tl = p.timeline || [];
    var names = [];
    for (var i = 0; i < tl.length; i++) {
      var found = null;
      var all = (global.Pieces && Pieces.ACTIONS) || [];
      for (var j = 0; j < all.length; j++) if (all[j].type === tl[i].type) found = all[j];
      names.push(found ? found.label : tl[i].type);
    }
    return names.join(" + ") || "no movement";
  }

  /* ---------------------------------------- army assembly (online) ----- */

  // After the bundle syncs, BOTH players get a popup with their own half of
  // the board (pawn rank on top, back rank at the bottom — their colour's
  // orientation) and a pool of standard + Workshop pieces at the bottom.
  // A drop replaces exactly ONE square (square→square swaps, back to the
  // pool clears it) — there is no replace-all mechanism here. The king's
  // square is locked. The host merges both arrangements into the start FEN.
  var asm = {
    side: null, back: null, pawns: null,
    ready: false, self: null, guest: null, drag: null,
    full: false, localCfg: null, w: null, b: null,
  };

  function asmCustoms() {
    return S.customs || (S.customMatch && S.customMatch.customs) || [];
  }

  /** Board letters for this match, in pool order (upper = white). */
  function asmLetters() {
    return E.assignCustomLetters(asmCustoms().length);
  }

  /** Pool letters: my colour online, colourless locally (the row decides). */
  function asmLetter(type) {
    if (asm.full) return type;
    return asm.side === "w" ? type : type.toLowerCase();
  }

  function asmDefFor(letter) {
    var i = asmLetters().indexOf(String(letter).toUpperCase());
    return i >= 0 ? asmCustoms()[i] : null;
  }

  function asmImgSrc(letter, def) {
    if (def) return def.icon || "";
    var up = String(letter).toUpperCase();
    var color = String(letter) === up ? "w" : "b";
    return Themes.pieceUrl(settings.pieces || Themes.DEFAULT_PIECES, color + up.toLowerCase());
  }

  function asmStatus(text) {
    var el = $("asm-status");
    el.textContent = text;
    el.hidden = false;
  }

  function openAssembly(opts) {
    if (!$("modal-assembly")) return;
    opts = opts || {};
    asm.full = !!opts.full; // local play: the WHOLE board, both armies
    asm.localCfg = opts.cfg || null;
    asm.side = S.mySide || (S.customMatch && S.customMatch.hostSide) || "w";
    if (asm.side !== "w" && asm.side !== "b") asm.side = "w";
    asm.ready = false;
    asm.self = null;
    asm.guest = null;
    asm.drag = null;

    if (asm.full) {
      asm.w = { back: "RNBQKBNR".split(""), pawns: "PPPPPPPP".split("") };
      asm.b = { back: "rnbqkbnr".split(""), pawns: "pppppppp".split("") };
      $("asm-sub").textContent =
        "Drag pieces onto either side \u2014 both armies are yours to set up. The kings stay put.";
      $("asm-ready").innerHTML = '<i data-lucide="swords"></i>Start game';
    } else {
      var up = asm.side === "w";
      asm.back = (up ? "RNBQKBNR" : "rnbqkbnr").split("");
      asm.pawns = new Array(8).fill(up ? "P" : "p");
      $("asm-sub").textContent =
        "Drag pieces from the pool onto your side \u2014 only your half is shown. Your king stays put.";
      $("asm-ready").innerHTML = '<i data-lucide="check"></i>Ready';
    }
    if (global.lucide) global.lucide.createIcons();

    $("asm-status").hidden = true;
    $("asm-ready").disabled = false;
    $("asm-ready").onclick = asmReady;
    $("asm-board").classList.remove("busy");
    $("asm-pool-wrap").classList.remove("busy");
    asmRenderBoard();
    asmRenderPool();
    openModal("modal-assembly");
  }

  /** Which of the four setup banks a full-board row maps to (null = mid-board). */
  function fullBank(row) {
    if (row === 0) return asm.b.back;
    if (row === 1) return asm.b.pawns;
    if (row === 6) return asm.w.pawns;
    if (row === 7) return asm.w.back;
    return null;
  }

  /** Pieces take the colour of the row they land on (rows 0-1 black). */
  function caseFor(row, letter) {
    var up = String(letter || "").toUpperCase();
    if (!up) return "";
    return row <= 1 ? up.toLowerCase() : up;
  }

  function asmFill(cell, ch) {
    if (!ch) return;
    var img = document.createElement("img");
    img.src = asmImgSrc(ch, asmDefFor(ch));
    img.alt = "";
    img.draggable = false;
    cell.appendChild(img);
  }

  function asmRenderBoard() {
    var board = $("asm-board");
    board.innerHTML = "";
    if (asm.full) {
      // the whole board: black's two ranks on top, white's at the bottom
      var allRows = [asm.b.back, asm.b.pawns, null, null, null, null,
                     asm.w.pawns, asm.w.back];
      allRows.forEach(function (bank, r) {
        for (var c = 0; c < 8; c++) {
          var fc = document.createElement("div");
          fc.className = "asm-cell " + ((r + c) % 2 === 0 ? "l" : "d");
          fc.dataset.row = String(r);
          fc.dataset.col = String(c);
          if ((r === 0 || r === 7) && c === 4) fc.classList.add("locked"); // kings
          asmFill(fc, bank ? bank[c] : "");
          fc.addEventListener("pointerdown", onAsmCellDown);
          board.appendChild(fc);
        }
      });
      return;
    }
    // visual rows: my pawn rank on top, my back rank at the bottom
    [asm.pawns, asm.back].forEach(function (bank, r) {
      for (var vc = 0; vc < 8; vc++) {
        // black sees the board mirrored — its a-file sits on the right
        var col = asm.side === "w" ? vc : 7 - vc;
        var cell = document.createElement("div");
        cell.className = "asm-cell " + ((r + vc) % 2 === 0 ? "l" : "d");
        cell.dataset.row = String(r);
        cell.dataset.col = String(col);
        if (r === 1 && col === 4) cell.classList.add("locked"); // the king
        var ch = bank[col];
        if (ch) {
          var img = document.createElement("img");
          img.src = asmImgSrc(ch, asmDefFor(ch));
          img.alt = "";
          img.draggable = false;
          cell.appendChild(img);
        }
        cell.addEventListener("pointerdown", onAsmCellDown);
        board.appendChild(cell);
      }
    });
  }

  function asmRenderPool() {
    var pool = $("asm-pool");
    pool.innerHTML = "";
    var names = { P: "Pawn", N: "Knight", B: "Bishop", R: "Rook", Q: "Queen" };
    ["P", "N", "B", "R", "Q"].forEach(function (t) {
      pool.appendChild(asmPoolItem(asmLetter(t), null, names[t]));
    });
    var letters = asmLetters();
    asmCustoms().forEach(function (def, i) {
      if (!letters[i]) return;
      pool.appendChild(asmPoolItem(asmLetter(letters[i]), def, def.name || "Custom piece"));
    });
  }

  function asmPoolItem(letter, def, title) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "asm-pi";
    b.title = title;
    var img = document.createElement("img");
    img.src = asmImgSrc(letter, def);
    img.alt = title;
    b.appendChild(img);
    b.addEventListener("pointerdown", function (e) {
      startAsmDrag(e, { kind: "pool", letter: letter });
    });
    return b;
  }

  function onAsmCellDown(e) {
    if (asm.ready || asm.drag) return;
    var cell = e.currentTarget;
    if (cell.classList.contains("locked")) return; // the king never moves
    var r = Number(cell.dataset.row);
    var c = Number(cell.dataset.col);
    if (asm.full) {
      var arr = fullBank(r);
      if (!arr || !arr[c]) return;
      startAsmDrag(e, { kind: "cell", row: r, col: c, letter: arr[c] });
      return;
    }
    var bank = r === 1 ? "back" : "pawns";
    var ch = asm[bank][c];
    if (!ch) return; // nothing to pick up from an empty square
    startAsmDrag(e, { kind: "cell", bank: bank, col: c, letter: ch });
  }

  function startAsmDrag(e, src) {
    if (asm.ready) return;
    e.preventDefault();
    var ghost = document.createElement("img");
    ghost.className = "asm-ghost";
    ghost.src = asmImgSrc(src.letter, asmDefFor(src.letter));
    document.body.appendChild(ghost);
    asm.drag = { src: src, ghost: ghost };
    asmMoveGhost(e);
    document.addEventListener("pointermove", asmMoveGhost);
    document.addEventListener("pointerup", asmUp);
  }

  function asmMoveGhost(e) {
    if (!asm.drag) return;
    asm.drag.ghost.style.left = e.clientX + "px";
    asm.drag.ghost.style.top = e.clientY + "px";
  }

  function asmUp(e) {
    document.removeEventListener("pointermove", asmMoveGhost);
    document.removeEventListener("pointerup", asmUp);
    var d = asm.drag;
    asm.drag = null;
    if (!d) return;
    d.ghost.remove();

    var el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || !el.closest) return;
    var pool = el.closest(".asm-pool");
    if (pool) {
      // drop back into the pool → clear that square
      if (d.src.kind === "cell") { asm[d.src.bank][d.src.col] = ""; asmRenderBoard(); }
      return;
    }
    var cell = el.closest(".asm-cell");
    if (!cell || cell.classList.contains("locked")) return; // never on the king
    var r = Number(cell.dataset.row);
    var c = Number(cell.dataset.col);

    if (asm.full) {
      // whole board: rows 0-1 black, 6-7 white, mid-board holds nothing
      var dst = fullBank(r);
      if (!dst) return;
      if (d.src.kind === "pool") {
        dst[c] = caseFor(r, d.src.letter);
      } else {
        var srcArr = fullBank(d.src.row);
        if (!srcArr || (d.src.row === r && d.src.col === c)) return;
        var swap = dst[c];
        dst[c] = caseFor(r, d.src.letter);
        srcArr[d.src.col] = caseFor(d.src.row, swap);
      }
      asmRenderBoard();
      return;
    }

    var bank = r === 1 ? "back" : "pawns";
    if (d.src.kind === "pool") {
      asm[bank][c] = d.src.letter; // pool → square replaces exactly one piece
    } else if (d.src.bank !== bank || d.src.col !== c) {
      var tmp = asm[bank][c];
      asm[bank][c] = d.src.letter; // square → square swaps
      asm[d.src.bank][d.src.col] = tmp;
    }
    asmRenderBoard();
  }

  function asmReady() {
    if (asm.ready) return;
    if (asm.full) {
      if (!asmValid(asm.w, "w") || !asmValid(asm.b, "b")) {
        toast("Both kings must stay on their squares");
        return;
      }
      var fen = E.assembleFen(asm.w.back, asm.w.pawns, asm.b.back, asm.b.pawns);
      var cfg = asm.localCfg || {};
      closeModal("modal-assembly");
      startGame(Object.assign({
        mode: "local",
        level: settings.level,
        tc: (S.customMatch && S.customMatch.tc) || settings.tc || "10+0",
        variant: "custom",
        customs: (S.customMatch && S.customMatch.customs) || [],
        roster: null, // the assembled FEN already carries the letters
      }, cfg, { startFen: fen }));
      toast("Armies assembled \u2014 starting the match");
      return;
    }
    var king = asm.side === "w" ? "K" : "k";
    if (asm.back[4] !== king) { toast("Your king must stay on its square"); return; }
    asm.ready = true;
    // arrays keep empty squares explicit (a string join would collapse them)
    asm.self = { side: asm.side, back: asm.back.slice(), pawns: asm.pawns.slice() };
    $("asm-board").classList.add("busy");
    $("asm-pool-wrap").classList.add("busy");
    $("asm-ready").disabled = true;
    asmStatus(Net.isHost()
      ? "Waiting for " + (S.guestName || "your opponent") + "\u2026"
      : "Waiting for your opponent\u2026");
    if (Net.isHost()) {
      if (asm.guest) startAssembled();
    } else {
      Net.send({ type: "assembly", side: asm.self.side, back: asm.self.back, pawns: asm.self.pawns });
    }
  }

  /** Host-side sanity check of one side's 16 squares (array or 8-char string). */
  function asmValid(side, color) {
    if (!side || side.back == null || side.pawns == null) return false;
    if (side.back.length !== 8 || side.pawns.length !== 8) return false;
    if (String(side.back[4]) !== (color === "w" ? "K" : "k")) return false;
    var allowed = {};
    "PNBRQ".split("").forEach(function (t) {
      allowed[color === "w" ? t : t.toLowerCase()] = 1;
    });
    asmLetters().forEach(function (L) {
      allowed[color === "w" ? L : L.toLowerCase()] = 1;
    });
    for (var i = 0; i < 8; i++) {
      if (i === 4) continue;
      if (side.back[i] && !allowed[side.back[i]]) return false;
      if (side.pawns[i] && !allowed[side.pawns[i]]) return false;
    }
    return true;
  }

  /** Host: both sides ready → validate → merge into one FEN → start. */
  function startAssembled() {
    if (!asm.self || !asm.guest) return;
    var w = asm.self.side === "w" ? asm.self : asm.guest;
    var b = asm.self.side === "b" ? asm.self : asm.guest;
    if (w.side !== "w" || b.side !== "b" || !asmValid(w, "w") || !asmValid(b, "b")) {
      toast("The army setup isn't valid — check both sides");
      return;
    }
    startCustomOnline(E.assembleFen(w.back, w.pawns, b.back, b.pawns));
  }

  /** Host: start a P2P custom match once both sides hold the bundle. */
  function startCustomOnline(startFen) {
    var po = S.customMatch;
    if (!po) return;
    closeModal("modal-room");
    closeModal("modal-assembly");
    startGame({
      mode: "online",
      tc: po.tc || settings.tc || "10+0",
      hostSide: po.hostSide || selSide || "w",
      guestName: S.guestName || "Opponent",
      variant: "custom",
      analyze: selAnalyze,
      customs: po.customs,
      // an assembled FEN already carries the letters — don't re-apply the roster
      roster: startFen ? null : po.roster,
      startFen: startFen || undefined,
    });
    toast(startFen
      ? "Armies assembled — custom match starting"
      : "Bundle synced — custom match starting");
  }

  // ------------------------------------------------------------- wiring ----

  function wireUI() {
    // --- topbar ---
    $("btn-new").addEventListener("click", openNewGame);
    $("btn-theme").addEventListener("click", function () {
      settings.theme = settings.theme === "light" ? "dark" : "light";
      applySettings();
    });
    $("btn-settings").addEventListener("click", function () {
      syncSettingsInputs();
      buildThemeGrids();
      openModal("modal-settings");
    });

    // --- generic modal closing ---
    document.addEventListener("click", function (e) {
      var t = e.target.closest("[data-close]");
      if (t) closeModal(t.dataset.close);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (isModalOpen("modal-settings")) closeModal("modal-settings");
      else if (isModalOpen("modal-new")) closeModal("modal-new");
      else if (isModalOpen("modal-room")) closeModal("modal-room");
      else if (isModalOpen("modal-confirm")) closeConfirm("no");
    });

    // --- confirm ---
    $("confirm-yes").addEventListener("click", function () { closeConfirm("yes"); });
    $("confirm-no").addEventListener("click", function () { closeConfirm("no"); });

    // --- new game ---
    qsa(".mode-card").forEach(function (card) {
      card.addEventListener("click", function () {
        selMode = card.dataset.mode;
        updateNewGameUI();
      });
    });
    wireSeg("seg-level", function (v) { selLevel = parseInt(v, 10); updateNewGameUI(); });
    wireSeg("seg-side", function (v) { selSide = v; });
    wireSeg("seg-tc", function (v) { selTc = v; });
    $("sel-variant").addEventListener("change", function () {
      selVariant = this.value;
      updateNewGameUI();
    });
    $("opt-analyze").addEventListener("change", function () {
      selAnalyze = this.checked;
    });

    $("btn-start-game").addEventListener("click", function () {
      if (selMode === "online") {
        toast("Create a room or enter a code to play online");
        return;
      }
      settings.mode = selMode;
      settings.level = selLevel;
      settings.side = selSide;
      settings.tc = selTc;
      settings.variant = selVariant;
      settings.analyze = selAnalyze;
      saveSettings();
      startGame({
        mode: selMode, level: selLevel, sideChoice: selSide, tc: selTc,
        variant: selVariant, analyze: selAnalyze,
      });
    });

    $("btn-create-room").addEventListener("click", function () {
      var btn = $("btn-create-room");
      btn.disabled = true;
      settings.mode = "online";
      settings.side = selSide;
      settings.tc = selTc;
      settings.variant = selVariant;
      settings.analyze = selAnalyze;
      saveSettings();
      if (global.Profile) Net.setRatings(Profile.get().ratings);
      Net.createRoom(playerName, function (err, code) {
        btn.disabled = false;
        if (err) {
          toast(err.message === "offline"
            ? "Couldn't load the networking library — check your connection"
            : "Could not create a room (" + (err.message || err) + ")");
          return;
        }
        S.pendingOnline = {
          hostSide: selSide === "rand" ? (Math.random() < 0.5 ? "w" : "b") : selSide,
          tc: selTc,
          variant: selVariant,
          analyze: selAnalyze,
          // spec §6: the host broadcasts its bundle when a guest connects
          customs: S.customMatch && selVariant === "custom" ? S.customMatch.customs : null,
          roster: S.customMatch && selVariant === "custom" ? S.customMatch.roster : null,
        };
        // seat ourselves before any guest connects
        Net.setHostSide(S.pendingOnline.hostSide);
        $("room-code").textContent = code;
        $("room-status").textContent = "Waiting for an opponent\u2026";
        $("room-dots").hidden = false;
        closeModal("modal-new");
        openModal("modal-room");
        $("room-code-side").textContent = code;
        $("room-line").hidden = false;
        addChat("Room " + code + " created \u2014 share your link to invite", null, true);
      });
    });

    $("btn-join-room").addEventListener("click", joinFromInput);
    $("join-code").addEventListener("keydown", function (e) {
      if (e.key === "Enter") joinFromInput();
    });

    // --- room ---
    $("btn-copy-link").addEventListener("click", copyInviteLink);
    $("btn-copy-link2").addEventListener("click", copyInviteLink);
    $("btn-room-leave").addEventListener("click", function () {
      Net.leave();
      closeModal("modal-room");
      backToIdle();
      openNewGame();
    });

    // --- settings ---
    $("set-theme").addEventListener("change", function () {
      settings.theme = this.checked ? "light" : "dark";
      applySettings();
    });
    $("set-sound").addEventListener("change", function () {
      settings.sound = this.checked;
      applySettings();
      if (settings.sound) Sound.notify();
    });
    $("set-volume").addEventListener("input", function () {
      settings.volume = parseInt(this.value, 10);
      applySettings();
    });
    $("set-hints").addEventListener("change", function () {
      settings.hints = this.checked;
      applySettings();
    });
    $("set-coords").addEventListener("change", function () {
      settings.coords = this.checked;
      applySettings();
    });
    $("set-anim").addEventListener("change", function () {
      settings.anim = this.checked;
      applySettings();
    });
    $("btn-settings-close").addEventListener("click", function () {
      closeModal("modal-settings");
      saveSettings();
    });

    // --- sidebar actions ---
    $("btn-resign").addEventListener("click", requestResign);
    $("btn-draw").addEventListener("click", requestDraw);
    $("btn-takeback").addEventListener("click", requestTakeback);
    $("btn-flip").addEventListener("click", function () {
      UI.flip();
      S.orientation = UI.orientation();
      renderPlayers();
      // the badge is anchored to a board cell, so it must be re-anchored
      updatePieceBadge();
    });

    // --- tabs / chat ---
    $("tab-game").addEventListener("click", function () { showTab("game"); });
    $("tab-chat").addEventListener("click", function () { showTab("chat"); });
    $("chat-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var input = $("chat-input");
      var text = input.value.trim();
      if (!text) return;
      input.value = "";
      if (S.mode !== "online") {
        addChat("You", text);
        return;
      }
      if (Net.isHost()) {
        addChat(Net.myName(), text);
        Net.broadcast({ type: "chat", from: Net.myName(), text: text });
      } else {
        Net.send({ type: "chat", text: text });
      }
    });

    // --- move list / history view ---
    $("movelist").addEventListener("click", function (e) {
      var b = e.target.closest(".mv");
      if (!b || !b.dataset.ply || !S.started) return;
      setView(parseInt(b.dataset.ply, 10));
    });
    $("btn-live").addEventListener("click", function () { setView(null); });

    // --- floating rewind / step controls ---
    $("rb-start").addEventListener("click", function () { setView(0); });
    $("rb-prev").addEventListener("click", function () {
      setView((S.viewPly == null ? game.history().length : S.viewPly) - 1);
    });
    $("rb-next").addEventListener("click", function () {
      var cur = S.viewPly == null ? game.history().length : S.viewPly;
      var next = cur + 1;
      // stepping past the end returns to the live position
      setView(next >= game.history().length ? null : next);
    });
    $("rb-end").addEventListener("click", function () { setView(null); });

    // --- game over ---
    $("btn-go-rematch").addEventListener("click", function () {
      closeModal("modal-gameover");
      rematch();
    });
    $("btn-go-new").addEventListener("click", function () {
      closeModal("modal-gameover");
      if (S.mode === "online" && Net.isHost()) {
        Net.broadcast({ type: "system", text: "Host started a new game" });
        Net.leave();
        backToIdle();
      }
      openNewGame();
    });
    $("btn-go-review").addEventListener("click", function () {
      closeModal("modal-gameover");
      setView(0);
      showTab("game");
    });
    $("btn-go-analyze").addEventListener("click", function () {
      closeModal("modal-gameover");
      startPostMatchAnalysis();
    });

    // --- networking events ---
    Net.on("msg", function (data) {
      if (Net.isHost()) handleHostMessage(data);
      else handleGuestMessage(data);
    });

    Net.on("joined", function (d) {
      var label = d.side === "w" ? "White" : d.side === "b" ? "Black" : "a spectator";
      addChat(d.name + " joined as " + label, null, true);
      Sound.notify();

      if (d.side === "spec") return;
      if (d.rating) S.oppRatings = d.rating; // guest's ratings map (Elo rules)

      if (!S.started && S.pendingOnline) {
        if (Net.playerCount() >= 2) {
          var guestName = d.name;
          // two tabs on one machine share localStorage (and therefore the
          // generated name) — keep the players distinguishable
          if (guestName === Net.myName()) {
            guestName = guestName + " (2)";
            if (d.conn) d.conn.name = guestName;
          }

          // spec §6 — a custom match exchanges the bundle BEFORE play starts
          var customs = S.pendingOnline.customs;
          if (customs && customs.length && global.Bundle) {
            S.guestName = guestName;
            S.customMatch = {
              customs: customs,
              roster: S.pendingOnline.roster,
              tc: S.pendingOnline.tc,
              hostSide: S.pendingOnline.hostSide,
            };
            S.bundleWait = true;
            Net.broadcast(Bundle.buildManifest(S.customMatch.customs, bundleAuthor()));
            armBundleWatchdog(); // a lost first manifest must not stall the room
            addChat("Sharing piece bundle with " + guestName + "\u2026", null, true);
            return; // resumed by the guest's lobby-ready
          }

          if (Array.isArray(customs)) {
            // custom variant with an empty Workshop — nothing to sync:
            // skip the handshake (an empty payload would be rejected) and
            // go straight to army assembly
            S.guestName = guestName;
            S.customMatch = {
              customs: [],
              roster: S.pendingOnline.roster,
              tc: S.pendingOnline.tc,
              hostSide: S.pendingOnline.hostSide,
            };
            Net.broadcast(Bundle.ready());
            openAssembly();
            return;
          }

          var hostSide = S.pendingOnline.hostSide;
          var tc = S.pendingOnline.tc;
          var variant = S.pendingOnline.variant;
          var analyze = S.pendingOnline.analyze;
          S.pendingOnline = null;
          closeModal("modal-room");
          startGame({
            mode: "online", tc: tc, hostSide: hostSide, guestName: guestName,
            variant: variant, analyze: analyze,
          });
          toast(d.name + " joined the game");
        }
      } else if (S.started) {
        // a returning player re-syncs through the welcome/state messages
        broadcastState();
      }
    });

    Net.on("left", function (d) {
      if (d && d.name) addChat(d.name + " left the room", null, true);
      // an assembly popup with no opponent left is a dead end
      if (!S.started && $("modal-assembly") && !$("modal-assembly").hidden) {
        closeModal("modal-assembly");
        toast("Your opponent left — assembly cancelled");
      }
    });

    Net.on("disconnected", function () {
      if (S.mode === "online" && !Net.isHost() && S.started) {
        $("reconnect-title").textContent = "Reconnecting\u2026";
        $("reconnect-sub").textContent = "Restoring your game";
        openModal("modal-reconnect");
      }
    });

    Net.on("error", function (type) {
      toast("Connection problem: " + type);
    });
  }

  function setView(ply) {
    if (!S.started) return;
    var max = game.history().length;
    if (ply != null && (ply < 0 || ply > max)) return;
    S.viewPly = ply;
    // ask the analyzer to score this ply next, so stepping never lands on a
    // position that is still waiting for the engine
    if (S.analyze && Analyzer && Analyzer.focus) Analyzer.focus(ply);
    if (ply == null) {
      S.viewGame = null;
      UI.setBoard(game.board);
      UI.setInteractive(myTurn());
    } else {
      S.viewGame = new E.ChessGame(S.fens[ply], { variant: S.variant });
      UI.setBoard(S.viewGame.board);
      UI.setInteractive(false);
    }
    renderMoveList();
    renderStatus();
    renderPlayers();
    refreshViewBar();
    refreshHighlights();
    updateReplayBar();
    updatePieceBadge();
    // the eval bar must follow the inspected ply, not stay on the live one
    updateEvalBar();
  }

  /** Vertical rewind / step strip to the right of the board — analysis only. */
  function updateReplayBar() {
    var bar = $("replay-bar");
    var col = qs(".board-col");
    // shown for the whole analysis session so the board never resizes mid-game
    var show = S.analyze && S.started;
    bar.hidden = !show;
    if (col) col.classList.toggle("with-replay", show);
    if (!show) return;

    var max = S.started ? game.history().length : 0;
    var cur = S.viewPly == null ? max : S.viewPly;
    $("rb-label").textContent = cur === 0 ? "Start" : Math.ceil(cur / 2) + (cur % 2 ? "." : "\u2026") + " " + moveName(cur);
    $("rb-start").disabled = cur === 0;
    $("rb-prev").disabled = cur === 0;
    $("rb-next").disabled = cur >= max;
    $("rb-end").disabled = cur >= max;
  }

  function moveName(ply) {
    if (ply <= 0) return "";
    var h = game.history();
    return h[ply - 1] ? h[ply - 1].san : "";
  }

  /**
   * Orange arrow suggesting the engine's best move for the position before
   * the move under inspection — shown for missed wins and the inaccuracy
   * ladder so the stronger move that was available is visible on the board.
   * Refreshed from updatePieceBadge(), which every ply/flip/mark change
   * already goes through.
   */
  function updateSuggestionArrow() {
    var layer = $("arrow-layer");
    layer.innerHTML = "";
    if (!S.analyze || !S.started) return;

    var ply = S.viewPly != null ? S.viewPly : game.history().length;
    if (ply <= 0) return;
    var cls = S.marks[ply - 1];
    if (
      cls !== "missed" &&
      cls !== "inaccuracy" &&
      cls !== "mistake" &&
      cls !== "blunder"
    ) return;

    // the suggestion is the engine's best line for the position BEFORE the
    // played move (analyses index = ply - 1); it exists whenever a mark does
    var bm = Analyzer && Analyzer.bestmove ? Analyzer.bestmove(ply - 1) : null;
    if (!bm || typeof bm.uci !== "string" || bm.uci.length < 4) return;

    var from = E.squareToIndex(bm.uci.slice(0, 2));
    var to = E.squareToIndex(bm.uci.slice(2, 4));
    // drops ("p@e4"), null moves and castling oddities never reach the board
    if (from < 0 || to < 0 || from === to) return;

    // square centres in viewBox units (100 = one cell); UI.disp flips the
    // arrow with the board orientation, like the badge does
    var d1 = UI.disp(from);
    var d2 = UI.disp(to);
    var ax = (d1 & 7) * 100 + 50;
    var ay = (d1 >> 3) * 100 + 50;
    var bx = (d2 & 7) * 100 + 50;
    var by = (d2 >> 3) * 100 + 50;
    function clamp800(v) { return v < 0 ? 0 : v > 800 ? 800 : v; }
    ax = clamp800(ax);
    ay = clamp800(ay);
    bx = clamp800(bx);
    by = clamp800(by);

    var dx = bx - ax;
    var dy = by - ay;
    var len = Math.sqrt(dx * dx + dy * dy);
    if (!len) return;
    var ux = dx / len;
    var uy = dy / len;

    // geometry: the tip stops 22 units short of the target centre, the
    // triangular head (46 long) sits behind it, the rounded stem (half-width
    // 12, head half-width 27) starts at the centre of the origin square
    var tipX = clamp800(bx - ux * 22);
    var tipY = clamp800(by - uy * 22);
    var baseX = tipX - ux * 46;
    var baseY = tipY - uy * 46;
    var px = -uy;
    var py = ux;
    var d =
      "M" + (ax + px * 12) + " " + (ay + py * 12) +
      "L" + (baseX + px * 12) + " " + (baseY + py * 12) +
      "L" + (baseX + px * 27) + " " + (baseY + py * 27) +
      "L" + tipX + " " + tipY +
      "L" + (baseX - px * 27) + " " + (baseY - py * 27) +
      "L" + (baseX - px * 12) + " " + (baseY - py * 12) +
      "L" + (ax - px * 12) + " " + (ay - py * 12) +
      "Z";

    // three passes over one path: white halo (reads on dark squares), dark
    // edge (reads on light squares), then the semi-transparent orange fill
    layer.innerHTML =
      '<svg viewBox="0 0 800 800" preserveAspectRatio="none" aria-hidden="true">' +
      '<path class="sug-halo" d="' + d + '"></path>' +
      '<path class="sug-edge" d="' + d + '"></path>' +
      '<path class="sug-arrow" d="' + d + '"></path>' +
      "</svg>";
  }

  /**
   * Analysis badge pinned to the top-right corner of the piece that played
   * the move currently under inspection.
   */
  function updatePieceBadge() {
    // the suggested-move arrow shares every refresh point with the badge
    updateSuggestionArrow();
    var layer = $("badge-layer");
    layer.innerHTML = "";
    if (!S.analyze || !S.started) return;

    var ply = S.viewPly != null ? S.viewPly : game.history().length;
    if (ply <= 0) return;
    var cls = S.marks[ply - 1];
    if (!cls || !MI_GLYPH[cls]) return;

    var m = game.history()[ply - 1];
    if (!m) return;
    // the piece that performed the move now sits on m.to
    var sq = m.to;
    var el = document.createElement("span");
    el.className = "piece-badge mi mi-" + cls;
    el.textContent = MI_GLYPH[cls];
    el.title = MI_TITLE[cls] || cls;
    // anchor on the grid intersection at the top-right of the destination
    // cell — use the *displayed* cell so the badge follows a board flip;
    // relax the centring on edge cells so it never spills out
    var d = UI.disp(sq);
    var file = d & 7;
    var row = d >> 3;
    el.style.left = (file + 1) * 12.5 + "%";
    el.style.top = row * 12.5 + "%";
    el.style.setProperty("--tx", file >= 7 ? "-100%" : "-50%");
    el.style.setProperty("--ty", row <= 0 ? "0%" : "-50%");
    layer.appendChild(el);
  }

  function joinFromInput() {
    var code = $("join-code").value.trim();
    if (!code) {
      toast("Enter a room code first");
      return;
    }
    settings.mode = "online";
    saveSettings();
    $("reconnect-title").textContent = "Joining room\u2026";
    $("reconnect-sub").textContent = "Code " + code.toUpperCase();
    openModal("modal-reconnect");
    closeModal("modal-new");

    if (global.Profile) Net.setRatings(Profile.get().ratings);
    Net.joinRoom(code, playerName, function (err, welcome) {
      if (err) {
        closeModal("modal-reconnect");
        var map = {
          notfound: "Room not found \u2014 check the code",
          offline: "Couldn't load the networking library \u2014 check your connection",
          nocode: "Enter a room code first",
        };
        toast(map[err.message] || ("Could not join (" + (err.message || err) + ")"));
        return;
      }
      S.myName = welcome.you;
      if (welcome.side === "w" || welcome.side === "b") S.mySide = welcome.side;
      S.oppRatings = welcome.rating || null; // host's ratings map (Elo rules)
      closeModal("modal-reconnect");
      closeModal("modal-new");
      $("tab-chat").hidden = false;
      $("room-line").hidden = false;
      $("room-code-side").textContent = Net.code() || "------";
      showTab("game");
      Sound.start();
      if (welcome.state) applyState(welcome.state);
      else {
        S.awaitingState = true;
        $("reconnect-title").textContent = "Waiting for the game\u2026";
        $("reconnect-sub").textContent = "The host is setting up";
        openModal("modal-reconnect");
        setTimeout(function () { closeModal("modal-reconnect"); }, 6000);
      }
    });
  }

  function copyInviteLink() {
    var code = Net.code();
    if (!code) return;
    var url = location.origin + location.pathname + "?join=" + code;
    var done = function () { toast("Invite link copied"); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, function () { fallbackCopy(url); });
    } else {
      fallbackCopy(url);
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); toast("Invite link copied"); }
    catch (e) { toast("Copy failed — share: " + text); }
    ta.remove();
  }

  // -------------------------------------------------------------- init -----

  function init() {
    applySettings();

    if (Analyzer) {
      Analyzer.configure({ onEval: onAnalyzerEval, onMark: onAnalyzerMark });
    }

    UI.init($("board"), {
      canMove: canMove,
      getTargets: getTargets,
      onMove: onMove,
      onDeselect: onDeselectDrop,
      getBoard: function () { return S.viewGame ? S.viewGame.board : game.board; },
      hints: settings.hints,
    });

    // audio needs a user gesture before it may play
    document.addEventListener("pointerdown", function once() {
      Sound.unlock();
      document.removeEventListener("pointerdown", once);
    }, { once: true });

    wireUI();

    var onlineHint = qs("#opt-online .hint");
    if (onlineHint) {
      onlineHint.textContent =
        "Share your link — friends join as players, extra visitors watch. " +
        "Side and time control apply to rooms you create.";
    }

    renderAll();
    renderPlayers();

    // deep links:
    //   ?join=CODE            — online room invite
    //   ?mode=ai&tc=3+2       — lobby quick-play buttons
    //   ?mode=online          — lobby "Play Online"
    //   ?review=<id>|last     — open an archived match for analysis
    //   ?custom=1             — a drafted Workshop match (draft.html)
    var params = new URLSearchParams(location.search);
    var joinCode = params.get("join");
    var reviewId = params.get("review");
    var mode = params.get("mode");
    var customMatch = params.get("custom") === "1" ? loadCustomMatch() : null;

    if (reviewId) {
      openReview(reviewId);
    } else if (joinCode) {
      settings.mode = "online";
      saveSettings();
      openNewGame();
      selMode = "online";
      updateNewGameUI();
      $("join-code").value = joinCode.toUpperCase();
      setTimeout(function () { $("btn-join-room").focus(); }, 150);
    } else if (customMatch) {
      // spec §1: custom pieces are locked to local / P2P — never the AI
      S.customMatch = customMatch;
      if (mode === "online") {
        // P2P: create a room and run the bundle handshake before play (§6)
        settings.mode = "online";
        saveSettings();
        openNewGame();
        selMode = "online";
        selVariant = "custom";
        $("sel-variant").value = "custom";
        updateNewGameUI();
        toast("Custom match — your bundle is shared on connect");
      } else {
        // local play: one screen, the whole board, both armies assembled
        // freely before the match starts (no replace-all roster step)
        openAssembly({
          full: true,
          cfg: {
            mode: "local",
            level: settings.level,
            tc: customMatch.tc || settings.tc || "10+0",
            variant: "custom",
            customs: customMatch.customs,
            roster: null,
          },
        });
      }
    } else if (mode === "ai" || mode === "local" || mode === "online") {
      var tc = params.get("tc");
      if (mode === "online") {
        settings.mode = "online";
        saveSettings();
        openNewGame();
        selMode = "online";
        updateNewGameUI();
      } else {
        startGame({
          mode: mode,
          level: settings.level,
          sideChoice: mode === "ai" ? settings.side : undefined,
          tc: tc || settings.tc || "10+0",
        });
        toast(mode === "ai" ? "Computer game \u2014 good luck" : "Local game started");
      }
    } else {
      setTimeout(openNewGame, 350);
    }

    // warm the engine up in the background
    var idle = global.requestIdleCallback || function (fn) { setTimeout(fn, 1200); };
    idle(function () { AI.preload(); });

    setInterval(clockTick, 100);

    if (global.lucide) global.lucide.createIcons();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
