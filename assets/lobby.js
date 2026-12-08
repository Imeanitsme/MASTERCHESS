/* ==========================================================================
   Lobby — nav tabs, reverse-tilted rail, preview stage, HUD, match history
   Classic <script>; needs themes.js, archive.js, profile.js.
   ========================================================================== */
(function (global) {
  "use strict";

  var Themes = global.Themes;
  var Archive = global.Archive;
  var Profile = global.Profile;

  function $(id) { return document.getElementById(id); }
  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  var settings = Object.assign(
    {
      theme: "dark", board: "brown", pieces: "ejgfv",
      sound: true, volume: 60, hints: true, coords: true, anim: true,
      analyze: false,
    },
    (function () {
      try { return JSON.parse(global.localStorage.getItem("chess.settings") || "{}"); }
      catch (e) { return {}; }
    })()
  );

  function saveSettings() {
    try { global.localStorage.setItem("chess.settings", JSON.stringify(settings)); }
    catch (e) {}
  }

  function toast(msg) {
    var el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 2400);
  }

  /* ======================================================== menu data === */

  // Every action: label, icon, href (or null when not yet built), the
  // preview stage it swaps in on hover, and its optional action handler.
  var MENUS = {
    play: [
      { id: "blitz", label: "Play 3+2 Blitz", icon: "zap", href: "game.html?mode=ai&tc=3+2", primary: true },
      { id: "rapid", label: "Play 10 min Rapid", icon: "timer", href: "game.html?mode=ai&tc=10+0" },
      { id: "online", label: "Play Online", icon: "globe", href: "game.html?mode=online" },
      { id: "computer", label: "Play Computer", icon: "cpu", href: "game.html?mode=ai" },
      { id: "analyze", label: "Analyze Board", icon: "bar-chart-3", href: "game.html?review=last" },
      { id: "custom", label: "Piece Workshop", icon: "hammer", href: "construction.html" },
      { id: "draft", label: "Custom Match", icon: "swords", href: "draft.html" },
      { id: "history", label: "My Matches", icon: "history", action: "history" },
      { id: "settings", label: "Settings", icon: "settings", action: "settings" },
    ],
  };

  /* ==================================================== preview stages === */

  // FENs used for the preview boards (standard start unless noted).
  var STAGES = {
    blitz: {
      kicker: "PLAY NOW",
      title: "3 + 2 Blitz",
      sub: "Three minutes on the clock, two seconds added per move. Fast, sharp, unforgiving.",
      cta: "Play Blitz",
      fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
      hi: ["e4", "e5"],
    },
    rapid: {
      kicker: "PLAY NOW",
      title: "10 min Rapid",
      sub: "The classic online pool — enough time to think, not enough to drift.",
      cta: "Play Rapid",
      fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2",
      hi: ["f3", "e5"],
    },
    online: {
      kicker: "MULTIPLAYER",
      title: "Play Online",
      sub: "Create a room, share the link, and anyone can join — spectators welcome.",
      cta: "Create room",
      fen: "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
      hi: ["c4", "c6"],
    },
    computer: {
      kicker: "VS COMPUTER",
      title: "Play the Machine",
      sub: "Eight difficulty levels, from stumbling beginner to Stockfish-powered club crusher.",
      cta: "Play computer",
      fen: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R w KQkq - 4 5",
      hi: ["d3", "c5"],
    },
    analyze: {
      kicker: "TOOLS",
      title: "Analyze Board",
      sub: "Open any saved match with the eval bar, move classifications and full replay controls.",
      cta: "Open analysis",
      fen: "r4rk1/pp3ppp/2n1b3/q3p3/2B1P3/2N1BN2/PP3PPP/2R2RK1 w - - 0 12",
      hi: ["c4", "b6"],
    },
    custom: {
      kicker: "PIECE WORKSHOP",
      title: "Piece Workshop",
      sub: "Design custom pieces on a timeline editor, price them by algorithm, then draft an army.",
      cta: "Open workshop",
      fen: "8/8/8/3P4/4P3/8/8/8 w - - 0 1",
      hi: ["d5", "e4"],
    },
  };

  var currentStage = "__event";
  var eventSlide = 0;
  var eventTimer = null;

  /* ================================================== preview board ===== */

  var FILES = "abcdefgh";

  /** Paint the preview with the player's chosen board asset. */
  function paintStageBoard(board) {
    board.style.backgroundImage = "url('" + Themes.boardUrl(settings.board) + "')";
    board.style.backgroundSize = "100% 100%";
    board.style.backgroundPosition = "center";
  }

  function renderStageBoard(stage) {
    var board = $("stage-board");
    board.innerHTML = "";
    paintStageBoard(board);
    var fen = (stage.fen || "").split(" ")[0];
    var rows = fen.split("/");
    var hi = {};
    (stage.hi || []).forEach(function (s) { hi[s] = 1; });

    for (var r = 0; r < 8; r++) {
      var row = rows[r] || "";
      var col = 0;
      for (var i = 0; i < row.length && col < 8; i++) {
        var ch = row[i];
        if (ch >= "1" && ch <= "8") {
          for (var e = 0; e < Number(ch); e++) { board.appendChild(sq(r, col++, null, hi)); }
        } else {
          board.appendChild(sq(r, col, ch, hi));
          col++;
        }
      }
      while (col < 8) { board.appendChild(sq(r, col++, null, hi)); }
    }
  }

  function sq(r, c, ch, hi) {
    var el = document.createElement("i");
    el.className = (r + c) % 2 === 0 ? "l" : "d";
    var name = FILES[c] + (8 - r);
    if (hi[name]) el.classList.add("hi");
    if (ch) {
      var isWhite = ch === ch.toUpperCase();
      el.classList.add("pc", isWhite ? "w" : "b");
      // real piece sprites instead of font glyphs
      var img = document.createElement("img");
      img.src = Themes.pieceUrl(
        settings.pieces || Themes.DEFAULT_PIECES,
        (isWhite ? "w" : "b") + ch.toLowerCase()
      );
      img.alt = "";
      img.draggable = false;
      el.appendChild(img);
    }
    return el;
  }

  function setStage(key) {
    var st = STAGES[key] || STAGES.blitz;
    if (key === currentStage) return;
    currentStage = key;

    var inner = qs(".stage-inner");
    inner.classList.add("swapping");
    setTimeout(function () {
      $("stage-kicker").textContent = st.kicker;
      $("stage-title").textContent = st.title;
      $("stage-sub").textContent = st.sub;
      $("stage-cta").textContent = st.cta;
      $("stage-cta").hidden = false;
      showStageImage(null);
      renderStageBoard(st);
      inner.classList.remove("swapping");
    }, 190);
  }

  /* ------------------------------------------------ events carousel ---- */
  // The idle stage is the events feed: it scrolls through posted events (or
  // shows NO EVENT YET); hovering a rail button previews a mode on top of it
  // and leaving the rail returns here.

  function eventAt(i) {
    return events[i % Math.max(1, events.length)];
  }

  function firstLine(t) {
    var lines = String(t || "").split("\n");
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].trim()) return lines[i].trim().slice(0, 140);
    }
    return "";
  }

  function showStageImage(src) {
    var img = $("stage-img");
    var board = $("stage-board");
    if (src) {
      img.src = src;
      img.hidden = false;
      board.hidden = true;
    } else {
      img.hidden = true;
      img.removeAttribute("src");
      board.hidden = false;
    }
  }

  function buildDots() {
    var dots = $("stage-dots");
    dots.innerHTML = "";
    var n = events.length;
    dots.hidden = n < 2;
    for (var i = 0; i < n; i++) {
      var sp = document.createElement("span");
      if (i === eventSlide) sp.className = "on";
      dots.appendChild(sp);
    }
  }

  function markEventDots() {
    qsa("span", $("stage-dots")).forEach(function (d, i) {
      d.classList.toggle("on", i === eventSlide);
    });
  }

  function showEventStage() {
    currentStage = "__event";
    var ev = events.length ? eventAt(eventSlide) : null;
    $("stage-kicker").textContent = ev ? "EVENT" : "EVENTS";
    $("stage-title").textContent = ev ? ev.title : "NO EVENT YET";
    var cta = $("stage-cta");
    if (ev) {
      cta.hidden = false;
      cta.textContent = "Read more";
    } else {
      cta.hidden = true;
    }
    showStageImage(ev ? ev.img : null);
    if (!ev) {
      renderStageBoard(STAGES.blitz); // decorative backdrop
      $("stage-sub").textContent = "Nothing posted yet — new events will show up here.";
      markEventDots();
      return;
    }
    $("stage-sub").textContent = "Open the event for the details.";
    markEventDots();
    if (ev.text) {
      $("stage-sub").textContent = firstLine(ev.text) || ev.title;
      return;
    }
    if (!ev.txt) return;
    fetch(ev.txt)
      .then(function (r) { return r.ok ? r.text() : ""; })
      .then(function (t) {
        ev.text = t;
        if (currentStage === "__event" && eventAt(eventSlide) === ev) {
          $("stage-sub").textContent = firstLine(t) || ev.title;
        }
      })
      .catch(function () {});
  }

  function startEventCarousel() {
    clearInterval(eventTimer);
    eventTimer = setInterval(function () {
      if (events.length < 2 || currentStage !== "__event") return;
      eventSlide = (eventSlide + 1) % events.length;
      showEventStage();
    }, 6000);
  }

  /* ======================================================== rail menu === */

  function renderRail(tab) {
    var menu = $("rail-menu");
    menu.innerHTML = "";
    (MENUS[tab] || MENUS.play).forEach(function (item) {
      var b = document.createElement("button");
      b.className = "rail-btn" + (item.primary ? " primary" : "");
      b.type = "button";

      var icon = document.createElement("i");
      icon.setAttribute("data-lucide", item.icon);
      b.appendChild(icon);

      var span = document.createElement("span");
      span.textContent = item.label;
      b.appendChild(span);

      // hovering a button previews what it does
      var stageKey = STAGES[item.id] ? item.id : null;
      if (stageKey) {
        b.addEventListener("mouseenter", function () { setStage(stageKey); });
        b.addEventListener("focus", function () { setStage(stageKey); });
      }

      b.addEventListener("click", function () {
        if (item.action === "settings") { openSettings(); return; }
        if (item.action === "history") { openProfile(); return; }
        if (item.href) { global.location.href = item.href; }
      });

      menu.appendChild(b);
    });

    if (global.lucide) global.lucide.createIcons();
  }

  /* ============================================================ HUD ===== */

  function paintHud() {
    var name = Profile.name() || "Player";
    var initial = name.charAt(0).toUpperCase();
    $("hud-name").textContent = name;
    $("menu-name").textContent = name;
    $("hud-avatar").textContent = initial;
    $("menu-avatar").textContent = initial;
    $("prof-avatar").textContent = initial;
    $("r-blitz").textContent = Profile.rating("blitz");
    $("r-rapid").textContent = Profile.rating("rapid");
    $("prof-blitz").textContent = Profile.rating("blitz");
    $("prof-rapid").textContent = Profile.rating("rapid");
    $("prof-bullet").textContent = Profile.rating("bullet");
    $("menu-sub").textContent =
      "Blitz " + Profile.rating("blitz") + " · Rapid " + Profile.rating("rapid");
  }

  /* ==================================================== match history === */

  function openProfile() {
    $("profile-overlay").hidden = false;
    renderHistory();
    paintHud();
  }

  function closeProfile() { $("profile-overlay").hidden = true; }

  /* ======================================================== events ==== */

  // Events live in /Events as files the user drops in: every <name>.PNG
  // pairs with a <name>.txt beside it (same basename). The static server
  // lists the directory as JSON, so no manifest is needed.
  var events = [];

  function prettify(base) {
    return base
      .replace(/[-_]+/g, " ")
      .replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); });
  }

  function loadEvents() {
    if (!global.fetch) return;
    fetch("Events/")
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (names) {
        if (!Array.isArray(names)) names = [];
        var txts = {};
        names.forEach(function (n) {
          if (/\.txt$/i.test(n)) txts[n.replace(/\.txt$/i, "").toLowerCase()] = n;
        });
        events = names
          .filter(function (n) { return /\.png$/i.test(n); })
          .sort()
          .map(function (n) {
            var base = n.replace(/\.png$/i, "");
            return {
              title: prettify(base),
              img: "Events/" + n,
              txt: txts[base.toLowerCase()] ? "Events/" + txts[base.toLowerCase()] : null,
            };
          });
        $("lobby-nav").hidden = events.length === 0; // nothing posted → no button
        renderEvents();
        buildDots();
        if (currentStage === "__event") showEventStage();
        startEventCarousel();
      })
      .catch(function () { $("lobby-nav").hidden = true; });
  }

  function renderEvents() {
    var grid = $("events-grid");
    grid.innerHTML = "";
    events.forEach(function (ev) {
      var card = document.createElement("button");
      card.className = "ev-card";
      card.type = "button";
      var img = document.createElement("img");
      img.src = ev.img;
      img.alt = ev.title;
      img.loading = "lazy";
      var cap = document.createElement("span");
      cap.textContent = ev.title;
      card.appendChild(img);
      card.appendChild(cap);
      card.addEventListener("click", function () { openEvent(ev); });
      grid.appendChild(card);
    });
  }

  function openEvents() {
    $("events-overlay").hidden = false;
    $("ev-detail").hidden = true;
    $("events-grid").hidden = false;
    $("events-empty").hidden = events.length > 0;
  }

  function closeEvents() { $("events-overlay").hidden = true; }

  function backToEvents() {
    $("ev-detail").hidden = true;
    $("events-grid").hidden = false;
    $("events-empty").hidden = events.length > 0;
  }

  function openEvent(ev) {
    $("events-grid").hidden = true;
    $("events-empty").hidden = true;
    $("ev-detail").hidden = false;
    $("ev-img").src = ev.img;
    $("ev-img").alt = ev.title;
    $("ev-title").textContent = ev.title;
    var t = $("ev-text");
    t.textContent = "Loading\u2026";
    if (!ev.txt) { t.textContent = "No description posted for this event."; return; }
    fetch(ev.txt)
      .then(function (r) { return r.ok ? r.text() : ""; })
      .then(function (txt) { t.textContent = txt || "No description posted for this event."; })
      .catch(function () { t.textContent = "Couldn't load the description."; });
  }

  function variantLabel(v) {
    var map = {
      standard: "Standard", chess960: "Chess960", atomic: "Atomic",
      koth: "King of the Hill", threecheck: "Three-Check",
      crazyhouse: "Crazyhouse", horde: "Horde", racingkings: "Racing Kings",
    };
    return map[v] || "Standard";
  }

  function tcLabel(tc) {
    if (!tc || tc === "inf") return "Unlimited";
    return String(tc).replace("+", " + ");
  }

  function renderHistory() {
    var list = $("hist-list");
    var games = Archive.list();
    list.innerHTML = "";
    $("hist-empty").hidden = games.length > 0;

    var bytes = Archive.bytes();
    $("hist-meta").textContent =
      games.length + " game" + (games.length === 1 ? "" : "s") +
      (bytes ? " · " + Math.round(bytes / 1024) + " KB" : "");

    games.forEach(function (m) {
      var li = document.createElement("li");
      li.className = "hist-item";

      var verdict = Archive.verdict(m) || "draw";
      var v = document.createElement("span");
      v.className = "hist-verdict " + verdict;
      v.textContent = verdict === "win" ? "W" : verdict === "loss" ? "L" : "D";
      li.appendChild(v);

      var main = document.createElement("div");
      main.className = "hist-main";
      var opp = m.mySide === "w" ? m.names.b : m.names.w;
      var b = document.createElement("b");
      b.textContent = (m.names.w || "White") + " vs " + (m.names.b || "Black");
      var s = document.createElement("span");
      s.textContent =
        variantLabel(m.variant) + " · " + tcLabel(m.tc) +
        " · " + (m.sans ? m.sans.length : 0) + " ply" +
        (opp ? " · vs " + opp : "") +
        " · " + relTime(m.ts);
      main.appendChild(b);
      main.appendChild(s);
      li.appendChild(main);

      if (m.analyzed) {
        var tag = document.createElement("span");
        tag.className = "hist-analyzed";
        tag.textContent = "Analyzed";
        li.appendChild(tag);
      }

      var side = document.createElement("div");
      side.className = "hist-side";

      var score = document.createElement("span");
      score.className = "hist-score";
      score.textContent = Archive.label(m);
      side.appendChild(score);

      var review = document.createElement("button");
      review.className = "icon-btn review";
      review.title = "Open analysis";
      review.innerHTML = '<i data-lucide="bar-chart-3"></i>';
      review.addEventListener("click", function () {
        global.location.href = "game.html?review=" + encodeURIComponent(m.id);
      });
      side.appendChild(review);

      var del = document.createElement("button");
      del.className = "icon-btn";
      del.title = "Delete match";
      del.innerHTML = '<i data-lucide="trash-2"></i>';
      del.addEventListener("click", function () {
        if (confirm("Delete this match permanently?")) {
          Archive.remove(m.id);
          renderHistory();
          toast("Match deleted");
        }
      });
      side.appendChild(del);

      li.appendChild(side);
      list.appendChild(li);
    });

    if (global.lucide) global.lucide.createIcons();
  }

  function relTime(ts) {
    if (!ts) return "";
    var d = Date.now() - ts;
    var min = Math.round(d / 60000);
    if (min < 1) return "just now";
    if (min < 60) return min + "m ago";
    var hr = Math.round(min / 60);
    if (hr < 24) return hr + "h ago";
    var day = Math.round(hr / 24);
    if (day < 30) return day + "d ago";
    return new Date(ts).toLocaleDateString();
  }

  /* ========================================================= settings === */

  function openSettings() {
    $("settings-overlay").hidden = false;
    syncSettingsInputs();
    buildThemeGrids();
  }

  function closeSettings() { $("settings-overlay").hidden = true; }

  function syncSettingsInputs() {
    $("set-theme").checked = settings.theme !== "dark";
    $("set-sound").checked = !!settings.sound;
    $("set-volume").value = settings.volume;
    $("set-hints").checked = !!settings.hints;
    $("set-coords").checked = !!settings.coords;
    $("set-anim").checked = !!settings.anim;
    $("set-analyze").checked = !!settings.analyze;
    syncVariantSelect();
  }

  /** Fill + sync the variant dropdown (quick-play buttons read settings.variant). */
  function syncVariantSelect() {
    var sel = $("set-variant");
    if (!sel) return;
    var variants = (global.ChessEngine && global.ChessEngine.VARIANTS) || null;
    if (!variants) return;
    if (!sel.options.length) {
      Object.keys(variants).forEach(function (key) {
        var o = document.createElement("option");
        o.value = key;
        o.textContent = variants[key].name;
        sel.appendChild(o);
      });
      sel.onchange = function () {
        settings.variant = sel.value;
        saveSettings();
        syncVariantSelect();
      };
    }
    if (!variants[settings.variant]) settings.variant = "standard";
    sel.value = settings.variant;
    var hint = $("set-variant-hint");
    if (hint) hint.textContent = variants[settings.variant].desc || "";
  }

  function applyTheme() {
    var t = settings.theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    var m = qs('meta[name="theme-color"]');
    if (m) m.setAttribute("content", t === "light" ? "#ece9e4" : "#312e2b");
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
        settings.board = id; saveSettings(); buildThemeGrids();
        renderStageBoard(STAGES[currentStage] || STAGES.blitz);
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
        settings.pieces = id; saveSettings(); buildThemeGrids();
        renderStageBoard(STAGES[currentStage] || STAGES.blitz);
      };
      pg.appendChild(b);
    });
  }

  /* ============================================================ wire ==== */

  function wire() {
    // HUD dropdown
    $("hud-profile").addEventListener("click", function (e) {
      e.stopPropagation();
      var menu = $("hud-menu");
      menu.hidden = !menu.hidden;
      $("hud-profile").setAttribute("aria-expanded", String(!menu.hidden));
    });
    document.addEventListener("click", function (e) {
      if (!$("hud-menu").hidden && !e.target.closest("#hud-menu")) {
        $("hud-menu").hidden = true;
        $("hud-profile").setAttribute("aria-expanded", "false");
      }
    });

    $("mi-profile").addEventListener("click", function () {
      $("hud-menu").hidden = true; openProfile();
    });
    $("mi-settings").addEventListener("click", function () {
      $("hud-menu").hidden = true; openSettings();
    });
    $("mi-clear").addEventListener("click", function () {
      $("hud-menu").hidden = true;
      if (confirm("Delete all stored match history? This cannot be undone.")) {
        Archive.clear();
        toast("Match history cleared");
      }
    });

    // profile sheet
    $("profile-close").addEventListener("click", closeProfile);
    $("prof-done").addEventListener("click", closeProfile);
    $("profile-overlay").addEventListener("click", function (e) {
      if (e.target === $("profile-overlay")) closeProfile();
    });
    $("prof-name").addEventListener("change", function () {
      Profile.setName(this.value.trim());
      paintHud();
      toast("Name saved");
    });
    $("hist-clear").addEventListener("click", function () {
      if (confirm("Delete all stored match history? This cannot be undone.")) {
        Archive.clear();
        renderHistory();
        toast("Match history cleared");
      }
    });

    // settings sheet
    $("settings-close").addEventListener("click", closeSettings);
    $("settings-done").addEventListener("click", closeSettings);
    $("settings-overlay").addEventListener("click", function (e) {
      if (e.target === $("settings-overlay")) closeSettings();
    });

    var bind = function (id, key, invert) {
      $(id).addEventListener("change", function () {
        settings[key] = invert ? !this.checked : this.checked;
        saveSettings();
      });
    };
    bind("set-theme", "theme", true);
    bind("set-sound", "sound");
    bind("set-hints", "hints");
    bind("set-coords", "coords");
    bind("set-anim", "anim");
    bind("set-analyze", "analyze");
    $("set-volume").addEventListener("input", function () {
      settings.volume = Number(this.value);
      saveSettings();
    });

    // stage CTAs
    $("stage-cta").addEventListener("click", function () {
      if (currentStage === "__event") {
        var ev = eventAt(eventSlide);
        if (ev) { openEvents(); openEvent(ev); }
        return;
      }
      var map = {
        blitz: "game.html?mode=ai&tc=3+2",
        rapid: "game.html?mode=ai&tc=10+0",
        online: "game.html?mode=online",
        computer: "game.html?mode=ai",
        analyze: "game.html?review=last",
        custom: "construction.html",
      };
      if (!map[currentStage]) { toast("Coming soon"); return; }
      global.location.href = map[currentStage];
    });
    // Events (files dropped into /Events as name.PNG + name.txt)
    $("nav-events").addEventListener("click", openEvents);
    $("events-close").addEventListener("click", closeEvents);
    $("ev-back").addEventListener("click", backToEvents);
    $("events-overlay").addEventListener("click", function (e) {
      if (e.target === $("events-overlay")) closeEvents();
    });

    // leaving the mode previews returns the stage to the events feed
    $("rail-menu").addEventListener("mouseleave", function () {
      showEventStage();
    });

    // keyboard: Esc closes any sheet
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (!$("events-overlay").hidden) closeEvents();
      else if (!$("profile-overlay").hidden) closeProfile();
      else if (!$("settings-overlay").hidden) closeSettings();
      else if (!$("hud-menu").hidden) $("hud-menu").hidden = true;
    });
  }

  /* ============================================================ init === */

  function init() {
    renderStageBoard(STAGES.blitz);
    showEventStage(); // NO EVENT YET until /Events is read
    renderRail("play");
    paintHud();
    wire();

    // name defaults from the game page's stored setting
    if (!Profile.name()) {
      try {
        var s = JSON.parse(global.localStorage.getItem("chess.settings") || "{}");
        if (s.name) Profile.setName(s.name);
      } catch (e) {}
      paintHud();
    }

    if (global.lucide) global.lucide.createIcons();

    loadEvents(); // discover Events/*.PNG dropped in by the user
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
