/* ==========================================================================
 * analyze.js — real-time game analysis
 *
 * Replays the game's SAN history, asks AI.createAnalyzer() to evaluate each
 * position (one at a time, newest first) and derives:
 *
 *   • the eval for the bar          → Analyzer.configure({ onEval })
 *   • a classification per move     → Analyzer.configure({ onMark })
 *     book | brilliant | great | best | excellent | good |
 *     inaccuracy | mistake | blunder | missed
 *
 * Classification rules (loss = centipawns the mover gave away vs. the top
 * line of the position before the move):
 *   book      — early opening move from the built-in opening book
 *   brilliant — engine's top move that also sacrifices ≥ 2 pawns of material
 *   great     — engine's top move when the alternatives are ≥ 1.5 pawns worse
 *   best      — engine's top move (also: delivered mate / reached the hill)
 *   excellent — loss ≤ 10      good      — loss ≤ 60
 *   inaccuracy— loss ≤ 180     mistake   — loss ≤ 400      else blunder
 *   missed    — position was winning for the mover (≥ +4) before the move
 *               and no longer winning (< +1) after it — a stronger move
 *               existed; checked after book/best, before the loss ladder
 *
 * Classic <script>; exposes window.Analyzer.
 * ========================================================================== */
(function (global) {
  "use strict";

  var E = global.ChessEngine;

  var VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
  var MATE_CP = 99950; // eval used for a decided game (bar + loss maths)

  // ------------------------------------------------------------- book ----
  // Key: space-joined uci move path from the start position.
  // Value: the book replies for the side to move.
  var BOOK = {
    "": ["e2e4", "d2d4", "c2c4", "g1f3"],

    "e2e4": ["c7c5", "e7e5", "e7e6", "c7c6", "d7d5"],
    "d2d4": ["d7d5", "g8f6", "e7e6", "c7c5"],
    "c2c4": ["e7e5", "d7d5", "g8f6", "e7e6"],
    "g1f3": ["d7d5", "g8f6", "c7c5"],

    "e2e4 e7e5": ["g1f3", "b1c3", "f2f4"],
    "e2e4 c7c5": ["g1f3", "b1c3"],
    "e2e4 e7e6": ["d2d4", "g1f3"],
    "e2e4 c7c6": ["d2d4", "g1f3"],
    "e2e4 d7d5": ["e4d5", "d2d4", "b1c3"],
    "e2e4 d7d5 e4d5": ["g8f6"],

    "d2d4 d7d5": ["c2c4", "g1f3"],
    "d2d4 g8f6": ["c2c4", "g1f3"],
    "d2d4 e7e6": ["c2c4", "g1f3"],
    "d2d4 c7c5": ["c2c4", "g1f3"],

    "c2c4 e7e5": ["b1c3", "g1f3"],
    "c2c4 d7d5": ["b1c3", "g1f3"],
    "c2c4 g8f6": ["b1c3", "g1f3", "d2d4"],
    "c2c4 e7e6": ["b1c3", "g1f3", "d2d4"],

    "g1f3 d7d5": ["d2d4", "c2c4"],
    "g1f3 g8f6": ["c2c4", "d2d4"],
    "g1f3 c7c5": ["c2c4", "d2d4"],

    "e2e4 e7e5 g1f3": ["b8c6", "g8f6", "d7d6"],
    "e2e4 e7e5 g1f3 b8c6": ["f1b5", "f1c4", "d2d4"],
    "e2e4 e7e5 g1f3 g8f6": ["d2d4", "b1c3"],
    "e2e4 e7e5 g1f3 b8c6 f1b5": ["a7a6", "g8f6", "d7d6"],
    "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6": ["b5a4"],
    "e2e4 e7e5 g1f3 b8c6 f1c4": ["f8c5", "g8f6", "d7d6"],
    "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5": ["c2c3", "d2d3"],
    "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6": ["d2d3", "f3g5"],

    "e2e4 c7c5 g1f3": ["d7d6", "b8c6", "e7e6", "g8f6"],
    "e2e4 c7c5 g1f3 d7d6": ["d2d4"],
    "e2e4 c7c5 g1f3 b8c6": ["d2d4", "f1b5"],

    "d2d4 d7d5 c2c4": ["e7e6", "c7c6", "d5c4"],
    "d2d4 d7d5 c2c4 e7e6": ["b1c3", "g1f3"],
    "d2d4 d7d5 c2c4 c7c6": ["g1f3", "b1c3"],
    "d2d4 d7d5 c2c4 d5c4": ["e2e4", "g1f3"],

    "d2d4 g8f6 c2c4": ["e7e6", "g7g6", "c7c5", "d7d5"],
    "d2d4 g8f6 c2c4 e7e6": ["b1c3", "g1f3"],
    "d2d4 g8f6 c2c4 g7g6": ["b1c3", "g1f3"],
    "d2d4 g8f6 c2c4 c7c5": ["g1f3", "b1c3"],
  };

  // ------------------------------------------------------------ state ----

  var onEval = null;
  var onMark = null;
  var engine = null;
  var enabled = false;
  var S = null; // per-game state (see blank())

  function blank() {
    return {
      startFen: null,
      variant: "standard",
      sans: [],       // SAN history (as replayed)
      fens: [],       // fens[i] = position before move i (fens[0] = start)
      turns: [],      // turns[i] = side to move at position i
      ucis: [],       // ucis[i] = encoded move i
      pieces: [],     // pieces[i] = moving piece letter
      captureds: [],  // captureds[i] = captured piece letter or null
      tos: [],        // tos[i] = destination index
      analyses: [],   // analyses[i] = [{uci,cp,mate}] | [] (decided) | undefined
      marks: [],      // marks[i] = classification | undefined
      inBook: true,
      pumping: false,
      focus: null,    // ply the player is inspecting — analysed first
    };
  }

  // ------------------------------------------------------------- uci ----

  function sqName(i) {
    return E.squareName(i);
  }

  /** File of the castling rook for (color, side) from a Shredder FEN. */
  function castleRookTarget(fen, color, side) {
    var parts = String(fen).split(" ");
    var rights = parts[3] || "-";
    if (rights === "-") return null;
    var files = [];
    for (var i = 0; i < rights.length; i++) {
      var ch = rights[i];
      var isWhite = ch === ch.toUpperCase();
      if ((color === "w") !== isWhite) continue;
      var f = ch.toUpperCase().charCodeAt(0) - 65; // A..H -> 0..7
      if (f >= 0 && f <= 7) files.push(f);
    }
    if (!files.length) return null;
    files.sort(function (a, b) { return a - b; });
    // the kingside rook always sits on the higher file
    var file = side === "k" ? files[files.length - 1] : files[0];
    return file + (color === "w" ? 56 : 0);
  }

  /**
   * uci for a move record. Chess960 castling is normalised to Stockfish's
   * king-takes-rook encoding so played move and engine line match.
   */
  function encodeRec(rec, prevFen, variant) {
    if (rec.drop != null) return rec.drop + "@" + sqName(rec.to);
    var flags = rec.flags || "";
    if (
      variant === "chess960" &&
      (flags.indexOf("k") >= 0 || flags.indexOf("q") >= 0)
    ) {
      var rook = castleRookTarget(prevFen, rec.color, flags.indexOf("k") >= 0 ? "k" : "q");
      if (rook != null) return sqName(rec.from) + sqName(rook);
    }
    return (
      sqName(rec.from) +
      sqName(rec.to) +
      (rec.promotion ? String(rec.promotion).toLowerCase() : "")
    );
  }

  // ------------------------------------------------------ classification --

  function whiteEval(list, turn) {
    // engine scores are from the side-to-move's perspective
    return turn === "w" ? list[0].cp : -list[0].cp;
  }

  /** Score of `list` (side-to-move POV) from `mover`'s perspective. */
  function moverEval(list, turn, mover) {
    var white = whiteEval(list, turn); // white POV first
    return mover === "w" ? white : -white;
  }

  function bookMove(i) {
    var st = S;
    if (st.variant !== "standard" || !st.inBook || i >= 24) return false;
    var path = st.ucis.slice(0, i).join(" ");
    var replies = BOOK[path];
    return !!replies && replies.indexOf(st.ucis[i]) >= 0;
  }

  /** Does move i leave the mover's piece on `to` captured at a loss? */
  function sacrifice(i, gAfter) {
    var st = S;
    var to = st.tos[i];
    if (to == null || to < 0) return false;
    var mover = st.turns[i];
    var them = mover === "w" ? "b" : "w";
    var gain = st.captureds[i] ? VALUES[String(st.captureds[i]).toLowerCase()] || 0 : 0;
    var onTo = gAfter.board[to];
    var loss = 0;
    if (onTo) {
      var own = mover === "w" ? onTo === onTo.toUpperCase() : onTo === onTo.toLowerCase();
      if (own && gAfter.isAttacked(to, them)) {
        loss = VALUES[onTo.toLowerCase()] || 0;
      }
    } else {
      // the moving piece is gone — atomic explosion took it with the capture
      loss = VALUES[String(st.pieces[i]).toLowerCase()] || 0;
    }
    return gain - loss <= -200; // gave up ≥ 2 pawns
  }

  function classifyMove(i) {
    var st = S;
    if (st.marks[i] !== undefined) return;
    var before = st.analyses[i];
    var after = st.analyses[i + 1];
    if (!before || !before.length || !after) return; // not analysed yet

    var mover = st.turns[i];
    var s1 = before[0];
    var winner = null;
    var gAfter = null;

    var playedMover;
    if (after.length) {
      playedMover = mover === "w" ? whiteEval(after, st.turns[i + 1]) : -whiteEval(after, st.turns[i + 1]);
    } else {
      // the game is decided by this move (mate / hill / horde / ...)
      gAfter = new E.ChessGame(st.fens[i + 1], { variant: st.variant });
      var status = gAfter.status();
      winner = !status.over
        ? null
        : status.result === "1-0"
        ? "w"
        : status.result === "0-1"
        ? "b"
        : "draw";
      var tw = winner === "draw" ? 0 : winner === "w" ? MATE_CP : -MATE_CP;
      playedMover = mover === "w" ? tw : -tw;
    }

    var loss = s1.cp - playedMover;
    if (loss < 0) loss = 0;

    var cls;
    if (winner === mover) {
      cls = "best"; // delivered mate / reached the hill / exploded the king
    } else if (bookMove(i)) {
      cls = "book";
    } else {
      var playedBest = st.ucis[i] === s1.uci;
      if (playedBest) {
        if (!gAfter) gAfter = new E.ChessGame(st.fens[i + 1], { variant: st.variant });
        var gap = before[1] ? s1.cp - before[1].cp : 0;
        cls =
          sacrifice(i, gAfter)
            ? "brilliant"
            : gap >= 150
            ? "great"
            : "best";
      } else if (
        // winning for the mover before the move (≥ +4, incl. mate), no
        // longer winning (< +1) after it — a stronger move was available;
        // a decided position right after the move is never "missed"
        moverEval(before, st.turns[i], mover) >= 400 &&
        after.length &&
        moverEval(after, st.turns[i + 1], mover) < 100
      ) {
        cls = "missed";
      } else if (loss <= 10) cls = "excellent";
      else if (loss <= 60) cls = "good";
      else if (loss <= 180) cls = "inaccuracy";
      else if (loss <= 400) cls = "mistake";
      else cls = "blunder";
    }

    if (cls !== "book") st.inBook = false;
    st.marks[i] = cls;
    if (onMark) onMark(i, cls);
  }

  // ------------------------------------------------------------ eval ----

  /**
   * Report the eval of one analysed position (white POV).
   * @param {number} [ply] position index; defaults to the head of the line.
   *   A `null` payload is only ever sent for the head (bar goes pending).
   */
  function emitEval(ply) {
    if (!onEval) return;
    var st = S;
    var cur = st.sans.length;
    var idx = ply == null ? cur : ply;
    var a = st.analyses[idx];
    if (a === undefined) {
      if (idx === cur) onEval(null); // pending — the bar dims until it lands
      return;
    }
    if (!a.length) {
      var g = new E.ChessGame(st.fens[idx], { variant: st.variant });
      var s = g.status();
      var cp =
        !s.over || s.result === "1/2-1/2" ? 0 : s.result === "1-0" ? MATE_CP : -MATE_CP;
      onEval({ cp: cp, mate: null, ply: idx });
      return;
    }
    var turn = st.turns[idx];
    var cp2 = turn === "w" ? a[0].cp : -a[0].cp;
    var mate = a[0].mate == null ? null : turn === "w" ? a[0].mate : -a[0].mate;
    onEval({ cp: cp2, mate: mate, ply: idx });
  }

  // ------------------------------------------------------------- pump ----

  function pump() {
    if (!enabled || !engine || !S || S.pumping) return;
    var st = S;
    var n = st.sans.length;
    // Priority order matters: the player steps *forward* from the start, so a
    // newest-first back-fill leaves every ply they land on still pending.
    //   1. the ply being inspected (instant feedback while stepping)
    //   2. the live head (the eval bar during play)
    //   3. ascending from the start (so stepping forward is already covered)
    var target = -1;
    if (st.focus != null && st.focus <= n && st.analyses[st.focus] === undefined) {
      target = st.focus;
    } else if (st.analyses[n] === undefined) {
      target = n;
    } else {
      for (var j = 0; j <= n; j++) {
        if (st.analyses[j] === undefined) { target = j; break; }
      }
    }
    if (target < 0) {
      emitEval();
      return;
    }
    st.pumping = true;
    engine.analyze(
      st.fens[target],
      { variant: st.variant, timeMs: 500 },
      function (list) {
        if (st !== S) return; // a new game started meanwhile
        st.pumping = false;
        if (list === null) return; // cancelled — a later update retries
        st.analyses[target] = list;
        // report this position too — the bar can be inspecting any ply
        emitEval(target);
        for (var i = 0; i < st.sans.length; i++) {
          if (st.marks[i] === undefined && st.analyses[i] && st.analyses[i + 1]) {
            classifyMove(i);
          }
        }
        pump();
      }
    );
  }

  // ------------------------------------------------------------ public ---

  function setEnabled(v) {
    if (v === enabled) return;
    enabled = v;
    if (enabled) {
      if (!engine && global.AI && global.AI.createAnalyzer) {
        engine = global.AI.createAnalyzer();
      }
      // re-analyse and re-mark from scratch when (re)enabled
      if (S) {
        S.analyses = [];
        S.marks = [];
        S.inBook = true;
        S.pumping = false;
      }
      if (engine) pump();
    } else {
      if (engine) engine.destroy();
      engine = null;
      if (S) {
        S.analyses = [];
        S.marks = [];
        S.pumping = false;
      }
    }
  }

  function reset() {
    S = blank();
    if (onEval) onEval(null);
  }

  /**
   * Sync with the game. Called after every move, takeback or state apply.
   * @param {{startFen:string, variant:string, sans:string[]}} opts
   */
  function update(opts) {
    if (!opts || !opts.startFen) return;
    var variant = opts.variant || "standard";
    var sans = opts.sans || [];

    if (!S || S.startFen !== opts.startFen || S.variant !== variant) {
      S = blank();
      S.startFen = opts.startFen;
      S.variant = variant;
      if (onEval) onEval(null);
    }

    var g;
    try {
      g = new E.ChessGame(opts.startFen, { variant: variant });
    } catch (e) {
      return;
    }
    var fens = [g.fen()];
    var turns = [g.turn];
    var ucis = [];
    var pieces = [];
    var captureds = [];
    var tos = [];
    var n = 0;
    for (; n < sans.length; n++) {
      var rec = g.move(sans[n]);
      if (!rec) break;
      ucis.push(encodeRec(rec, fens[n], variant));
      pieces.push(rec.piece);
      captureds.push(rec.captured);
      tos.push(rec.to);
      fens.push(g.fen());
      turns.push(g.turn);
    }

    // keep analyses/marks only as far as the positions still match
    var keep = 0;
    var maxKeep = Math.min(S.fens.length, fens.length);
    while (keep < maxKeep && S.fens[keep] === fens[keep]) keep++;
    if (keep < S.analyses.length) S.analyses.length = keep;
    if (keep < S.marks.length) S.marks.length = keep;
    // running book flag: still in book only if every kept mark was book
    S.inBook = true;
    for (var i = 0; i < keep; i++) {
      if (S.marks[i] !== "book") {
        S.inBook = false;
        break;
      }
    }

    S.sans = sans.slice(0, n);
    S.fens = fens;
    S.turns = turns;
    S.ucis = ucis;
    S.pieces = pieces;
    S.captureds = captureds;
    S.tos = tos;

    emitEval();
    pump();
  }

  global.Analyzer = {
    configure: function (cbs) {
      onEval = (cbs && cbs.onEval) || null;
      onMark = (cbs && cbs.onMark) || null;
    },
    setEnabled: setEnabled,
    reset: reset,
    update: update,
    /**
     * Tell the pump which ply the player is looking at, so it is analysed
     * next instead of being left pending while they step through the game.
     * @param {number|null} ply
     */
    focus: function (ply) {
      if (!S) return;
      var n = S.sans.length;
      S.focus = ply == null || ply < 0 || ply > n ? null : ply;
      pump();
    },
    isEnabled: function () { return enabled; },
    /**
     * Engine's best line for a position index (0 = start, so the position
     * before move i is index i), or null when it has not been analysed yet
     * (or the game is decided there).
     * @param {number} ply analyses index — not the 1-based move ply
     * @returns {{uci:string, cp:number, mate:number|null}|null}
     */
    bestmove: function (ply) {
      var a = S && S.analyses ? S.analyses[ply] : null;
      if (!a || !a.length) return null;
      return {
        uci: a[0].uci,
        cp: a[0].cp,
        mate: a[0].mate == null ? null : a[0].mate,
      };
    },
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
