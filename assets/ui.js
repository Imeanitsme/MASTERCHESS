/* ==========================================================================
 * ui.js — board rendering & input
 *
 *  - 64 square divs (highlight layer) + absolutely-placed piece elements
 *  - click-to-move AND drag-and-drop (pointer events, works on touch)
 *  - legal-move dots / capture rings, last-move & check highlights,
 *    coordinates, board flip, move animation, promotion chooser
 *
 * Classic <script>; exposes window.UI.
 * ========================================================================== */
(function (global) {
  "use strict";

  var E = global.ChessEngine;

  var boardEl, sqLayer, pieceLayer, promoOverlay;
  var sqBySq = {};        // board index -> square div
  var pieceEls = {};      // board index -> piece element
  var orientation = "w";
  var interactive = false;
  var cb = {};            // { canMove, onMove, onChange }
  var selected = null;
  var targets = [];       // [{ sq, capture }]
  var dropType = null;    // crazyhouse: piece type currently selected for dropping
  var lastMove = null;    // [from, to]
  var checkSq = null;
  var drag = null;
  var promoState = null;

  // ------------------------------------------------------------- helpers --

  function disp(sq) { return orientation === "w" ? sq : 63 - sq; }
  function boardIdxOf(d) { return orientation === "w" ? d : 63 - d; }

  function place(el, sq) {
    var d = disp(sq);
    el.style.left = (d & 7) * 12.5 + "%";
    el.style.top = (d >> 3) * 12.5 + "%";
  }

  function squareFromPoint(clientX, clientY) {
    var r = boardEl.getBoundingClientRect();
    var x = clientX - r.left;
    var y = clientY - r.top;
    if (x < 0 || y < 0 || x >= r.width || y >= r.height) return -1;
    var col = Math.floor((x / r.width) * 8);
    var row = Math.floor((y / r.height) * 8);
    return boardIdxOf(row * 8 + col);
  }

  function pieceImgName(piece) {
    // piece: "P".."K" white, "p".."k" black  ->  wp..wk / bp..bk
    var color = piece === piece.toUpperCase() ? "w" : "b";
    return color + piece.toLowerCase();
  }

  // Custom Workshop pieces are addressed by their own board letter; they
  // render from the icon the player imported instead of a sprite file.
  var customByLetter = {}; // "A" -> { icon, name }

  /** @param {Array} customs piece definitions @param {Array} letters board letters */
  function setCustoms(customs, letters) {
    customByLetter = {};
    if (!customs || !letters) return;
    for (var i = 0; i < customs.length && i < letters.length; i++) {
      customByLetter[letters[i]] = customs[i];
    }
  }

  /** Absolute src for a board piece — sprite URL, or the imported icon. */
  function pieceSrc(piece) {
    var def = customByLetter[String(piece).toUpperCase()];
    if (def && def.icon) return def.icon;
    return global.Themes.pieceUrl(
      global.__pieceSet || global.Themes.DEFAULT_PIECES,
      pieceImgName(piece)
    );
  }

  /** True when this board letter belongs to a Workshop piece. */
  function isCustomPiece(piece) {
    return !!customByLetter[String(piece).toUpperCase()];
  }

  // ------------------------------------------------------------ squares ---

  function buildSquares() {
    sqLayer.innerHTML = "";
    sqBySq = {};
    for (var d = 0; d < 64; d++) {
      var sq = boardIdxOf(d);
      var div = document.createElement("div");
      div.className = "sq";
      div.dataset.sq = sq;
      var row = d >> 3, col = d & 7;

      if (row === 7) {
        var f = document.createElement("span");
        f.className = "coord file";
        f.textContent = "abcdefgh"[sq & 7];
        f.style.color = E.isLightSquare(sq) ? "rgba(0,0,0,.55)" : "rgba(255,255,255,.7)";
        div.appendChild(f);
      }
      if (col === 0) {
        var r2 = document.createElement("span");
        r2.className = "coord rank";
        r2.textContent = String(8 - (sq >> 3));
        r2.style.color = E.isLightSquare(sq) ? "rgba(0,0,0,.55)" : "rgba(255,255,255,.7)";
        div.appendChild(r2);
      }

      sqLayer.appendChild(div);
      sqBySq[sq] = div;
    }
    applyHighlights();
  }

  function applyHighlights() {
    for (var k in sqBySq) {
      var div = sqBySq[k];
      div.classList.remove("last", "sel", "check");
      var dot = div.querySelector(".dot, .ring");
      if (dot) dot.remove();
    }
    if (lastMove) {
      if (sqBySq[lastMove[0]]) sqBySq[lastMove[0]].classList.add("last");
      if (sqBySq[lastMove[1]]) sqBySq[lastMove[1]].classList.add("last");
    }
    if (selected != null && sqBySq[selected]) sqBySq[selected].classList.add("sel");
    if (checkSq != null && sqBySq[checkSq]) sqBySq[checkSq].classList.add("check");

    if (selected != null && cb.hints !== false) {
      for (var i = 0; i < targets.length; i++) {
        var t = targets[i];
        var sqDiv = sqBySq[t.sq];
        if (!sqDiv) continue;
        var mark = document.createElement("span");
        mark.className = t.capture ? "ring" : "dot";
        sqDiv.appendChild(mark);
      }
    }
  }

  // ------------------------------------------------------------- pieces ---

  function makePieceEl(piece, sq) {
    var el = document.createElement("div");
    el.className = "piece" + (isCustomPiece(piece) ? " custom" : "");
    var img = document.createElement("img");
    img.src = pieceSrc(piece);
    img.alt = piece;
    img.draggable = false;
    el.appendChild(img);
    place(el, sq);
    pieceLayer.appendChild(el);
    return el;
  }

  function renderPieces(board) {
    pieceLayer.innerHTML = "";
    pieceEls = {};
    for (var sq = 0; sq < 64; sq++) {
      var p = board[sq];
      if (!p) continue;
      pieceEls[sq] = makePieceEl(p, sq);
    }
  }

  /** Full redraw of pieces from a board array (no animation). */
  function setBoard(board) {
    renderPieces(board);
  }

  /**
   * Animate a move that was just applied to the game:
   * slide the moving piece, drop the captured one, slide the castling rook,
   * swap the promoted piece when it lands.
   */
  function syncAnimated(move) {
    // crazyhouse drop — the piece appears on the target square
    if (move.drop != null) {
      var dColor = move.color || "w";
      var dPiece = dColor === "w" ? move.drop.toUpperCase() : move.drop;
      var dEl = makePieceEl(dPiece, move.to);
      dEl.style.opacity = "0";
      dEl.style.transform = "scale(.5)";
      requestAnimationFrame(function () {
        dEl.style.transition = "opacity .15s ease, transform .15s ease";
        dEl.style.opacity = "1";
        dEl.style.transform = "scale(1)";
      });
      pieceEls[move.to] = dEl;
      setTimeout(function () { hardVerify(); }, 220);
      return;
    }

    var fromEl = pieceEls[move.from];
    var toEl = pieceEls[move.to];

    if (move.captured) {
      var capSq = move.to;
      if (move.flags && move.flags.indexOf("e") >= 0) {
        capSq = move.color === "w" ? move.to + 8 : move.to - 8;
      }
      var capEl = pieceEls[capSq];
      if (capEl) {
        capEl.style.opacity = "0";
        capEl.style.transition = "opacity .12s";
        (function (el) {
          setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 130);
        })(capEl);
        delete pieceEls[capSq];
      }
    } else if (toEl && toEl !== fromEl) {
      // replacing (promotion without capture is handled below)
      pieceLayer.removeChild(toEl);
      delete pieceEls[move.to];
    }

    if (fromEl) {
      delete pieceEls[move.from];
      pieceEls[move.to] = fromEl;
      place(fromEl, move.to);

      if (move.promotion) {
        setTimeout(function () {
          var img = fromEl.querySelector("img");
          if (img) {
            img.src = global.Themes.pieceUrl(
              global.__pieceSet || global.Themes.DEFAULT_PIECES,
              pieceImgName(move.color === "w" ? move.promotion.toUpperCase() : move.promotion)
            );
          }
        }, 170);
      }
    }

    // castling: slide the rook too
    if (move.flags && (move.flags.indexOf("k") >= 0 || move.flags.indexOf("q") >= 0)) {
      var rookFrom, rookTo;
      if (move.color === "w") {
        if (move.flags.indexOf("k") >= 0) { rookFrom = 63; rookTo = 61; }
        else { rookFrom = 56; rookTo = 59; }
      } else {
        if (move.flags.indexOf("k") >= 0) { rookFrom = 7; rookTo = 5; }
        else { rookFrom = 0; rookTo = 3; }
      }
      var rookEl = pieceEls[rookFrom];
      if (rookEl) {
        delete pieceEls[rookFrom];
        pieceEls[rookTo] = rookEl;
        place(rookEl, rookTo);
      }
    }

    // fix any square the engine changed that we did not track (safety net)
    setTimeout(function () { hardVerify(); }, 220);
  }

  /** Compare DOM against a board array; repair mismatches. */
  function hardVerify() {
    if (!cb.getBoard) return;
    var board = cb.getBoard();
    if (!board) return;
    var mismatch = false;
    for (var sq = 0; sq < 64; sq++) {
      var p = board[sq];
      var el = pieceEls[sq];
      if (!!p !== !!el) { mismatch = true; break; }
      if (p && el) {
        var img = el.querySelector("img");
        // compare against the full expected src: custom icons are data URLs,
        // which never contain a "/<letter>.png" path to match on
        if (!img || img.getAttribute("src") !== pieceSrc(p)) {
          mismatch = true;
          break;
        }
      }
    }
    if (mismatch) renderPieces(board);
  }

  // --------------------------------------------------------- highlights ---

  function setHighlights(opts) {
    selected = opts && opts.selected != null ? opts.selected : null;
    targets = (opts && opts.targets) || [];
    dropType = null;
    lastMove = (opts && opts.lastMove) || null;
    checkSq = opts && opts.check != null ? opts.check : null;
    applyHighlights();
  }

  /**
   * Update only the last-move & check highlights, leaving the current
   * selection untouched (used after every move).
   */
  function setStatic(lastMoveIn, checkIn) {
    lastMove = lastMoveIn || null;
    checkSq = checkIn == null ? null : checkIn;
    applyHighlights();
  }

  // ------------------------------------------------------- interaction ----

  function canMoveNow(sq) {
    if (!interactive) return false;
    if (promoState) return false;
    return cb.canMove ? !!cb.canMove(sq) : false;
  }

  function select(sq) {
    var t = cb.getTargets ? cb.getTargets(sq) : [];
    selected = sq;
    targets = t;
    if (dropType != null) {
      dropType = null;
      if (cb.onDeselect) cb.onDeselect();
    }
    applyHighlights();
  }

  function deselect() {
    var had = selected != null || targets.length || dropType != null;
    selected = null;
    targets = [];
    dropType = null;
    if (!had) return;
    applyHighlights();
    if (cb.onDeselect) cb.onDeselect();
  }

  /**
   * Enter drop mode: highlighted squares are the legal drop targets and a
   * click on one calls onMove(-1, sq, type).
   */
  function setDropMode(inTargets, type) {
    selected = -1;
    dropType = type || null;
    targets = inTargets || [];
    applyHighlights();
  }

  function tryMove(from, to) {
    if (from === to) return false;
    var ok = false;
    for (var i = 0; i < targets.length; i++) {
      if (targets[i].sq === to) { ok = true; break; }
    }
    if (!ok) return false;
    var dt = dropType;
    deselect();
    if (cb.onMove) cb.onMove(from, to, dt);
    return true;
  }

  function onPointerDown(e) {
    if (e.button === 2) { deselect(); return; }
    if (e.button !== 0 || promoState) return;
    var sq = squareFromPoint(e.clientX, e.clientY);
    if (sq < 0) return;

    // click on a highlighted target → move (or drop, when selected === -1)
    if (selected != null) {
      var isTarget = false;
      for (var i = 0; i < targets.length; i++) if (targets[i].sq === sq) { isTarget = true; break; }
      if (isTarget) {
        e.preventDefault();
        tryMove(selected, sq);
        return;
      }
      // drop mode: clicking anything that is not a legal target cancels it
      if (selected === -1) {
        deselect();
        return;
      }
    }

    if (canMoveNow(sq)) {
      e.preventDefault();
      select(sq);
      drag = {
        from: sq,
        x0: e.clientX,
        y0: e.clientY,
        active: false,
        ghost: null,
        origin: pieceEls[sq] || null,
      };
      try { boardEl.setPointerCapture(e.pointerId); } catch (err) {}
    } else {
      deselect();
    }
  }

  function onPointerMove(e) {
    if (!drag) return;
    var dx = e.clientX - drag.x0;
    var dy = e.clientY - drag.y0;
    if (!drag.active && dx * dx + dy * dy > 36) {
      drag.active = true;
      var size = boardEl.getBoundingClientRect().width / 8;
      var ghost = document.createElement("img");
      ghost.src = drag.origin.querySelector("img").src;
      ghost.style.cssText =
        "position:fixed;z-index:300;pointer-events:none;width:" + size + "px;height:" + size +
        "px;object-fit:contain;object-position:bottom;transform:translate(-50%,-85%);filter:drop-shadow(0 6px 8px rgba(0,0,0,.45));";
      document.body.appendChild(ghost);
      drag.ghost = ghost;
      if (drag.origin) drag.origin.style.opacity = "0.3";
    }
    if (drag.active && drag.ghost) {
      drag.ghost.style.left = e.clientX + "px";
      drag.ghost.style.top = e.clientY + "px";
      e.preventDefault();
    }
  }

  function onPointerUp(e) {
    if (!drag) return;
    var d = drag;
    drag = null;
    try { boardEl.releasePointerCapture(e.pointerId); } catch (err) {}

    if (d.ghost) d.ghost.remove();
    if (d.origin) d.origin.style.opacity = "";

    if (!d.active) return; // plain click — selection handled in down

    var to = squareFromPoint(e.clientX, e.clientY);
    if (to < 0 || !tryMove(d.from, to)) {
      // dropped somewhere illegal — keep selection so the player can retry
      select(d.from);
    }
  }

  // --------------------------------------------------------- promotion ----

  function askPromotion(color, done) {
    promoState = done;
    var set = global.__pieceSet || global.Themes.DEFAULT_PIECES;
    var buttons = promoOverlay.querySelectorAll("button[data-p]");
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      var p = b.dataset.p;
      if (!p) continue; // cancel button
      b.querySelector("img").src = global.Themes.pieceUrl(
        set, color + p
      );
      b.onclick = (function (piece) {
        return function () {
          var cbFn = promoState;
          promoState = null;
          promoOverlay.hidden = true;
          if (cbFn) cbFn(piece);
        };
      })(p);
    }
    var cancel = promoOverlay.querySelector(".promo-cancel");
    cancel.onclick = function () {
      var cbFn = promoState;
      promoState = null;
      promoOverlay.hidden = true;
      if (cbFn) cbFn(null);
    };
    promoOverlay.hidden = false;
  }

  // ---------------------------------------------------------------- API ---

  var UI = {
    init: function (boardElIn, callbacks) {
      boardEl = boardElIn;
      sqLayer = boardEl.querySelector("#sq-layer");
      pieceLayer = boardEl.querySelector("#piece-layer");
      promoOverlay = boardEl.querySelector("#promo");
      cb = callbacks || {};

      boardEl.style.touchAction = "none";
      boardEl.addEventListener("contextmenu", function (e) { e.preventDefault(); });
      boardEl.addEventListener("pointerdown", onPointerDown);
      boardEl.addEventListener("pointermove", onPointerMove);
      boardEl.addEventListener("pointerup", onPointerUp);
      boardEl.addEventListener("pointercancel", function () {
        if (drag) {
          if (drag.ghost) drag.ghost.remove();
          if (drag.origin) drag.origin.style.opacity = "";
          drag = null;
        }
      });

      buildSquares();
    },

    setInteractive: function (v) {
      interactive = !!v;
      if (!interactive) deselect();
    },

    setHints: function (v) { cb.hints = !!v; applyHighlights(); },

    setBoard: setBoard,
    setCustoms: setCustoms,
    /** Icon src for a board letter (sprite URL, or the imported custom icon). */
    iconFor: function (piece) { return pieceSrc(piece); },
    syncAnimated: syncAnimated,
    setHighlights: setHighlights,
    setStatic: setStatic,
    setDropMode: setDropMode,
    select: select,
    askPromotion: askPromotion,

    orientation: function () { return orientation; },
    /** Map a square index to its displayed cell (0=a8 … 63=h1 when white). */
    disp: function (sq) { return disp(sq); },
    setOrientation: function (o) {
      if (o === orientation) return;
      orientation = o;
      buildSquares();
      if (cb.getBoard) renderPieces(cb.getBoard());
    },
    flip: function () {
      UI.setOrientation(orientation === "w" ? "b" : "w");
    },

    /** Repaint pieces after a piece-set change. */
    refreshPieceSet: function () {
      if (cb.getBoard) renderPieces(cb.getBoard());
    },

    deselect: deselect,
  };

  global.UI = UI;
})(typeof globalThis !== "undefined" ? globalThis : this);
