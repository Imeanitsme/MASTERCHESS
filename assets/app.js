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
    pendingOnline: null, // { hostSide, tc } while waiting for opponent
    pendingTb: null,     // online takeback awaiting an answer
  };

  var V = { P: 1, N: 3, B: 3, R: 5, Q: 9 };

  // ------------------------------------------------------------ helpers ----

  function other(c) { return c === "w" ? "b" : "w"; }
  function colorName(c) { return c === "w" ? "White" : "Black"; }

  function nameOf(color) {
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

  var selMode = "ai", selLevel = 4, selSide = "rand", selTc = "10+0";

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
    selectSeg("seg-level", String(selLevel));
    selectSeg("seg-side", selSide);
    selectSeg("seg-tc", selTc);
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
    data.cap[color].forEach(function (p) {
      var img = document.createElement("img");
      img.src = Themes.pieceUrl(settings.pieces, E.colorOf(p) + p.toLowerCase());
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
    if (S.mode === "online" && S.mySide == null) text = "Watching \u00B7 " + text;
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
    $("btn-takeback").disabled = !playing || game.ply() === 0;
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

  function mvButton(m, ply, current) {
    return '<button class="mv' + (ply === current ? " current" : "") + '" data-ply="' + ply + '">' + m.san + "</button>";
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
    refreshViewBar();
    refreshHighlights();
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

  function onMove(fromIdx, toIdx) {
    if (!S.started || S.over) return;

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
   * @returns {boolean} false when the move was illegal
   */
  function commitMove(fromIdx, toIdx, promotion) {
    if (S.over) return false;

    // charge the mover for the time they used — this must happen BEFORE the
    // move, while it is still their turn
    syncClocks();

    var mv = game.move({
      from: E.squareName(fromIdx),
      to: E.squareName(toIdx),
      promotion: promotion || undefined,
    });
    if (!mv) {
      Sound.illegal();
      return false;
    }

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

    if (st.check && !st.over) Sound.check();

    if (st.over) {
      endGame(st.result, st.reason, {});
      return true;
    }

    UI.setInteractive(myTurn());
    maybeScheduleAI();
    if (S.mode === "online" && Net.isHost()) broadcastState();
    return true;
  }

  // -------------------------------------------------------- game lifecycle -

  function startGame(cfg) {
    var tc = parseTC(cfg.tc);
    S.mode = cfg.mode;
    S.level = cfg.level || settings.level;
    S.tc = cfg.tc;
    S.inc = tc.inc;
    S.clocks = { w: tc.base, b: tc.base };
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

    game = new E.ChessGame();
    S.fens = [E.START_FEN];
    AI.cancel();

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
    UI.setBoard(game.board);
    UI.setHighlights({ selected: null, targets: [], lastMove: null, check: null });
    UI.setInteractive(myTurn());

    closeGameModals();
    $("tab-chat").hidden = S.mode !== "online";
    $("room-line").hidden = S.mode !== "online";
    if (S.mode === "online") $("room-code-side").textContent = Net.code() || "------";
    showTab("game");
    renderAll();

    Sound.start();
    if (S.mode === "online" && Net.isHost()) broadcastState();
    maybeScheduleAI();
  }

  /** Host-side rematch: swap colours and re-seat everyone. */
  function hostRematch() {
    var oldHost = S.hostSide;
    var oldGuest = other(oldHost);
    var guest = S.onlineNames ? S.onlineNames[oldGuest] : null;
    S.hostSide = oldGuest;
    Net.setHostSide(S.hostSide);
    if (guest) Net.setSide(guest, oldHost);
    startGame({ mode: "online", tc: S.tc, hostSide: S.hostSide, guestName: guest });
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
    game = new E.ChessGame();
    S.fens = [E.START_FEN];
    S.orientation = "w";
    UI.setOrientation("w");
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
      default: return "Game over";
    }
  }

  function showGameOver() {
    if (!S.over) return;
    var w = winnerOf(S.result);
    $("go-icon").textContent = !w ? "\u00BD" : w === "w" ? "\u2654" : "\u265A";
    $("go-title").textContent = !w ? "Draw" : nameOf(w) + " wins";
    $("go-sub").textContent = reasonLabel();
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

    if (settings.sound) {
      var w = winnerOf(result);
      var iWon = w != null && (S.mode === "local" ? false : w === S.mySide);
      if (iWon) Sound.win();
      else Sound.end();
    }

    setTimeout(showGameOver, 450);
    if (S.mode === "online" && Net.isHost()) broadcastState();
  }

  // ------------------------------------------------------ takeback / draw --

  function performTakeback(requester) {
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
      commitMove(E.squareToIndex(mv.from), E.squareToIndex(mv.to), mv.promotion);
    });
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

    // we are a guest — this is an online game
    S.mode = "online";
    if (st.tc) S.tc = st.tc;
    S.inc = parseTC(S.tc).inc;
    if (st.hostSide) S.hostSide = st.hostSide;
    if (st.names) S.onlineNames = st.names;

    // determine our own colour from the name map; if the host renamed us
    // (duplicate names) keep the side the host assigned at connect time
    if (S.mode === "online") {
      var me = Net.myName();
      var side = st.names ? (st.names.w === me ? "w" : st.names.b === me ? "b" : null) : null;
      S.mySide = side || S.mySide;
    }

    var incoming = (st.moves || []).join(" ");
    var identical = S.started && incoming === sanList();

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

    game = new E.ChessGame();
    S.fens = [E.START_FEN];
    (st.moves || []).forEach(function (san) {
      var mv = game.move(san);
      if (mv) S.fens.push(game.fen());
    });

    if (S.mySide) S.orientation = S.mySide;
    newTurnClock();

    UI.setOrientation(S.orientation);
    UI.setBoard(game.board);
    UI.setHighlights({ selected: null, targets: [], lastMove: null, check: null });
    UI.setInteractive(myTurn());

    $("tab-chat").hidden = false;
    $("room-line").hidden = false;
    $("room-code-side").textContent = Net.code() || "------";

    renderAll();
    if (S.over) setTimeout(showGameOver, 300);
    else if (S.mode === "ai") maybeScheduleAI();
  }

  function handleHostMessage(data) {
    var m = data.msg;
    switch (m.type) {
      case "move": {
        var ok = false;
        if (data.side && data.side === game.turn && !S.over && S.started) {
          ok = commitMove(E.squareToIndex(m.from), E.squareToIndex(m.to), m.promotion);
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
      default:
        break;
    }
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

    $("btn-start-game").addEventListener("click", function () {
      if (selMode === "online") {
        toast("Create a room or enter a code to play online");
        return;
      }
      settings.mode = selMode;
      settings.level = selLevel;
      settings.side = selSide;
      settings.tc = selTc;
      saveSettings();
      startGame({ mode: selMode, level: selLevel, sideChoice: selSide, tc: selTc });
    });

    $("btn-create-room").addEventListener("click", function () {
      var btn = $("btn-create-room");
      btn.disabled = true;
      settings.mode = "online";
      settings.side = selSide;
      settings.tc = selTc;
      saveSettings();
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

      if (!S.started && S.pendingOnline) {
        if (Net.playerCount() >= 2) {
          var guestName = d.name;
          // two tabs on one machine share localStorage (and therefore the
          // generated name) — keep the players distinguishable
          if (guestName === Net.myName()) {
            guestName = guestName + " (2)";
            if (d.conn) d.conn.name = guestName;
          }
          var hostSide = S.pendingOnline.hostSide;
          var tc = S.pendingOnline.tc;
          S.pendingOnline = null;
          closeModal("modal-room");
          startGame({ mode: "online", tc: tc, hostSide: hostSide, guestName: guestName });
          toast(d.name + " joined the game");
        }
      } else if (S.started) {
        // a returning player re-syncs through the welcome/state messages
        broadcastState();
      }
    });

    Net.on("left", function (d) {
      if (d && d.name) addChat(d.name + " left the room", null, true);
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
    if (ply == null) {
      S.viewGame = null;
      UI.setBoard(game.board);
      UI.setInteractive(myTurn());
    } else {
      S.viewGame = new E.ChessGame(S.fens[ply]);
      UI.setBoard(S.viewGame.board);
      UI.setInteractive(false);
    }
    renderMoveList();
    renderStatus();
    renderPlayers();
    refreshViewBar();
    refreshHighlights();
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

    UI.init($("board"), {
      canMove: canMove,
      getTargets: getTargets,
      onMove: onMove,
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

    // deep link: index.html?join=CODE
    var params = new URLSearchParams(location.search);
    var joinCode = params.get("join");
    if (joinCode) {
      settings.mode = "online";
      saveSettings();
      openNewGame();
      selMode = "online";
      updateNewGameUI();
      $("join-code").value = joinCode.toUpperCase();
      setTimeout(function () { $("btn-join-room").focus(); }, 150);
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
