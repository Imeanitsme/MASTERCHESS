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
      { id: "shop", label: "Event Shop", icon: "shopping-bag", action: "shop" },
      { id: "settings", label: "Settings", icon: "settings", action: "settings" },
    ],
  };

  /* =================================================== event shop ====== */
  // Content: name flairs, premium boards and piece sets — bought with the
  // crowns earned from rated games (see rateGame in app.js).

  var SHOP_TITLES = [
    { id: "event-regular", name: "Event Regular", price: 30 },
    { id: "coffee-gambit", name: "Coffee Gambit", price: 45 },
    { id: "knight-tamer", name: "Knight Tamer", price: 60 },
    { id: "endgame-artist", name: "Endgame Artist", price: 75 },
    { id: "blitzborn", name: "Blitzborn", price: 100 },
    { id: "champion", name: "Champion", price: 200 },
  ];

  // Every board and piece set is behind the shop except the classic
  // defaults; the catalog is generated from the full theme lists.
  var FREE_BOARDS = ["brown"];            // the classic board
  var FREE_PIECES = ["ejgfv", "classic"]; // the default + classic sets
  var BOARD_PRICE = 150;
  var PIECE_PRICE = 120;
  var SHOP_BOARDS = [];
  var SHOP_PIECES = [];

  function buildShopCatalog() {
    SHOP_BOARDS = Themes.boardIds
      .filter(function (id) { return FREE_BOARDS.indexOf(id) < 0; })
      .map(function (id) { return { id: id, price: BOARD_PRICE }; });
    SHOP_PIECES = Themes.pieceIds
      .filter(function (id) { return FREE_PIECES.indexOf(id) < 0; })
      .map(function (id) { return { id: id, price: PIECE_PRICE }; });
  }

  /** Grandfather whatever the player is already using into ownership. */
  function grandfatherEquipped() {
    if (boardForSale(settings.board) && !Profile.owns("board:" + settings.board)) {
      Profile.buy("board:" + settings.board, 0);
    }
    if (pieceForSale(settings.pieces) && !Profile.owns("piece:" + settings.pieces)) {
      Profile.buy("piece:" + settings.pieces, 0);
    }
  }

  function boardForSale(id) {
    return SHOP_BOARDS.some(function (x) { return x.id === id; });
  }
  function pieceForSale(id) {
    return SHOP_PIECES.some(function (x) { return x.id === id; });
  }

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

  var stageSwapTimer = null;

  /**
   * Fade the stage out, apply the new content, fade back in — shared by the
   * rail hover previews and the events carousel so every change animates.
   */
  function swapStage(apply) {
    var inner = qs(".stage-inner");
    clearTimeout(stageSwapTimer);
    inner.classList.add("swapping");
    stageSwapTimer = setTimeout(function () {
      apply();
      inner.classList.remove("swapping");
    }, 190);
  }

  function setStage(key) {
    var st = STAGES[key] || STAGES.blitz;
    if (key === currentStage) return;
    currentStage = key;
    swapStage(function () {
      $("stage-kicker").textContent = st.kicker;
      $("stage-title").textContent = st.title;
      $("stage-sub").textContent = st.sub;
      $("stage-cta").textContent = st.cta;
      $("stage-cta").hidden = false;
      showStageImage(null);
      renderStageBoard(st);
    });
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
    if (ev && ev.img) new Image().src = ev.img; // warm the cache for the swap
    swapStage(function () {
      var meta = ev ? ev.meta || {} : null;
      $("stage-kicker").textContent = ev
        ? String(meta.kicker || "EVENT").slice(0, 24).toUpperCase()
        : "EVENTS";
      $("stage-title").textContent = ev ? ev.title : "NO EVENT YET";
      var cta = $("stage-cta");
      if (ev) {
        cta.hidden = false;
        var rw = parseReward(meta.reward);
        cta.textContent = meta.cta ? String(meta.cta).slice(0, 30)
          : rw ? "Open pack" : "Read more";
      } else {
        cta.hidden = true;
      }
      showStageImage(ev ? ev.img : null);
      if (!ev) {
        renderStageBoard(STAGES.blitz); // decorative backdrop
        $("stage-sub").textContent = "Nothing posted yet — new events will show up here.";
      } else if (meta.text) {
        $("stage-sub").textContent = firstLine(meta.text) || ev.title;
      } else if (meta.date) {
        $("stage-sub").textContent = String(meta.date);
      } else {
        $("stage-sub").textContent = "Open the event for the details.";
      }
      markEventDots();
    });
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
        if (item.action === "shop") { openShop(); return; }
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
    $("r-coins").textContent = Profile.coins();
    var flair = $("hud-title");
    var equipped = Profile.title();
    var match = SHOP_TITLES.filter(function (x) { return x.id === equipped; })[0];
    flair.hidden = !equipped;
    flair.textContent = match ? match.name : equipped;
  }

  /* =================================================== event shop ====== */

  function openShop() {
    renderShop();
    $("shop-overlay").hidden = false;
  }

  function closeShop() { $("shop-overlay").hidden = true; }

  function renderShop() {
    $("shop-coins").textContent = Profile.coins();

    var groups = [
      { el: $("shop-titles"), items: SHOP_TITLES, kind: "title" },
      { el: $("shop-boards"), items: SHOP_BOARDS, kind: "board" },
      { el: $("shop-pieces"), items: SHOP_PIECES, kind: "piece" },
    ];

    groups.forEach(function (g) {
      g.el.innerHTML = "";
      g.items.forEach(function (it) {
        var key = g.kind + ":" + it.id;
        var owned = Profile.owns(key);
        var name = g.kind === "title" ? it.name
          : g.kind === "board" ? Themes.boardName(it.id) : Themes.pieceName(it.id);
        var inUse = g.kind === "title" ? Profile.title() === it.id
          : g.kind === "board" ? settings.board === it.id : settings.pieces === it.id;

        var card = document.createElement("div");
        card.className = "shop-card";

        var prev = document.createElement("div");
        prev.className = "shop-thumb";
        if (g.kind === "title") {
          prev.classList.add("title-thumb");
          prev.textContent = it.name;
        } else if (g.kind === "board") {
          var bimg = document.createElement("img");
          bimg.src = Themes.boardUrl(it.id);
          bimg.alt = "";
          bimg.loading = "lazy";
          bimg.style.cssText = "width:100%;height:100%;object-fit:cover;";
          prev.appendChild(bimg);
        } else {
          ["wk", "bk"].forEach(function (pc) {
            var pic = document.createElement("img");
            pic.src = Themes.pieceUrl(it.id, pc);
            pic.alt = "";
            pic.loading = "lazy";
            prev.appendChild(pic);
          });
        }
        if (!owned && g.kind !== "title") prev.classList.add("shop-locked");
        card.appendChild(prev);

        var nm = document.createElement("b");
        nm.className = "shop-name";
        nm.textContent = name;
        card.appendChild(nm);

        var price = document.createElement("span");
        price.className = "shop-price";
        price.textContent = owned ? "Owned" : it.price + " crowns";
        card.appendChild(price);

        var btn = document.createElement("button");
        btn.className = "btn primary shop-buy";
        btn.type = "button";
        if (inUse) {
          btn.textContent = g.kind === "title" ? "Equipped" : "In use";
          btn.disabled = true;
        } else if (g.kind === "title") {
          btn.textContent = "Equip";
          btn.onclick = function () {
            if (!owned) {
              var res = Profile.buy(key, it.price);
              if (!res.ok) { toast("Not enough crowns — win a few more games"); return; }
            }
            Profile.equipTitle(it.id);
            paintHud();
            renderShop();
            toast('Equipped "' + name + '"');
          };
        } else {
          btn.textContent = owned ? "Use" : "Buy";
          btn.onclick = function () {
            if (!owned) {
              var res = Profile.buy(key, it.price);
              if (!res.ok) { toast("Not enough crowns — win a few more games"); return; }
              renderShop();
              toast(name + " unlocked");
              return;
            }
            if (g.kind === "board") settings.board = it.id;
            else settings.pieces = it.id;
            saveSettings();
            buildThemeGrids();
            renderStageBoard(STAGES[currentStage] || STAGES.blitz);
            renderShop();
            toast(name + " in use");
          };
        }
        card.appendChild(btn);
        g.el.appendChild(card);
      });
    });
  }

  /* ============================================ pack opening ========== */

  /** "reward": a crown amount, or { crowns, board, pieces } — validated
   *  against the theme catalogs so a typo never grants junk. */
  function parseReward(r) {
    if (r == null) return null;
    if (typeof r === "number" && isFinite(r)) {
      var n = Math.max(0, Math.round(r));
      return n ? { crowns: n } : null;
    }
    if (typeof r !== "object") return null;
    var out = {};
    var c = Number(r.crowns);
    if (isFinite(c) && c > 0) out.crowns = Math.round(c);
    if (typeof r.board === "string" && Themes.boardIds.indexOf(r.board) >= 0) out.board = r.board;
    if (typeof r.pieces === "string" && Themes.pieceIds.indexOf(r.pieces) >= 0) out.pieces = r.pieces;
    return out.crowns || out.board || out.pieces ? out : null;
  }

  function fillPackRewards(reward) {
    var box = $("pack-rewards");
    box.innerHTML = "";
    function row(html) {
      var d = document.createElement("div");
      d.className = "pack-reward";
      d.innerHTML = html;
      box.appendChild(d);
    }
    if (reward.crowns) {
      row('<i data-lucide="gem"></i><b>+' + reward.crowns + "</b><span>crowns</span>");
    }
    if (reward.board) {
      row('<span class="pr-thumb" style="background-image:url(\'' +
        Themes.boardUrl(reward.board) + "')\"></span><b>" +
        Themes.boardName(reward.board) + "</b><span>board</span>");
    }
    if (reward.pieces) {
      row('<span class="pr-sprites"><img src="' + Themes.pieceUrl(reward.pieces, "wk") +
        '" alt=""><img src="' + Themes.pieceUrl(reward.pieces, "bk") + '" alt=""></span><b>' +
        Themes.pieceName(reward.pieces) + "</b><span>piece set</span>");
    }
    if (global.lucide) global.lucide.createIcons();
  }

  var packTimers = [];
  function clearPackTimers() {
    packTimers.forEach(function (t) { clearTimeout(t); });
    packTimers = [];
  }

  function closePack() {
    clearPackTimers();
    var ov = $("pack-overlay");
    ov.hidden = true;
    ov.className = "pack-overlay";
    $("pack-rewards").innerHTML = "";
    if (currentStage === "__event") showEventStage(); // refresh the CTA
  }

  /**
   * The cutscene: black screen, the pack flies up, shakes, a white flash,
   * then the opened pack slides left (Z-tilted right) while the rewards fly
   * in on the right. The reward is granted before this runs, so closing
   * early never loses it.
   */
  function playPackCutscene(reward) {
    clearPackTimers();
    fillPackRewards(reward);
    var ov = $("pack-overlay");
    ov.hidden = false;
    ov.className = "pack-overlay"; // pack parked below the screen
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        ov.classList.add("started"); // fly up
      });
    });
    packTimers.push(setTimeout(function () { ov.classList.add("shaking"); }, 680));
    packTimers.push(setTimeout(function () { ov.classList.add("flashed"); }, 1400));
    packTimers.push(setTimeout(function () {
      ov.classList.remove("shaking");
      ov.classList.remove("flashed");
      ov.classList.add("opened"); // pack left + Z-tilt, rewards fly in
    }, 1540));
  }

  /** How many times this event's reward may be granted (JSON "limit"). */
  function eventLimit(ev) {
    var n = Number(ev.meta && ev.meta.limit);
    return isFinite(n) && n >= 1 ? Math.floor(n) : 1;
  }

  /**
   * Claim an event's reward. Once the JSON "limit" is used up the CTA only
   * notifies the player — no more cutscenes for a spent claim.
   */
  function claimEvent(ev) {
    var reward = parseReward(ev.meta && ev.meta.reward);
    if (!reward) return false;
    var key = ev.base.toLowerCase();
    if (Profile.claimCount(key) >= eventLimit(ev)) {
      toast("You're out of claims for this event");
      return false;
    }
    Profile.claim(key);
    if (reward.crowns) Profile.addCoins(reward.crowns);
    if (reward.board) Profile.buy("board:" + reward.board, 0);
    if (reward.pieces) Profile.buy("piece:" + reward.pieces, 0);
    paintHud();
    playPackCutscene(reward);
    return true;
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

  /** Sibling images may be given as an absolute URL or a bare file name. */
  function resolveEventImage(v) {
    var str = String(v);
    if (/^(https?:)?\//.test(str)) return str;
    return "Events/" + str;
  }

  /**
   * Discover the event files. The dev server lists the directory live
   * (always current); static hosts like GitHub Pages cannot list
   * directories, so fall back to the committed Events/index.json manifest
   * (regenerate it with `node tools/events.mjs` — the dev server rewrites
   * it automatically on every listing request).
   */
  function fetchEventListing() {
    return fetch("Events/")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (names) { return Array.isArray(names) ? names : null; })
      .catch(function () { return null; })
      .then(function (names) {
        if (names) return names;
        return fetch("Events/index.json")
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (m) { return Array.isArray(m) ? m : []; })
          .catch(function () { return []; });
      });
  }

  /**
   * Events are files dropped into /Events: every <name>.PNG pairs with a
   * <name>.json sidecar (a plain <name>.txt still works). The JSON carries
   * display attributes — title, text, kicker, date, cta, link, image — and
   * ANY extra keys the author adds are preserved and shown in the reader.
   */
  function loadEvents() {
    if (!global.fetch) return;
    fetchEventListing()
      .then(function (names) {
        if (!Array.isArray(names)) names = [];
        var byLower = {};
        names.forEach(function (n) { byLower[n.toLowerCase()] = n; });

        var bases = {};
        names.forEach(function (n) {
          if (n.charAt(0) === "." || /^index\.(json|png|txt)$/i.test(n)) return;
          var m = n.match(/^(.*)\.(png|json|txt)$/i);
          if (m) bases[m[1]] = true;
        });

        events = Object.keys(bases).sort().map(function (base) {
          var png = byLower[(base + ".png").toLowerCase()] || null;
          var json = byLower[(base + ".json").toLowerCase()] || null;
          var txt = byLower[(base + ".txt").toLowerCase()] || null;
          return {
            base: base,
            title: prettify(base),
            img: png ? "Events/" + png : null,
            sidecar: json
              ? { file: "Events/" + json, json: true }
              : txt ? { file: "Events/" + txt, json: false } : null,
            meta: {},
          };
        });

        // read every sidecar up front so titles, text and extra attributes
        // are ready for the stage, the cards and the reader
        var sidecarErrors = [];
        return Promise.all(events.map(function (ev) {
          if (!ev.sidecar) return null;
          return fetch(ev.sidecar.file)
            .then(function (r) {
              return r.ok ? (ev.sidecar.json ? r.json() : r.text()) : null;
            })
            .then(function (data) {
              if (ev.sidecar.json) {
                ev.meta = data && typeof data === "object" ? data : {};
              } else {
                ev.meta = { text: typeof data === "string" ? data : "" };
              }
            })
            .catch(function (err) {
              ev.meta = {};
              sidecarErrors.push(ev.sidecar.file);
              if (global.console && console.warn) {
                console.warn("Event sidecar unreadable:", ev.sidecar.file, err);
              }
            });
        })).then(function () {
          events.forEach(function (ev) {
            if (ev.meta.title) ev.title = String(ev.meta.title).slice(0, 60);
            if (!ev.img && ev.meta.image) ev.img = resolveEventImage(ev.meta.image);
          });
          $("lobby-nav").hidden = events.length === 0; // nothing posted → no button
          if (sidecarErrors.length) {
            toast("Could not read: " + sidecarErrors.join(", "));
          }
          renderEvents();
          buildDots();
          if (currentStage === "__event") showEventStage();
          startEventCarousel();
        });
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
      if (ev.img) {
        var img = document.createElement("img");
        img.src = ev.img;
        img.alt = ev.title;
        img.loading = "lazy";
        card.appendChild(img);
      } else {
        card.classList.add("no-img");
      }
      var cap = document.createElement("span");
      cap.textContent = ev.title;
      card.appendChild(cap);
      if (ev.meta && ev.meta.date) {
        var dt = document.createElement("small");
        dt.className = "ev-date";
        dt.textContent = String(ev.meta.date).slice(0, 40);
        card.appendChild(dt);
      }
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

  // keys with a dedicated meaning — everything else is an extra attribute
  var META_KEYS = {
    title: 1, text: 1, kicker: 1, date: 1, cta: 1, link: 1, image: 1,
  };

  function openEvent(ev) {
    $("events-grid").hidden = true;
    $("events-empty").hidden = true;
    $("ev-detail").hidden = false;
    var meta = ev.meta || {};

    if (ev.img) {
      $("ev-img").src = ev.img;
      $("ev-img").hidden = false;
      $("ev-img").alt = ev.title;
    } else {
      $("ev-img").removeAttribute("src");
      $("ev-img").hidden = true;
    }
    $("ev-title").textContent = ev.title;
    $("ev-text").textContent =
      meta.text || (meta.date ? String(meta.date) : "No description posted for this event.");

    var oldClaim = $("ev-claim");
    if (oldClaim) oldClaim.remove();
    var reward = parseReward(meta.reward);
    if (reward) {
      var claim = document.createElement("button");
      claim.className = "btn primary";
      claim.id = "ev-claim";
      var refreshClaim = function () {
        var left = eventLimit(ev) - Profile.claimCount(ev.base.toLowerCase());
        claim.textContent = left > 0
          ? (meta.cta || "Open pack") + (left > 1 ? " \u00b7 " + left + " left" : "")
          : "Limit reached";
        claim.disabled = left <= 0;
      };
      refreshClaim();
      claim.addEventListener("click", function () {
        claimEvent(ev);
        refreshClaim();
      });
      $("ev-detail").insertBefore(claim, $("ev-text"));
    }

    // any extra attributes are listed automatically — new JSON keys need
    // no code changes to show up here
    var old = $("ev-props");
    if (old) old.remove();
    var extra = Object.keys(meta).filter(function (k) {
      return !META_KEYS[k] && meta[k] != null && meta[k] !== "";
    });
    if (extra.length) {
      var box = document.createElement("div");
      box.className = "ev-props";
      box.id = "ev-props";
      extra.forEach(function (k) {
        var row = document.createElement("div");
        row.className = "ev-prop";
        var b = document.createElement("b");
        b.textContent = prettify(k);
        var sp = document.createElement("span");
        var v = meta[k];
        sp.textContent = typeof v === "object" ? JSON.stringify(v) : String(v);
        row.appendChild(b);
        row.appendChild(sp);
        box.appendChild(row);
      });
      $("ev-detail").appendChild(box);
    }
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
      var bLocked = boardForSale(id) && !Profile.owns("board:" + id);
      b.className = "theme-thumb" + (id === settings.board ? " on" : "") +
        (bLocked ? " locked" : "");
      b.title = Themes.boardName(id) +
        (bLocked ? " — locked, unlock it in the Event Shop" : "");
      b.style.backgroundImage = "url('" + Themes.boardUrl(id) + "')";
      b.onclick = function () {
        if (bLocked) { toast("Locked — unlock it in the Event Shop"); return; }
        settings.board = id; saveSettings(); buildThemeGrids();
        renderStageBoard(STAGES[currentStage] || STAGES.blitz);
      };
      bg.appendChild(b);
    });

    var pg = $("piece-grid");
    pg.innerHTML = "";
    Themes.pieceIds.forEach(function (id) {
      var b = document.createElement("button");
      var pLocked = pieceForSale(id) && !Profile.owns("piece:" + id);
      b.className = "theme-thumb pieces" + (id === settings.pieces ? " on" : "") +
        (pLocked ? " locked" : "");
      b.title = Themes.pieceName(id) +
        (pLocked ? " — locked, unlock it in the Event Shop" : "");
      ["wk", "bk"].forEach(function (p) {
        var img = document.createElement("img");
        img.src = Themes.pieceUrl(id, p);
        img.alt = "";
        b.appendChild(img);
      });
      if (pLocked) b.classList.add("greyed");
      b.onclick = function () {
        if (pLocked) { toast("Locked — unlock it in the Event Shop"); return; }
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

    // pack opening cutscene
    $("pack-continue").addEventListener("click", closePack);

    // Event Shop
    $("shop-close").addEventListener("click", closeShop);
    $("shop-overlay").addEventListener("click", function (e) {
      if (e.target === $("shop-overlay")) closeShop();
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
        if (!ev) return;
        var reward = parseReward(ev.meta && ev.meta.reward);
        if (reward) {
          claimEvent(ev);
          return;
        }
        var link = ev.meta && ev.meta.link;
        if (link) { global.location.href = String(link); return; }
        openEvents();
        openEvent(ev);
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
      if (!$("pack-overlay").hidden) closePack();
      else if (!$("shop-overlay").hidden) closeShop();
      else if (!$("events-overlay").hidden) closeEvents();
      else if (!$("profile-overlay").hidden) closeProfile();
      else if (!$("settings-overlay").hidden) closeSettings();
      else if (!$("hud-menu").hidden) $("hud-menu").hidden = true;
    });
  }

  /* ============================================================ init === */

  function init() {
    buildShopCatalog();
    grandfatherEquipped();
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
