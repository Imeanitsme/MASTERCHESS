/*!
 * chess.js — a complete chess rules engine (FIDE-accurate).
 *
 * Features:
 *  - full legal move generation (pins, checks, en passant, castling, promotion)
 *  - SAN generation & parsing, FEN load/save
 *  - game ending: checkmate, stalemate, insufficient material,
 *    threefold repetition, 50-move rule
 *  - make/unmake with an undo stack (used by perft tests and takebacks)
 *
 * Works as a classic <script> in the browser and as a CommonJS module in Node.
 */
(function (global) {
  "use strict";

  var START_FEN =
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  var HORDE_FEN =
    "rnbqkbnr/pppppppp/8/1PP2PP1/PPPPPPPP/PPPPPPPP/PPPPPPPP/PPPPPPPP w kq - 0 1";
  var RACING_FEN = "8/8/8/8/8/8/krbnNBRK/qrbnNBRQ w - - 0 1";
  var FILES = "abcdefgh";
  var WHITE = "w";
  var BLACK = "b";

  // ---------------------------------------------------------- variants ----

  var VARIANTS = {
    standard: { name: "Standard", desc: "Classic chess", stockfish: true },
    chess960: { name: "Chess960", desc: "Random start, castling to the usual squares", stockfish: true },
    atomic: { name: "Atomic", desc: "Captures explode nearby pieces", stockfish: false },
    koth: { name: "King of the Hill", desc: "Reach the centre with your king to win", stockfish: false },
    threecheck: { name: "Three-Check", desc: "Give three checks to win", stockfish: false },
    crazyhouse: { name: "Crazyhouse", desc: "Drop captured pieces back onto the board", stockfish: false },
    horde: { name: "Horde", desc: "36 white pawns vs the army", stockfish: false },
    racingkings: { name: "Racing Kings", desc: "First king to the 8th rank wins", stockfish: false },
    custom: { name: "Custom", desc: "Workshop pieces drafted into both armies", stockfish: false },
  };

  // d4, e4, d5, e5 — King of the Hill goal squares
  var HILL = { 35: 1, 36: 1, 27: 1, 28: 1 };

  function emptyHand() {
    return { p: 0, n: 0, b: 0, r: 0, q: 0 };
  }

  function handTotal(h) {
    return h.p + h.n + h.b + h.r + h.q;
  }

  // ------------------------------------------------------- custom pieces --
  // Each custom piece type in a match is given a unique board letter (upper =
  // white, lower = black) so a FEN round-trips and SAN stays unambiguous.
  var CUSTOM_LETTERS = "ACDEFGHIJLMOSTUVWXYZ"; // PNBRQK are already taken

  function assignCustomLetters(n) {
    var out = [];
    for (var i = 0; i < n && i < CUSTOM_LETTERS.length; i++) out.push(CUSTOM_LETTERS[i]);
    return out;
  }

  /**
   * Build a start FEN from two assembled sides (the online army-assembly
   * popup). Each side supplies its back rank and pawn rank, files a..h;
   * letters are normalised to upper (white) / lower (black) and empty
   * squares are run-length encoded. Castling rights appear only for a side
   * whose king and rooks still sit on their home squares.
   *
   * @param {string|Array} wBack 8 entries — white back rank (a1..h1)
   * @param {string|Array} wPawns 8 entries — white pawn rank (a2..h2)
   * @param {string|Array} bBack 8 entries — black back rank (a8..h8)
   * @param {string|Array} bPawns 8 entries — black pawn rank (a7..h7)
   * @returns {string} FEN with White to move
   */
  function assembleFen(wBack, wPawns, bBack, bPawns) {
    function at(s, i) {
      var ch;
      if (Array.isArray(s)) ch = s[i];
      else ch = String(s == null ? "" : s)[i];
      ch = ch ? String(ch).toUpperCase() : "";
      return /^[A-Z]$/.test(ch) ? ch : ""; // digits / junk read as empty
    }
    /** 8 entries normalised for one side: upper (white) / lower (black). */
    function cells(s, upper) {
      var out = [];
      for (var i = 0; i < 8; i++) {
        var ch = at(s, i);
        out.push(ch ? (upper ? ch : ch.toLowerCase()) : "");
      }
      return out;
    }
    /** Run-length encode 8 cells into a FEN row. */
    function compress(list) {
      var out = "", run = 0;
      for (var i = 0; i < 8; i++) {
        if (!list[i]) { run++; continue; }
        if (run) { out += run; run = 0; }
        out += list[i];
      }
      if (run) out += run;
      return out;
    }

    var wB = cells(wBack, true);
    var bB = cells(bBack, false);

    var castle = "";
    if (wB[4] === "K") {
      if (wB[7] === "R") castle += "K";
      if (wB[0] === "R") castle += "Q";
    }
    if (bB[4] === "k") {
      if (bB[7] === "r") castle += "k";
      if (bB[0] === "r") castle += "q";
    }

    return [
      compress(bB), compress(cells(bPawns, false)),
      "8", "8", "8", "8",
      compress(cells(wPawns, true)), compress(wB),
    ].join("/") + " w " + (castle || "-") + " - 0 1";
  }

  var STEP_ORTHO = [[-1, 0], [0, 1], [1, 0], [0, -1]];
  var STEP_DIAG = [[-1, -1], [-1, 1], [1, 1], [1, -1]];
  var LINE_ORTHO = [[[-1, 0], [1, 0]], [[0, -1], [0, 1]]]; // vertical, horizontal
  var LINE_DIAG = [[[-1, -1], [1, 1]], [[-1, 1], [1, -1]]];
  var RAY_8 = STEP_ORTHO.concat(STEP_DIAG);

  /** Squares one step along `dirs`. */
  function stepFrom(sq, dirs) {
    var out = [];
    var r0 = sq >> 3, c0 = sq & 7;
    for (var i = 0; i < dirs.length; i++) {
      var r = r0 + dirs[i][0], c = c0 + dirs[i][1];
      if (r < 0 || r > 7 || c < 0 || c > 7) continue;
      out.push(r * 8 + c);
    }
    return out;
  }

  /** Directions are board-absolute; mirror them vertically for black so a
   *  "forward" step or vector points the same way for both sides. */
  function mirrorDirs(dirs, color) {
    if (color !== BLACK) return dirs;
    var out = [];
    for (var i = 0; i < dirs.length; i++) out.push([-dirs[i][0], dirs[i][1]]);
    return out;
  }

  function clampCount(v, max) {
    var n = parseInt(v, 10);
    if (isNaN(n)) return max;
    return Math.max(1, Math.min(max, n));
  }

  function defHas(def, types) {
    var tl = def.timeline || [];
    for (var i = 0; i < tl.length; i++) {
      if (types.indexOf(tl[i].type) >= 0) return true;
    }
    return false;
  }

  /** Point value of a board piece, for the `target_value` condition. */
  function squareValue(g, p) {
    var v = PIECE_VALUES[String(p).toLowerCase()];
    if (v !== undefined) return v;
    var d = g.customByType[String(p).toUpperCase()];
    return d && d.value != null ? d.value : 1;
  }

  /** Numeric block parameter with an explicit default and clamp. */
  function numParam(v, def, min, max) {
    var n = parseInt(v, 10);
    if (isNaN(n)) return def;
    return Math.max(min, Math.min(max, n));
  }

  /**
   * Walk `dirs` from `sq` up to `maxDist` squares.
   *  - a blocking piece is included as a landing square, then the ray stops,
   *    unless `pass` is set (Jump / leap_over_obstacles), which runs to the
   *    edge and lets the piece land beyond its own army.
   */
  function rayFrom(g, sq, dirs, maxDist, pass) {
    var b = g.board;
    var out = [];
    var r0 = sq >> 3, c0 = sq & 7;
    for (var i = 0; i < dirs.length; i++) {
      var dr = dirs[i][0], dc = dirs[i][1];
      for (var k = 1; k <= maxDist; k++) {
        var r = r0 + dr * k, c = c0 + dc * k;
        if (r < 0 || r > 7 || c < 0 || c > 7) break;
        var t = r * 8 + c;
        out.push(t);
        if (b[t] && !pass) break;
      }
    }
    return out;
  }

  // -------------------------------------------------- tags & regions ----

  /** Is an active tag present on `sq`? Durations count down in plies. */
  function tagActive(g, sq, name) {
    var t = g.tags && g.tags[sq];
    if (!t || t[name] == null) return false;
    return g._history.length < t[name];
  }

  /** Apply a tag for `duration` plies (0/undefined = permanent). */
  function setTag(g, sq, name, duration) {
    if (!g.tags) return;
    var t = g.tags[sq];
    if (!t) { t = g.tags[sq] = {}; }
    var dur = parseInt(duration, 10);
    t[name] = dur > 0 ? g._history.length + 1 + dur : Infinity;
  }

  function clearTag(g, sq, name) {
    if (!g.tags || !g.tags[sq]) return;
    delete g.tags[sq][name];
  }

  /** Board regions used by the BOARD REGION FILTER (spec: region filter). */
  function inRegion(region, sq, color) {
    var row = sq >> 3, col = sq & 7;
    switch (region) {
      case "home": return color === WHITE ? row >= 6 : row <= 1;
      case "enemy_territory": return color === WHITE ? row <= 3 : row >= 4;
      case "center": return (row === 3 || row === 4) && (col === 3 || col === 4);
      case "back_rank": return row === 0 || row === 7;
      case "enemy_back_rank": return color === WHITE ? row === 0 : row === 7;
      default: return true;
    }
  }

  /**
   * Per-block condition (the TAG CHECK / region filters). Evaluated against
   * the ORIGIN square, since a block describes what the piece itself may do.
   * `target_region` is checked separately against each candidate square.
   */
  function blockWhenActive(g, block, originSq, color) {
    var w = block && block.when;
    if (!w) return true;
    if (w.has_moved === true && !g.cmoved[originSq]) return false;
    if (w.has_moved === false && g.cmoved[originSq]) return false;
    if (w.tag && !tagActive(g, originSq, w.tag)) return false;
    if (w.region && !inRegion(w.region, originSq, color)) return false;
    // KING CHECK FILTER: the block only fires while its own king is (or is
    // not) in check.
    if (w.in_check === true && !g.inCheck(color)) return false;
    if (w.in_check === false && g.inCheck(color)) return false;
    return true;
  }

  /**
   * Squares the custom piece on `sq` can reach with one block of its timeline.
   * `pass` (from a Jump block) is the global pass-through flag; a block may
   * also set `leap_over_obstacles` or `requires_path_clear: false` itself.
   */
  function blockDests(g, sq, block, pass, color) {
    var ty = block.type;
    var p = block.params || {};
    var i, dirs, out;

    // a block can opt out of path clearing on its own (spec: STEP / RAYCAST)
    var blockPass =
      pass ||
      p.leap_over_obstacles === true ||
      p.requires_path_clear === false;

    if (ty === "step_ortho" || ty === "step_diag" || ty === "slide_ortho" || ty === "slide_diag") {
      var isSlide = ty.indexOf("slide") === 0;
      var maxDist = numParam(p.max_distance, isSlide ? 8 : 1, 1, 7);
      if (ty === "step_ortho") {
        dirs = mirrorDirs(STEP_ORTHO.slice(0, clampCount(p.dirs, 4)), color);
      } else if (ty === "step_diag") {
        dirs = mirrorDirs(STEP_DIAG.slice(0, clampCount(p.dirs, 4)), color);
      } else {
        var lines = (ty === "slide_ortho" ? LINE_ORTHO : LINE_DIAG)
          .slice(0, clampCount(p.lines, 2));
        dirs = [];
        for (i = 0; i < lines.length; i++) dirs = dirs.concat(lines[i]);
        dirs = mirrorDirs(dirs, color);
      }
      return rayFrom(g, sq, dirs, maxDist, blockPass);
    }
    if (ty === "knight") return stepFrom(sq, KNIGHT_DELTAS);
    if (ty === "vector") {
      var vs = p.vectors || [];
      out = [];
      for (i = 0; i < vs.length; i++) {
        if (!Array.isArray(vs[i]) || vs[i].length < 2) continue;
        var dr = vs[i][1], dc = vs[i][0];
        if (color === BLACK) dr = -dr;
        var r = (sq >> 3) + dr, c = (sq & 7) + dc;
        if (r < 0 || r > 7 || c < 0 || c > 7) continue;
        out.push(r * 8 + c);
      }
      return out;
    }
    if (ty === "jump") {
      // "Jump N <dir>": leap N squares along each ray, ignoring blockers.
      var dist = clampCount(p.dist, 7);
      var jd = p.all ? RAY_8 : STEP_ORTHO;
      jd = mirrorDirs(jd, color);
      out = [];
      for (i = 0; i < jd.length; i++) {
        for (var k = 1; k <= dist; k++) {
          var r2 = (sq >> 3) + jd[i][0] * k, c2 = (sq & 7) + jd[i][1] * k;
          if (r2 < 0 || r2 > 7 || c2 < 0 || c2 > 7) break;
          out.push(r2 * 8 + c2);
        }
      }
      return out;
    }
    if (ty === "teleport") {
      out = [];
      for (i = 0; i < 64; i++) if (!g.board[i]) out.push(i);
      return out;
    }
    return [];
  }

  /** Is the piece on `sq` frozen by an adjacent enemy AOE piece? */
  function frozenByAOE(g, sq, color) {
    if (!g.customs.length) return false;
    var b = g.board;
    var r0 = sq >> 3, c0 = sq & 7;
    for (var i = 0; i < RAY_8.length; i++) {
      var r = r0 + RAY_8[i][0], c = c0 + RAY_8[i][1];
      if (r < 0 || r > 7 || c < 0 || c > 7) continue;
      var p = b[r * 8 + c];
      if (!p || colorOf(p) === color) continue;
      var d = g.customByType[p.toUpperCase()];
      if (d && defHas(d, ["aoe", "ranged_aoe"])) return true;
    }
    return false;
  }

  /**
   * All moves for the custom piece on `sq` (owner `color`), following its
   * timeline left-to-right: each block expands the set of squares the piece
   * could stand on, captures terminate their own path, and whatever survives
   * every block becomes a quiet destination.
   *
   * @returns {Array<{from,to,captured,piece,color,promotion,flags,drop}>}
   */
  function customDests(g, sq, color) {
    var b = g.board;
    var piece = b[sq];
    if (!piece) return [];
    var def = g.customByType[piece.toUpperCase()];
    if (!def) return [];
    var us = color;
    var them = opposite(color);
    var tl = def.timeline || [];
    var conds = def.conditions || [];
    var out = [];
    var i;

    // conditions gate the piece as a whole
    for (i = 0; i < conds.length; i++) {
      if (conds[i].type === "first_move" && g.cmoved[sq]) return out;
      if (conds[i].type === "cooldown" && g._history.length < g.clock[sq]) return out;
    }

    var pass = defHas(def, ["jump"]);
    var ranged = defHas(def, ["ranged", "ranged_aoe"]);
    var extra = defHas(def, ["extra_turn"]);
    var xflag = extra ? "x" : "";

    var tv = null;
    for (i = 0; i < conds.length; i++) {
      if (conds[i].type === "target_value") tv = conds[i].params && conds[i].params.values;
    }
    function capOk(p) {
      if (!tv || !tv.length) return true;
      return tv.indexOf(squareValue(g, p)) >= 0;
    }

    function mk(to, captured, flags, extra) {
      var m = {
        from: sq, to: to, piece: piece, color: us,
        captured: captured || null, promotion: null,
        flags: flags + xflag, drop: null,
      };
      if (extra) for (var key in extra) m[key] = extra[key];
      return m;
    }

    // ranged captures strike from where the piece stands and never relocate
    function collectRanged() {
      var hits = {};
      var o = sq;
      for (var d = 0; d < RAY_8.length; d++) {
        var r = (o >> 3) + RAY_8[d][0], c = (o & 7) + RAY_8[d][1];
        while (r >= 0 && r <= 7 && c >= 0 && c <= 7) {
          var t = r * 8 + c;
          var occ = b[t];
          if (occ) {
            if (colorOf(occ) === them && capOk(occ) && !hits[t]) {
              hits[t] = 1;
              out.push(mk(t, occ, "cR"));
            }
            break; // any piece ends the line of fire
          }
          r += RAY_8[d][0];
          c += RAY_8[d][1];
        }
      }
    }

    var frontier = [sq];

    // DISPLACE: the mover lands on a friendly piece and shoves it onward.
    // Terminal like a ranged strike — evaluated from the origin.
    function collectDisplace(block) {
      var p = block.params || {};
      if (!Array.isArray(p.direction) || p.direction.length < 2) return;
      var dr = p.direction[1], dc = p.direction[0];
      if (us === BLACK) dr = -dr; // mirror so "forward" means the same for both
      var dist = numParam(p.distance, 1, 1, 7);
      var range = numParam(p.range, 1, 1, 7);

      var r0 = sq >> 3, c0 = sq & 7;
      // everything between the mover and the piece being shoved must be empty
      for (var k = 1; k < range; k++) {
        if (b[(r0 + dr * k) * 8 + (c0 + dc * k)]) return;
      }
      var tr = r0 + dr * range, tc = c0 + dc * range;
      if (tr < 0 || tr > 7 || tc < 0 || tc > 7) return;
      var targetSq = tr * 8 + tc;
      var occ = b[targetSq];
      if (!occ || colorOf(occ) !== us) return; // only your own pieces

      // the shoved piece needs `dist` clear squares beyond itself
      var land = -1;
      if (typeof p.land === "string" && p.land.trim()) {
        // explicit coordinate: the shoved piece is placed exactly there
        // (must simply be empty and on the board — no path requirement)
        var wanted = resolveCoords(g, p.land, targetSq, us, true);
        land = wanted.length ? wanted[0] : -1;
        if (land < 0) return;
      } else {
        for (var j = 1; j <= dist; j++) {
          var lr = tr + dr * j, lc = tc + dc * j;
          if (lr < 0 || lr > 7 || lc < 0 || lc > 7) return; // no room
          land = lr * 8 + lc;
          if (b[land]) return;
        }
        if (land < 0) return;
      }
      for (var q = 0; q < out.length; q++) if (out[q].to === targetSq) return;
      out.push(mk(targetSq, null, "D", { push: { sq: land, at: targetSq } }));
    }

    for (i = 0; i < tl.length; i++) {
      var ty = tl[i].type;
      if (ty === "aoe" || ty === "extra_turn") continue; // passive
      if (ty === "ranged" || ty === "ranged_aoe") { collectRanged(); continue; }
      if (ty === "displace") { collectDisplace(tl[i]); continue; }

      // per-block TAG CHECK / region filter — the piece must qualify here
      if (!blockWhenActive(g, tl[i], sq, us)) continue;

      var next = [];
      var added = {};
      for (var f = 0; f < frontier.length; f++) {
        var dests = blockDests(g, frontier[f], tl[i], pass, us);
        for (var k = 0; k < dests.length; k++) {
          var d = dests[k];
          if (tl[i].when && tl[i].when.target_region &&
              !inRegion(tl[i].when.target_region, d, us)) continue;
          var occ2 = b[d];
          if (occ2 && colorOf(occ2) === us) continue; // never land on own piece
          if (occ2) {
            if (capOk(occ2)) out.push(mk(d, occ2, "c")); // a capture ends the path
          } else if (!added[d]) {
            added[d] = true;
            next.push(d);
          }
        }
      }
      frontier = next;
      if (!frontier.length) break;
    }

    for (i = 0; i < frontier.length; i++) {
      if (frontier[i] !== sq) out.push(mk(frontier[i], null, ""));
    }
    return out;
  }

  // --------------------------------------------------------- triggers ---

  /** Resolve a piece spec: a standard letter, or a custom piece id. */
  function resolveLetter(g, spec, color) {
    if (!spec) return null;
    var s = String(spec);
    if (s.length === 1 && "pnbrqkPNBRQK".indexOf(s) >= 0) {
      var t = s.toLowerCase();
      return color === WHITE ? t.toUpperCase() : t;
    }
    for (var i = 0; i < g.customs.length; i++) {
      if (g.customs[i].id === s) {
        var letter = g.letters[i];
        return color === WHITE ? letter : letter.toLowerCase();
      }
    }
    return null;
  }

  /**
   * Run a piece's ON_MOVE_EXECUTE / ON_CAPTURE blocks. Only ever called for
   * a real move (never during a legality trial), so side effects are safe.
   * @returns {Array} effect records for _unmake to reverse
   */
  function runTriggers(g, move) {
    var effects = [];
    if (!g.customs.length || move.drop != null) return effects;
    // a ranged strike leaves the mover on its origin square
    var moverSq = move.flags.indexOf("R") >= 0 ? move.from : move.to;
    var letter = g.board[moverSq];
    if (!letter) return effects;
    var def = g.customByType[String(letter).toUpperCase()];
    if (!def || !def.triggers) return effects;

    var blocks = (def.triggers.on_move_execute || []).slice();
    if (move.captured && def.triggers.on_capture) {
      blocks = blocks.concat(def.triggers.on_capture);
    }
    for (var i = 0; i < blocks.length; i++) {
      runEffectBlock(g, blocks[i], moverSq, move, effects);
    }
    return effects;
  }

  /**
   * Coordinate list for placement blocks — the "coordination input".
   * Each token is either an algebraic square ("d4") or an offset "dx,dy"
   * measured from `fromSq` (dy mirrored for Black, exactly like Custom
   * vector). Tokens may be separated by spaces or ";".
   *
   * @param {string} text  e.g. "a5 0,1"
   * @param {number} fromSq square offsets are measured from
   * @param {string} color  moving side (mirrors dy)
   * @param {boolean} [emptyOnly] drop occupied squares (placement needs them)
   * @returns {number[]} in-bounds square indexes
   */
  function resolveCoords(g, text, fromSq, color, emptyOnly) {
    var out = [];
    var seen = {};
    var toks = String(text).trim().split(/[\s;]+/);
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i].toLowerCase();
      if (!t) continue;
      var idx = -1;
      var alg = t.match(/^([a-h])([1-8])$/);
      if (alg) {
        idx = (8 - Number(alg[2])) * 8 + (alg[1].charCodeAt(0) - 97);
      } else {
        var off = t.match(/^(-?\d+),(-?\d+)$/);
        if (!off) continue;
        var dr = Number(off[2]), dc = Number(off[1]);
        if (color === BLACK) dr = -dr;
        var rr = (fromSq >> 3) + dr, cc = (fromSq & 7) + dc;
        if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue;
        idx = rr * 8 + cc;
      }
      if (idx < 0 || seen[idx]) continue;
      seen[idx] = 1;
      if (!emptyOnly || !g.board[idx]) out.push(idx);
    }
    return out;
  }

  /**
   * ON_DESTROYED — the captured piece's own hook, run once its square is
   * already empty so blocks see the final position. Undoable: effects land
   * on the capturing move's undo frame.
   */
  function runDestroyedTriggers(g, undo) {
    if (undo.capturedSquare == null || undo.capturedSquare < 0 || !undo.capturedPiece) return;
    var def = g.customByType[String(undo.capturedPiece).toUpperCase()];
    if (!def || !def.triggers || !def.triggers.on_destroyed) return;
    if (!undo.effects) undo.effects = [];
    var side = colorOf(undo.capturedPiece);
    var pseudo = { from: -1, to: -1, color: side, captured: null, flags: "" };
    var blocks = def.triggers.on_destroyed;
    for (var i = 0; i < blocks.length; i++) {
      runEffectBlock(g, blocks[i], undo.capturedSquare, pseudo, undo.effects);
    }
  }

  /**
   * ON_TURN_END (side that just moved) / ON_TURN_START (side now to move).
   * Extra turns never call this — the turn did not end. Every effect is
   * recorded on the move's undo frame so _unmake reverses it.
   *
   * @returns {boolean} true when an ON_TURN_END `extra_turn` block granted
   *   the mover another turn (the caller then keeps the turn and skips
   *   ON_TURN_START — the turn never ended).
   */
  function runTurnTriggers(g, undo, ended, started) {
    var granted = false;
    for (var sq = 0; sq < 64; sq++) {
      var letter = g.board[sq];
      if (!letter) continue;
      var def = g.customByType[String(letter).toUpperCase()];
      if (!def || !def.triggers) continue;
      var side = colorOf(letter);
      var blocks = null;
      if (side === ended && def.triggers.on_turn_end) blocks = def.triggers.on_turn_end;
      else if (side === started && def.triggers.on_turn_start) blocks = def.triggers.on_turn_start;
      if (!blocks || !blocks.length) continue;
      if (!undo.effects) undo.effects = [];
      var pseudo = { from: -1, to: -1, color: side, captured: null, flags: "" };
      for (var i = 0; i < blocks.length; i++) {
        // EXTRA TURN as a Turn-end block: only the piece that just moved
        // can keep the turn (same rule as the Move-script capability)
        if (blocks[i].type === "extra_turn") {
          var mvs = undo.move;
          var mSq = mvs ? (String(mvs.flags).indexOf("R") >= 0 ? mvs.from : mvs.to) : -1;
          if (side === ended && sq === mSq) granted = true;
          continue;
        }
        runEffectBlock(g, blocks[i], sq, pseudo, undo.effects);
      }
    }
    return granted;
  }

  /**
   * Trigger use of the AOE blocks: freeze every enemy standing next to `sq
   * for `duration` plies (0 = permanent). The `frozen` tag is honoured by
   * the move generator for every piece, standard or custom.
   */
  function freezeAdj(g, sq, color, p, move, effects) {
    var dur = numParam(p.duration, 2, 0, 60);
    var them = opposite(color);
    for (var i = 0; i < RAY_8.length; i++) {
      var r = (sq >> 3) + RAY_8[i][0], c = (sq & 7) + RAY_8[i][1];
      if (r < 0 || r > 7 || c < 0 || c > 7) continue;
      var t = r * 8 + c;
      var occ = g.board[t];
      if (!occ || colorOf(occ) !== them) continue;
      // record the old tags so _unmake puts them back
      var tracked = t === move.from || t === move.to;
      if (!tracked) {
        var seen = false;
        for (var e = 0; e < effects.length; e++) {
          if (effects[e].k === "tag" && effects[e].sq === t) { seen = true; break; }
        }
        if (!seen) {
          effects.push({ k: "tag", sq: t, prev: g.tags[t] ? Object.assign({}, g.tags[t]) : null });
        }
      }
      setTag(g, t, "frozen", dur);
    }
  }

  /**
   * Trigger use of the Ranged blocks: strike from `sq` along the eight
   * rays, capturing the first enemy on each line — exactly the Move-script
   * targeting rule. Royalty is never harmed by a trigger.
   */
  function strikeRays(g, sq, color, effects) {
    var them = opposite(color);
    for (var d = 0; d < RAY_8.length; d++) {
      var r = (sq >> 3) + RAY_8[d][0], c = (sq & 7) + RAY_8[d][1];
      while (r >= 0 && r <= 7 && c >= 0 && c <= 7) {
        var t = r * 8 + c;
        var occ = g.board[t];
        if (occ) {
          if (colorOf(occ) === them && !isRoyalty(g, occ)) {
            effects.push({ k: "xf", sq: t, prev: occ }); // board restore = undo
            g.board[t] = null;
          }
          break; // any piece ends the line of fire
        }
        r += RAY_8[d][0];
        c += RAY_8[d][1];
      }
    }
  }

  /** Kings (and royalty-flagged custom pieces) survive trigger effects. */
  function isRoyalty(g, letter) {
    var ty = String(letter).toUpperCase();
    if (ty === "K") return true;
    var def = g.customByType && g.customByType[ty];
    return !!(def && def.royalty);
  }

  /**
   * Trigger use of Displace: shove the piece `range` squares along
   * `direction` aside to a clear square (or the `land` coordinate).
   * Royalty is never shoved.
   */
  function shoveAside(g, sq, color, p, effects) {
    if (!Array.isArray(p.direction) || p.direction.length < 2) return;
    var dr = p.direction[1], dc = p.direction[0];
    if (color === BLACK) dr = -dr; // mirror so "forward" means the same
    var dist = numParam(p.distance, 1, 1, 7);
    var range = numParam(p.range, 1, 1, 7);
    var r0 = sq >> 3, c0 = sq & 7;
    for (var k = 1; k < range; k++) { // the gap must be clear
      if (g.board[(r0 + dr * k) * 8 + (c0 + dc * k)]) return;
    }
    var tr = r0 + dr * range, tc = c0 + dc * range;
    if (tr < 0 || tr > 7 || tc < 0 || tc > 7) return;
    var targetSq = tr * 8 + tc;
    var occ = g.board[targetSq];
    if (!occ || isRoyalty(g, occ)) return;

    var land = -1;
    if (typeof p.land === "string" && p.land.trim()) {
      var wanted = resolveCoords(g, p.land, targetSq, color, true);
      land = wanted.length ? wanted[0] : -1;
    } else {
      for (var j = 1; j <= dist; j++) {
        var lr = tr + dr * j, lc = tc + dc * j;
        if (lr < 0 || lr > 7 || lc < 0 || lc > 7) return; // no room
        land = lr * 8 + lc;
        if (g.board[land]) return;
      }
    }
    if (land < 0 || land === targetSq) return;
    effects.push({
      k: "mv", from: targetSq, to: land,
      prevFrom: occ, prevTo: g.board[land],
      tagsFrom: g.tags[targetSq], tagsTo: g.tags[land],
      cmFrom: g.cmoved[targetSq], cmTo: g.cmoved[land],
      ckFrom: g.clock[targetSq], ckTo: g.clock[land],
    });
    g.board[land] = occ;
    g.tags[land] = g.tags[targetSq];
    g.cmoved[land] = g.cmoved[targetSq];
    g.clock[land] = g.clock[targetSq];
    g.board[targetSq] = null;
    g.tags[targetSq] = null;
    g.cmoved[targetSq] = false;
    g.clock[targetSq] = 0;
  }

  function runEffectBlock(g, block, sq, move, effects) {
    if (!block || !block.type) return;
    var p = block.params || {};
    var i;

    if (block.type === "add_tag" || block.type === "remove_tag") {
      var name = String(p.tag || "").slice(0, 32);
      if (!name) return;
      var targets = [sq];
      if (p.target === "adjacent") {
        targets = [];
        for (i = 0; i < RAY_8.length; i++) {
          var r = (sq >> 3) + RAY_8[i][0], c = (sq & 7) + RAY_8[i][1];
          if (r < 0 || r > 7 || c < 0 || c > 7) continue;
          var n = r * 8 + c;
          if (g.board[n]) targets.push(n);
        }
      } else if (p.target === "square" && typeof p.sq === "string" && p.sq.trim()) {
        // named squares / offsets — tagged whether or not they are occupied
        targets = resolveCoords(g, p.sq, sq, move.color, false);
      }
      for (i = 0; i < targets.length; i++) {
        var tsq = targets[i];
        // from/to are restored from the move snapshot; other squares need
        // their own record so _unmake can put the old tags back
        var tracked = tsq === move.from || tsq === move.to;
        if (!tracked) {
          var seen = false;
          for (var e = 0; e < effects.length; e++) {
            if (effects[e].k === "tag" && effects[e].sq === tsq) { seen = true; break; }
          }
          if (!seen) {
            effects.push({
              k: "tag", sq: tsq,
              prev: g.tags[tsq] ? Object.assign({}, g.tags[tsq]) : null,
            });
          }
        }
        if (block.type === "add_tag") setTag(g, tsq, name, p.duration);
        else clearTag(g, tsq, name);
      }
      return;
    }

    if (block.type === "transform") {
      var next = resolveLetter(g, p.to, move.color);
      if (!next || !g.board[sq]) return;
      effects.push({ k: "xf", sq: sq, prev: g.board[sq] });
      g.board[sq] = next;
      if (next === "K" || next === "k") g.kingPos[move.color] = sq;
      return;
    }

    if (block.type === "spawn") {
      var spawned = resolveLetter(g, p.piece, move.color);
      if (!spawned) return;
      var count = numParam(p.count, 1, 1, 8);
      var spots = [];
      if (p.where === "adjacent") {
        for (i = 0; i < RAY_8.length && spots.length < count; i++) {
          var ar = (sq >> 3) + RAY_8[i][0], ac = (sq & 7) + RAY_8[i][1];
          if (ar < 0 || ar > 7 || ac < 0 || ac > 7) continue;
          var a = ar * 8 + ac;
          if (!g.board[a]) spots.push(a);
        }
      } else if (p.where === "square" && typeof p.sq === "string" && p.sq.trim()) {
        // named squares / offsets — placed exactly where the author wrote
        spots = resolveCoords(g, p.sq, sq, move.color, true);
      } else if (move.from >= 0 && !g.board[move.from]) {
        spots.push(move.from); // the square it just vacated
      }
      for (i = 0; i < spots.length && i < count; i++) {
        effects.push({ k: "sp", sq: spots[i], prev: g.tags[spots[i]] });
        g.board[spots[i]] = spawned;
        g.tags[spots[i]] = null;
      }
      return;
    }

    // ---- combat blocks placed in an event script -------------------------
    // They apply their Move-script behaviour from the acting square at the
    // moment the event fires (spec: actions sorted into their tabs).
    if (block.type === "aoe" || block.type === "ranged_aoe") {
      freezeAdj(g, sq, move.color, p, move, effects);
      if (block.type === "ranged_aoe") strikeRays(g, sq, move.color, effects);
      return;
    }
    if (block.type === "ranged") {
      strikeRays(g, sq, move.color, effects);
      return;
    }
    if (block.type === "displace") {
      shoveAside(g, sq, move.color, p, effects);
      return;
    }
    // extra_turn is consumed by runTurnTriggers — it grants the turn itself
  }

  /** Starting FEN for a variant (chess960 gets a random position). */
  function startFen(variant) {
    if (variant === "horde") return HORDE_FEN;
    if (variant === "racingkings") return RACING_FEN;
    if (variant === "chess960") return gen960Fen();
    return START_FEN;
  }

  var _ranks960 = null;

  /**
   * All 960 legal back ranks (a1..h1 left to right), deterministic order.
   * Each rank: bishops on opposite colours, king strictly between rooks.
   */
  function all960Ranks() {
    if (_ranks960) return _ranks960;
    var out = [];
    var light = [1, 3, 5, 7]; // b,d,f,h
    var dark = [0, 2, 4, 6]; // a,c,e,g
    for (var li = 0; li < 4; li++) {
      for (var di = 0; di < 4; di++) {
        var bishopFiles = {};
        bishopFiles[light[li]] = 1;
        bishopFiles[dark[di]] = 1;
        var rest = [];
        for (var f = 0; f < 8; f++) if (!bishopFiles[f]) rest.push(f);
        permutePieces(rest, { R: 2, N: 2, Q: 1, K: 1 }, 0, [], function (assign) {
          var kF = -1, r1 = -1, r2 = -1;
          for (var i = 0; i < assign.length; i++) {
            if (assign[i] === "K") kF = rest[i];
            else if (assign[i] === "R") {
              if (r1 < 0) r1 = rest[i];
              else r2 = rest[i];
            }
          }
          if (!(r1 < kF && kF < r2)) return;
          var rank = new Array(8);
          for (var j = 0; j < 8; j++) rank[j] = ".";
          rank[light[li]] = "B";
          rank[dark[di]] = "B";
          for (var k = 0; k < 6; k++) rank[rest[k]] = assign[k];
          out.push(rank.join(""));
        });
      }
    }
    _ranks960 = out;
    return out;
  }

  /** Fill squares `files[0..]` with pieces drawn from `counts` (with duplicates). */
  function permutePieces(files, counts, idx, assign, emit) {
    if (idx === files.length) {
      emit(assign.slice());
      return;
    }
    for (var t in counts) {
      if (!counts[t]) continue;
      counts[t]--;
      assign.push(t);
      permutePieces(files, counts, idx + 1, assign, emit);
      assign.pop();
      counts[t]++;
    }
  }

  function gen960Fen() {
    var ranks = all960Ranks();
    var rank = ranks[Math.floor(Math.random() * ranks.length)];
    var rev = "";
    for (var i = 7; i >= 0; i--) rev += rank[i].toLowerCase();
    var kF = rank.indexOf("K");
    var r1 = rank.indexOf("R");
    var r2 = rank.lastIndexOf("R");
    // Shredder-FEN castling field: K-side rook file, Q-side, then black's
    var castle =
      FILES[r2].toUpperCase() +
      FILES[r1].toUpperCase() +
      FILES[7 - r1] +
      FILES[7 - r2];
    return (
      rev + "/pppppppp/8/8/8/8/PPPPPPPP/" + rank + " w " + castle + " - 0 1"
    );
  }

  var KNIGHT_DELTAS = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1],
  ];
  var KING_DELTAS = [
    [-1, -1], [-1, 0], [-1, 1],
    [0, -1], [0, 1],
    [1, -1], [1, 0], [1, 1],
  ];
  var BISHOP_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  var ROOK_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  var PROMOTION_PIECES = ["q", "r", "b", "n"];

  function colorOf(piece) {
    return piece === piece.toUpperCase() ? WHITE : BLACK;
  }

  function opposite(color) {
    return color === WHITE ? BLACK : WHITE;
  }

  function squareName(idx) {
    return FILES[idx & 7] + (8 - (idx >> 3));
  }

  function squareToIndex(name) {
    if (typeof name !== "string" || name.length !== 2) return -1;
    var col = name.charCodeAt(0) - 97;
    var rank = name.charCodeAt(1) - 48;
    if (col < 0 || col > 7 || rank < 1 || rank > 8) return -1;
    return (8 - rank) * 8 + col;
  }

  function isLightSquare(idx) {
    var row = idx >> 3;
    var col = idx & 7;
    return (row + col) % 2 === 0; // a8 (0,0) is light
  }

  // ---------------------------------------------------------------- FEN ----

  function ChessGame(fen, opts) {
    opts = opts || {};
    this.variant =
      opts.variant && VARIANTS[opts.variant] ? opts.variant : "standard";
    this.board = new Array(64).fill(null);
    this.turn = WHITE;
    this.castling = { wk: false, wq: false, bk: false, bq: false };
    this.castleHome = { wk: -1, wq: -1, bk: -1, bq: -1 }; // rook home files
    this.kingHome = { w: -1, b: -1 }; // king home files
    this.ep = -1;
    this.halfmove = 0;
    this.fullmove = 1;
    this.kingPos = { w: -1, b: -1 };
    this.checks = { w: 0, b: 0 }; // three-check counters
    this.hands = { w: emptyHand(), b: emptyHand() }; // crazyhouse pockets
    this.pm = new Array(64).fill(false); // crazyhouse: square holds a promoted piece
    this._stack = [];
    this._history = [];
    this._keys = [];
    // Custom pieces (Construction mode): `customs` is the array of piece
    // definitions in this match; each is assigned a unique board letter so a
    // FEN round-trips. `roster` swaps whole standard piece types for customs.
    this.customs = (opts && opts.customs) || [];
    this.roster = (opts && opts.roster) || null;
    this.letters = assignCustomLetters(this.customs.length);
    this.customByType = {};
    for (var csi = 0; csi < this.customs.length; csi++) {
      this.customByType[this.letters[csi]] = this.customs[csi];
    }
    this.cmoved = new Array(64).fill(false); // custom piece has moved before
    this.clock = new Array(64).fill(0); // ply until a cooled-down piece may move
    this.tags = new Array(64).fill(null); // sq -> { name: expiryPly }
    this.load(fen || startFen(this.variant));
    // roster is applied after load so it can rewrite the freshly parsed board
    if (this.roster) this.applyRoster(this.roster);
  }

  ChessGame.prototype.load = function (fen) {
    var parts = String(fen).trim().split(/\s+/);
    if (parts.length < 4) throw new Error("Invalid FEN: " + fen);

    var board = new Array(64).fill(null);
    var rows = parts[0].split("/");
    if (rows.length !== 8) throw new Error("Invalid FEN board: " + fen);
    for (var r = 0; r < 8; r++) {
      var row = rows[r];
      var col = 0;
      for (var i = 0; i < row.length; i++) {
        var ch = row[i];
        if (ch >= "1" && ch <= "8") {
          col += ch.charCodeAt(0) - 48;
        } else if ("pnbrqkPNBRQK".indexOf(ch) >= 0 || (this.customByType && this.customByType[ch.toUpperCase()])) {
          if (col > 7) throw new Error("Invalid FEN row: " + row);
          board[r * 8 + col] = ch;
          col++;
        } else {
          throw new Error("Invalid FEN character: " + ch);
        }
      }
      if (col !== 8) throw new Error("Invalid FEN row length: " + row);
    }

    var turn = parts[1];
    if (turn !== WHITE && turn !== BLACK) throw new Error("Invalid FEN turn");

    var castle = parts[2];
    if (castle !== "-" && !/^[KQkqA-Ha-h]+$/.test(castle)) {
      throw new Error("Invalid FEN castling: " + castle);
    }

    var ep = parts[3] === "-" ? -1 : squareToIndex(parts[3]);
    if (parts[3] !== "-" && ep < 0) throw new Error("Invalid FEN ep square");

    this.board = board;
    this.turn = turn;
    this.ep = ep;
    this.halfmove = parts[4] !== undefined ? parseInt(parts[4], 10) || 0 : 0;
    this.fullmove = parts[5] !== undefined ? parseInt(parts[5], 10) || 1 : 1;

    this.kingPos = { w: -1, b: -1 };
    for (var s = 0; s < 64; s++) {
      if (board[s] === "K") this.kingPos.w = s;
      else if (board[s] === "k") this.kingPos.b = s;
    }
    this.kingHome = {
      w: this.kingPos.w >= 0 ? this.kingPos.w & 7 : -1,
      b: this.kingPos.b >= 0 ? this.kingPos.b & 7 : -1,
    };

    // castling rights: "KQkq" (standard) or Shredder rook files ("HAha")
    this.castling = { wk: false, wq: false, bk: false, bq: false };
    this.castleHome = { wk: -1, wq: -1, bk: -1, bq: -1 };
    var stdFile = { wk: 7, wq: 0, bk: 7, bq: 0 };
    var letterKey = { K: "wk", Q: "wq", k: "bk", q: "bq" };
    for (var ci = 0; ci < castle.length; ci++) {
      var cch = castle[ci];
      if (cch === "-") continue;
      var key, file;
      if (letterKey[cch]) {
        key = letterKey[cch];
        file = stdFile[key];
      } else {
        var fIdx = FILES.indexOf(cch.toLowerCase());
        if (fIdx < 0) throw new Error("Invalid FEN castling: " + castle);
        var white = cch >= "A" && cch <= "H";
        var kingFile = white ? this.kingHome.w : this.kingHome.b;
        // a rook right of its king guards the king side
        var side;
        if (white) side = fIdx > kingFile ? "wk" : "wq";
        else side = fIdx > kingFile ? "bk" : "bq";
        key = side;
        file = fIdx;
      }
      if (this.castling[key]) throw new Error("Duplicate castling right: " + castle);
      this.castling[key] = true;
      this.castleHome[key] = file;
    }

    this.checks = { w: 0, b: 0 };
    this.hands = { w: emptyHand(), b: emptyHand() };
    this.pm = new Array(64).fill(false);

    // variant extras: three-check counters / crazyhouse pockets + promoted
    if (this.variant === "threecheck" && parts[6]) {
      var cc = parts[6].split(",");
      this.checks = {
        w: parseInt(cc[0], 10) || 0,
        b: parseInt(cc[1], 10) || 0,
      };
    } else if (this.variant === "crazyhouse") {
      if (parts[6]) setHandFen(this.hands.w, parts[6]);
      if (parts[7]) setHandFen(this.hands.b, parts[7]);
      if (parts[8] && parts[8] !== "-") {
        for (var pi = 0; pi + 1 < parts[8].length; pi += 2) {
          var pIdx = squareToIndex(parts[8].slice(pi, pi + 2));
          if (pIdx >= 0) this.pm[pIdx] = true;
        }
      }
    }

    this._stack = [];
    this._history = [];
    // per-piece state must not survive a FEN reload
    this.cmoved = new Array(64).fill(false);
    this.clock = new Array(64).fill(0);
    this.tags = new Array(64).fill(null);
    this._keys = [this.positionKey()];
    return this;
  };

  ChessGame.prototype.fen = function () {
    var out = [];
    for (var r = 0; r < 8; r++) {
      var row = "";
      var empty = 0;
      for (var c = 0; c < 8; c++) {
        var p = this.board[r * 8 + c];
        if (!p) {
          empty++;
        } else {
          if (empty) {
            row += empty;
            empty = 0;
          }
          row += p;
        }
      }
      if (empty) row += empty;
      out.push(row);
    }
    var castle;
    if (this.variant === "chess960") {
      // Shredder-FEN: the file letter of each castling rook
      var cl = [];
      if (this.castleHome.wk >= 0) cl.push(FILES[this.castleHome.wk].toUpperCase());
      if (this.castleHome.wq >= 0) cl.push(FILES[this.castleHome.wq].toUpperCase());
      if (this.castleHome.bk >= 0) cl.push(FILES[this.castleHome.bk]);
      if (this.castleHome.bq >= 0) cl.push(FILES[this.castleHome.bq]);
      castle = cl.join("") || "-";
    } else {
      castle =
        (this.castling.wk ? "K" : "") +
        (this.castling.wq ? "Q" : "") +
        (this.castling.bk ? "k" : "") +
        (this.castling.bq ? "q" : "") || "-";
    }
    var extra = "";
    if (this.variant === "threecheck") {
      extra = " " + this.checks.w + "," + this.checks.b;
    } else if (this.variant === "crazyhouse") {
      extra =
        " " +
        handFen(this.hands.w, true) +
        " " +
        handFen(this.hands.b, false) +
        " " +
        pmFen(this.pm);
    }
    return (
      out.join("/") +
      " " +
      this.turn +
      " " +
      castle +
      " " +
      (this.ep >= 0 ? squareName(this.ep) : "-") +
      " " +
      this.halfmove +
      " " +
      this.fullmove +
      extra
    );
  };

  /** Pocket as FEN piece letters (white uppercase / black lowercase). */
  function handFen(h, white) {
    var s = "";
    var order = ["p", "n", "b", "r", "q"];
    for (var i = 0; i < order.length; i++) {
      for (var c = 0; c < h[order[i]]; c++) {
        s += white ? order[i].toUpperCase() : order[i];
      }
    }
    return s || "-";
  }

  function setHandFen(h, tok) {
    if (!tok || tok === "-") return;
    for (var i = 0; i < tok.length; i++) {
      var t = tok[i].toLowerCase();
      if (h[t] !== undefined) h[t]++;
    }
  }

  /** Squares holding promoted pieces, concatenated (or "-"). */
  function pmFen(pm) {
    var s = "";
    for (var i = 0; i < 64; i++) if (pm[i]) s += squareName(i);
    return s || "-";
  }

  /** Board + turn + castling + (legal) ep — used for repetition detection. */
  ChessGame.prototype.positionKey = function () {
    var rows = [];
    for (var r = 0; r < 8; r++) {
      var row = "";
      var empty = 0;
      for (var c = 0; c < 8; c++) {
        var p = this.board[r * 8 + c];
        if (!p) {
          empty++;
        } else {
          if (empty) {
            row += empty;
            empty = 0;
          }
          row += p;
        }
      }
      if (empty) row += empty;
      rows.push(row);
    }
    var castle =
      (this.castling.wk ? "K" : "") +
      (this.castling.wq ? "Q" : "") +
      (this.castling.bk ? "k" : "") +
      (this.castling.bq ? "q" : "") || "-";
    var ep = "-";
    if (this.ep >= 0 && this._epCaptureAvailable()) ep = squareName(this.ep);
    var key = rows.join("/") + " " + this.turn + " " + castle + " " + ep;
    if (this.variant === "threecheck") {
      key += " +" + this.checks.w + "," + this.checks.b;
    } else if (this.variant === "crazyhouse") {
      key += " " + handKey(this.hands.w) + " " + handKey(this.hands.b);
      key += " " + pmFen(this.pm);
    }
    // active custom-piece tags change what is legal, so they belong in the key
    if (this.customs.length) {
      var tk = "";
      for (var zi = 0; zi < 64; zi++) {
        var tg = this.tags[zi];
        if (!tg) continue;
        for (var tn in tg) {
          if (this._history.length >= tg[tn]) continue; // expired
          tk += "," + zi + ":" + tn;
        }
      }
      if (tk) key += " " + tk;
    }
    return key;
  };

  function handKey(h) {
    return h.p + "," + h.n + "," + h.b + "," + h.r + "," + h.q;
  }

  // ------------------------------------------------------- attack test ----

  /** Is `target` attacked by any piece of color `by`? */
  ChessGame.prototype.isAttacked = function (target, by) {
    if (target < 0 || target > 63) return false;
    var b = this.board;
    var row = target >> 3;
    var col = target & 7;
    var i, dr, dc, r2, c2;

    // Atomic: if the attacking side's king stands next to the target, any
    // capture there would explode its own king — so nothing counts as an
    // attack. Kings themselves never attack (a king capture always dies).
    if (this.variant === "atomic") {
      var aking = by === WHITE ? this.kingPos.w : this.kingPos.b;
      if (
        aking >= 0 &&
        Math.abs((aking >> 3) - row) <= 1 &&
        Math.abs((aking & 7) - col) <= 1
      ) {
        return false;
      }
    }

    // pawns: a white pawn on row+1 attacks row (upwards), black on row-1
    var pawn = by === WHITE ? "P" : "p";
    var pawnRow = by === WHITE ? row + 1 : row - 1;
    if (pawnRow >= 0 && pawnRow <= 7) {
      if (col > 0 && b[pawnRow * 8 + col - 1] === pawn) return true;
      if (col < 7 && b[pawnRow * 8 + col + 1] === pawn) return true;
    }

    // knights
    var knight = by === WHITE ? "N" : "n";
    for (i = 0; i < KNIGHT_DELTAS.length; i++) {
      r2 = row + KNIGHT_DELTAS[i][0];
      c2 = col + KNIGHT_DELTAS[i][1];
      if (r2 < 0 || r2 > 7 || c2 < 0 || c2 > 7) continue;
      if (b[r2 * 8 + c2] === knight) return true;
    }

    // king (atomic kings cannot capture, so they never attack)
    if (this.variant !== "atomic") {
      var king = by === WHITE ? "K" : "k";
      for (i = 0; i < KING_DELTAS.length; i++) {
        r2 = row + KING_DELTAS[i][0];
        c2 = col + KING_DELTAS[i][1];
        if (r2 < 0 || r2 > 7 || c2 < 0 || c2 > 7) continue;
        if (b[r2 * 8 + c2] === king) return true;
      }
    }

    // bishops / queens (diagonals)
    var bishopQ = by === WHITE ? ["B", "Q"] : ["b", "q"];
    for (i = 0; i < BISHOP_DIRS.length; i++) {
      dr = BISHOP_DIRS[i][0];
      dc = BISHOP_DIRS[i][1];
      r2 = row + dr;
      c2 = col + dc;
      while (r2 >= 0 && r2 <= 7 && c2 >= 0 && c2 <= 7) {
        var p1 = b[r2 * 8 + c2];
        if (p1) {
          if (p1 === bishopQ[0] || p1 === bishopQ[1]) return true;
          break;
        }
        r2 += dr;
        c2 += dc;
      }
    }

    // rooks / queens (straights)
    var rookQ = by === WHITE ? ["R", "Q"] : ["r", "q"];
    for (i = 0; i < ROOK_DIRS.length; i++) {
      dr = ROOK_DIRS[i][0];
      dc = ROOK_DIRS[i][1];
      r2 = row + dr;
      c2 = col + dc;
      while (r2 >= 0 && r2 <= 7 && c2 >= 0 && c2 <= 7) {
        var p2 = b[r2 * 8 + c2];
        if (p2) {
          if (p2 === rookQ[0] || p2 === rookQ[1]) return true;
          break;
        }
        r2 += dr;
        c2 += dc;
      }
    }
    // Custom Workshop pieces: ask each of the attacker's custom pieces
    // whether `target` is one of the squares it can strike.
    if (this.customs.length) {
      for (i = 0; i < 64; i++) {
        var cp = b[i];
        if (!cp || colorOf(cp) !== by) continue;
        if (!this.customByType[cp.toUpperCase()]) continue;
        if (frozenByAOE(this, i, by)) continue;
        var cmoves = customDests(this, i, by);
        for (var k = 0; k < cmoves.length; k++) {
          if (cmoves[k].to === target) return true;
        }
      }
    }
    return false;
  };

  // ------------------------------------------------------- make/unmake ----

  ChessGame.prototype._make = function (move, withEffects) {
    var b = this.board;
    var v = this.variant;
    var isDrop = move.drop != null;
    var undo = {
      move: move,
      castling: {
        wk: this.castling.wk,
        wq: this.castling.wq,
        bk: this.castling.bk,
        bq: this.castling.bq,
      },
      ep: this.ep,
      halfmove: this.halfmove,
      fullmove: this.fullmove,
      kingW: this.kingPos.w,
      kingB: this.kingPos.b,
      checksW: this.checks.w,
      checksB: this.checks.b,
      capturedSquare: -1,
      capturedPiece: null,
      exploded: null,
      handsW: null,
      handsB: null,
      pmFrom: null,
      pmTo: null,
      pmCap: null,
      cmFrom: null,
      cmTo: null,
      ckFrom: null,
      ckTo: null,
      turnBefore: this.turn,
    };
    if (v === "crazyhouse") {
      undo.handsW = Object.assign({}, this.hands.w);
      undo.handsB = Object.assign({}, this.hands.b);
      undo.pmFrom = isDrop ? null : this.pm[move.from];
      undo.pmTo = this.pm[move.to];
    }

    var from = move.from;
    var to = move.to;
    var us = move.color;
    var i;

    if (this.customs.length && !isDrop) {
      undo.cmFrom = this.cmoved[from];
      undo.cmTo = this.cmoved[to];
      undo.ckFrom = this.clock[from];
      undo.ckTo = this.clock[to];
      undo.tagsFrom = this.tags[from] ? Object.assign({}, this.tags[from]) : null;
      undo.tagsTo = this.tags[to] ? Object.assign({}, this.tags[to]) : null;
      if (move.push) {
        undo.pushed = b[to];
        undo.cmLand = this.cmoved[move.push.sq];
        undo.ckLand = this.clock[move.push.sq];
        undo.tagsLand = this.tags[move.push.sq]
          ? Object.assign({}, this.tags[move.push.sq]) : null;
      }
    }

    if (isDrop) {
      // Crazyhouse drop: the piece comes from the hand onto an empty square
      b[to] = us === WHITE ? move.drop.toUpperCase() : move.drop;
      this.hands[us][move.drop]--;
      if (v === "crazyhouse") this.pm[to] = false;
      this.ep = -1;
      this.halfmove++; // a drop is neither a pawn move nor a capture
      if (us === BLACK) this.fullmove++;
      this.turn = opposite(us);
      this._countCheck(move);
      this._stack.push(undo);
      return;
    }

    // remove captured piece
    if (move.flags.indexOf("e") >= 0) {
      var capSq = us === WHITE ? to + 8 : to - 8;
      undo.capturedSquare = capSq;
      undo.capturedPiece = b[capSq];
      if (v === "crazyhouse") {
        undo.pmCap = this.pm[capSq];
        this.pm[capSq] = false;
      }
      b[capSq] = null;
    } else if (move.captured) {
      undo.capturedSquare = to;
      undo.capturedPiece = b[to];
      if (v === "crazyhouse") {
        undo.pmCap = this.pm[to];
        this.pm[to] = false;
      }
      b[to] = null;
    }

    // Crazyhouse: the captured piece joins the capturer's hand
    // (promoted pieces revert to pawns)
    if (v === "crazyhouse" && undo.capturedSquare >= 0 && undo.capturedPiece) {
      var capType = undo.capturedPiece.toUpperCase();
      if (undo.pmCap) capType = "P";
      this.hands[us][capType.toLowerCase()]++;
    }

    var isCastle =
      move.flags.indexOf("k") >= 0 || move.flags.indexOf("q") >= 0;
    var flagsR = move.flags.indexOf("R") >= 0; // ranged: piece stays put
    var flagsX = move.flags.indexOf("x") >= 0; // extra turn
    var flagsD = move.flags.indexOf("D") >= 0 && move.push; // displace

    if (isCastle) {
      // Standard and Chess960 castling: the king always ends on g1/c1 and
      // the rook on f1/d1. Read both pieces first — in Chess960 their
      // origins and destinations can overlap in any combination.
      var rowBase = us === WHITE ? 56 : 0;
      var kingSide = move.flags.indexOf("k") >= 0;
      var destKing = (kingSide ? 6 : 2) + rowBase;
      var destRook = (kingSide ? 5 : 3) + rowBase;
      var rookFile = kingSide
        ? us === WHITE
          ? this.castleHome.wk
          : this.castleHome.bk
        : us === WHITE
          ? this.castleHome.wq
          : this.castleHome.bq;
      var rookHome = rookFile + rowBase;
      var kingPiece = b[from];
      var rookPiece = b[rookHome];
      b[from] = null;
      b[rookHome] = null;
      b[destKing] = kingPiece;
      b[destRook] = rookPiece;
      this.kingPos[us] = destKing;
      this.ep = -1;
    } else if (flagsR) {
      // Ranged capture: the target is destroyed but the piece never leaves
      // its own square (spec: "without moving to its square").
      this.ep = -1;
    } else if (flagsD) {
      // Displace: shove the friendly piece onward, then take its square.
      b[move.push.sq] = b[to];
      b[to] = b[from];
      b[from] = null;
      this.ep = -1;
    } else {
      // move the piece
      b[to] = b[from];
      b[from] = null;

      // promotion
      if (move.promotion) {
        b[to] =
          us === WHITE ? move.promotion.toUpperCase() : move.promotion.toLowerCase();
        if (v === "crazyhouse") this.pm[to] = true;
      } else if (v === "crazyhouse") {
        this.pm[to] = this.pm[from];
      }
      if (v === "crazyhouse") this.pm[from] = false;

      if (move.piece === "K" || move.piece === "k") this.kingPos[us] = to;

      // en passant target
      if (move.flags.indexOf("b") >= 0) this.ep = (from + to) >> 1;
      else this.ep = -1;
    }

    // castling rights
    var c = this.castling;
    var ch = this.castleHome;
    if (move.piece === "K") {
      c.wk = false;
      c.wq = false;
    } else if (move.piece === "k") {
      c.bk = false;
      c.bq = false;
    }
    if (ch.wk >= 0 && (from === 56 + ch.wk || to === 56 + ch.wk)) c.wk = false;
    if (ch.wq >= 0 && (from === 56 + ch.wq || to === 56 + ch.wq)) c.wq = false;
    if (ch.bk >= 0 && (from === ch.bk || to === ch.bk)) c.bk = false;
    if (ch.bq >= 0 && (from === ch.bq || to === ch.bq)) c.bq = false;

    // Atomic: every capture explodes. The capturing piece (post-promotion)
    // dies on the destination square along with the captured piece, and
    // every non-pawn next to the blast is removed. En passant explodes on
    // the square the capturing pawn lands on.
    if (v === "atomic" && (move.captured || move.flags.indexOf("e") >= 0)) {
      var expl = [];
      var centerPiece = b[to];
      if (centerPiece === "K") this.kingPos.w = -1;
      else if (centerPiece === "k") this.kingPos.b = -1;
      b[to] = null;
      var cr = to >> 3;
      var cc = to & 7;
      for (var dr = -1; dr <= 1; dr++) {
        for (var dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          var r2 = cr + dr;
          var c2 = cc + dc;
          if (r2 < 0 || r2 > 7 || c2 < 0 || c2 > 7) continue;
          var sq = r2 * 8 + c2;
          var victim = b[sq];
          if (!victim || victim === "P" || victim === "p") continue; // pawns survive
          if (victim === "K") this.kingPos.w = -1;
          else if (victim === "k") this.kingPos.b = -1;
          expl.push([sq, victim]);
          b[sq] = null;
        }
      }
      undo.exploded = expl;
    }

    // tags travel with the piece (a shoved piece carries its tags onward)
    if (this.customs.length && !isDrop) {
      if (flagsR) {
        // ranged: the piece never moved, so its tags stay put
      } else {
        if (flagsD) this.tags[move.push.sq] = this.tags[to];
        this.tags[to] = this.tags[from];
        this.tags[from] = null;
      }
    }

    // secondary effects — only for a real move, never during a trial
    if (withEffects && this.customs.length && !isDrop) {
      undo.effects = runTriggers(this, move);
      runDestroyedTriggers(this, undo); // the victim's own ON_DESTROYED
    }

    // clocks
    if (move.piece.toUpperCase() === "P" || move.captured) this.halfmove = 0;
    else this.halfmove++;
    if (us === BLACK && !flagsX) this.fullmove++;

    // custom pieces: record that they have moved, and start any cooldown
    if (this.customs.length && !isDrop) {
      if (flagsR) {
        this.cmoved[from] = true;
        this.clock[from] = cooldownPly(this, move.piece, this._history.length);
      } else if (flagsD) {
        this.cmoved[move.push.sq] = this.cmoved[to];
        this.clock[move.push.sq] = this.clock[to];
        this.cmoved[from] = false;
        this.clock[from] = 0;
        this.cmoved[to] = true;
        this.clock[to] = cooldownPly(this, move.piece, this._history.length);
      } else {
        this.cmoved[from] = false;
        this.cmoved[to] = true;
        this.clock[from] = 0;
        this.clock[to] = cooldownPly(this, move.piece, this._history.length);
      }
    }

    // Extra turn: the same side moves again (turn and clocks stay put).
    // ON_TURN_END runs first — a Turn-end `extra_turn` block keeps the turn,
    // in which case ON_TURN_START never fires (the turn never ended).
    var again = false;
    if (withEffects && this.customs.length && !isDrop && !flagsX) {
      again = runTurnTriggers(this, undo, us, null);
    }
    this.turn = (flagsX || again) ? us : opposite(us);
    if (withEffects && this.customs.length && !isDrop && !flagsX && !again) {
      runTurnTriggers(this, undo, null, this.turn);
    }

    this._countCheck(move);
    this._stack.push(undo);
  };

  /** Ply index until which a custom piece with a cooldown may not move. */
  function cooldownPly(g, pieceLetter, curPly) {
    var def = g.customByType && g.customByType[String(pieceLetter).toUpperCase()];
    if (!def || !def.conditions) return 0;
    for (var i = 0; i < def.conditions.length; i++) {
      var c = def.conditions[i];
      if (c.type !== "cooldown") continue;
      var turns = (c.params && c.params.turns) || 2;
      if (turns < 2) turns = 2;
      // one full turn each side = 2 plies, plus the turn it just used
      return curPly + turns * 2 + 1;
    }
    return 0;
  }

  /** Three-check: count the checks this move gives. */
  ChessGame.prototype._countCheck = function (move) {
    if (this.variant !== "threecheck") return;
    var them = this.turn; // already flipped
    var kp = this.kingPos[them];
    if (kp >= 0 && this.isAttacked(kp, move.color)) this.checks[move.color]++;
  };

  ChessGame.prototype._unmake = function () {
    var undo = this._stack.pop();
    if (!undo) return null;
    var move = undo.move;
    var b = this.board;
    var from = move.from;
    var to = move.to;
    var v = this.variant;

    this.turn = move.color;
    this.castling = undo.castling;
    this.ep = undo.ep;
    this.halfmove = undo.halfmove;
    this.fullmove = undo.fullmove;
    this.kingPos.w = undo.kingW;
    this.kingPos.b = undo.kingB;
    this.checks.w = undo.checksW;
    this.checks.b = undo.checksB;
    if (v === "crazyhouse") {
      this.hands.w = undo.handsW;
      this.hands.b = undo.handsB;
      if (from >= 0 && undo.pmFrom !== null) this.pm[from] = undo.pmFrom;
      this.pm[to] = undo.pmTo;
      if (undo.capturedSquare >= 0 && undo.pmCap !== null) {
        this.pm[undo.capturedSquare] = undo.pmCap;
      }
    }
    // reverse secondary effects (newest first) before the snapshot restores,
    // so a transform/spawn/shove on a move square is overwritten correctly
    if (undo.effects) {
      for (var ei = undo.effects.length - 1; ei >= 0; ei--) {
        var eff = undo.effects[ei];
        if (eff.k === "tag") this.tags[eff.sq] = eff.prev;
        else if (eff.k === "xf") this.board[eff.sq] = eff.prev;
        else if (eff.k === "sp") this.board[eff.sq] = null;
        else if (eff.k === "mv") {
          this.board[eff.from] = eff.prevFrom;
          this.board[eff.to] = eff.prevTo;
          this.tags[eff.from] = eff.tagsFrom;
          this.tags[eff.to] = eff.tagsTo;
          this.cmoved[eff.from] = eff.cmFrom;
          this.cmoved[eff.to] = eff.cmTo;
          this.clock[eff.from] = eff.ckFrom;
          this.clock[eff.to] = eff.ckTo;
        }
      }
    }

    if (undo.cmFrom !== null) {
      this.cmoved[from] = undo.cmFrom;
      this.cmoved[to] = undo.cmTo;
      this.clock[from] = undo.ckFrom;
      this.clock[to] = undo.ckTo;
    }
    if (undo.tagsFrom !== undefined) {
      this.tags[from] = undo.tagsFrom;
      this.tags[to] = undo.tagsTo;
      if (move.push) {
        this.tags[move.push.sq] = undo.tagsLand;
        this.cmoved[move.push.sq] = undo.cmLand;
        this.clock[move.push.sq] = undo.ckLand;
      }
    }

    // restore pieces caught in an atomic explosion (never on from/to)
    if (undo.exploded) {
      for (var i = 0; i < undo.exploded.length; i++) {
        b[undo.exploded[i][0]] = undo.exploded[i][1];
      }
    }

    if (move.drop != null) {
      // drop: the piece returns to the hand (restored above), square empties
      b[to] = null;
    } else if (
      move.flags.indexOf("k") >= 0 ||
      move.flags.indexOf("q") >= 0
    ) {
      // castling: put the king and rook back on their home squares
      var rowBase = move.color === WHITE ? 56 : 0;
      var kingSide = move.flags.indexOf("k") >= 0;
      var destKing = (kingSide ? 6 : 2) + rowBase;
      var destRook = (kingSide ? 5 : 3) + rowBase;
      var rookFile = kingSide
        ? move.color === WHITE
          ? this.castleHome.wk
          : this.castleHome.bk
        : move.color === WHITE
          ? this.castleHome.wq
          : this.castleHome.bq;
      var rookHome = rookFile + rowBase;
      b[destKing] = null;
      b[destRook] = null;
      b[from] = move.piece;
      b[rookHome] = move.color === WHITE ? "R" : "r";
    } else {
      // restore origin square (undoes promotion + the move itself)
      b[from] = move.piece;
      b[to] = null;

      // restore captured piece
      if (undo.capturedSquare >= 0) {
        b[undo.capturedSquare] = undo.capturedPiece;
      }
      // displace: the shoved piece goes back home, its landing empties
      if (move.push) {
        b[move.push.sq] = null;
        b[move.push.at] = undo.pushed;
      }
    }

    return move;
  };

  // --------------------------------------------------- move generation ----

  function makeMove(from, to, opts) {
    opts = opts || {};
    return {
      from: from,
      to: to,
      piece: opts.piece,
      color: opts.color,
      captured: opts.captured || null,
      promotion: opts.promotion || null,
      flags: opts.flags || "",
      drop: opts.drop || null,
    };
  }

  ChessGame.prototype._pseudoMoves = function () {
    var b = this.board;
    var us = this.turn;
    var them = opposite(us);
    var v = this.variant;
    var moves = [];

    var pushPawn = function (from, to, captured, isEp) {
      var row = to >> 3;
      var promoRow = us === WHITE ? 0 : 7;
      var flags = (captured ? "c" : "") + (isEp ? "e" : "");
      if (row === promoRow) {
        for (var p = 0; p < PROMOTION_PIECES.length; p++) {
          moves.push(
            makeMove(from, to, {
              piece: b[from],
              color: us,
              captured: captured,
              promotion: PROMOTION_PIECES[p],
              flags: flags + "p",
            })
          );
        }
      } else {
        moves.push(
          makeMove(from, to, {
            piece: b[from],
            color: us,
            captured: captured,
            flags: flags,
          })
        );
      }
    };

    for (var i = 0; i < 64; i++) {
      var piece = b[i];
      if (!piece) continue;
      if (colorOf(piece) !== us) continue;
      var type = piece.toUpperCase();
      var row = i >> 3;
      var col = i & 7;
      var j, r2, c2, target, t;

      // An enemy AOE aura — or an active `frozen` tag — locks a piece in place
      if (frozenByAOE(this, i, us) || tagActive(this, i, "frozen")) continue;

      // Custom Workshop piece: its timeline decides where it can go.
      if (this.customByType[type]) {
        var cMoves = customDests(this, i, us);
        for (var cm = 0; cm < cMoves.length; cm++) moves.push(cMoves[cm]);
        continue;
      }

      if (type === "P") {
        var dir = us === WHITE ? -1 : 1;
        var startRow = us === WHITE ? 6 : 1;
        var oneRow = row + dir;

        // single / double push
        if (oneRow >= 0 && oneRow <= 7 && !b[oneRow * 8 + col]) {
          pushPawn(i, oneRow * 8 + col, null, false);
          var twoRow = row + 2 * dir;
          // Horde: white pawns may double from rank 1 or rank 2 (even after
          // moving); a rank-1 double creates no en passant chance.
          var canDouble =
            row === startRow ||
            (v === "horde" && us === WHITE && (row === 6 || row === 7));
          if (canDouble && twoRow >= 0 && twoRow <= 7 && !b[twoRow * 8 + col]) {
            var bigFlag =
              v === "horde" && us === WHITE && row === 7 ? "d" : "b";
            moves.push(
              makeMove(i, twoRow * 8 + col, {
                piece: piece,
                color: us,
                flags: bigFlag,
              })
            );
          }
        }

        // captures + en passant
        for (j = -1; j <= 1; j += 2) {
          c2 = col + j;
          r2 = row + dir;
          if (c2 < 0 || c2 > 7 || r2 < 0 || r2 > 7) continue;
          t = r2 * 8 + c2;
          target = b[t];
          if (target && colorOf(target) === them) {
            pushPawn(i, t, target, false);
          } else if (!target && t === this.ep) {
            var capSq = us === WHITE ? t + 8 : t - 8;
            var capPiece = b[capSq];
            if (capPiece && capPiece === (us === WHITE ? "p" : "P")) {
              pushPawn(i, t, capPiece, true);
            }
          }
        }
      } else if (type === "N" || type === "K") {
        var deltas = type === "N" ? KNIGHT_DELTAS : KING_DELTAS;
        for (j = 0; j < deltas.length; j++) {
          r2 = row + deltas[j][0];
          c2 = col + deltas[j][1];
          if (r2 < 0 || r2 > 7 || c2 < 0 || c2 > 7) continue;
          t = r2 * 8 + c2;
          target = b[t];
          if (!target) {
            moves.push(makeMove(i, t, { piece: piece, color: us, flags: "" }));
          } else if (colorOf(target) === them) {
            moves.push(
              makeMove(i, t, {
                piece: piece,
                color: us,
                captured: target,
                flags: "c",
              })
            );
          }
        }

        // castling (standard + Chess960: king finishes on g1/c1, rook f1/d1)
        if (type === "K") {
          var kbHome = us === WHITE ? this.kingHome.w : this.kingHome.b;
          var backRow = us === WHITE ? 7 : 0;
          if (kbHome >= 0 && col === kbHome && row === backRow) {
            this._genCastle(us, i, moves);
          }
        }
      } else {
        var dirs =
          type === "B" ? BISHOP_DIRS : type === "R" ? ROOK_DIRS : BISHOP_DIRS.concat(ROOK_DIRS);
        for (j = 0; j < dirs.length; j++) {
          r2 = row + dirs[j][0];
          c2 = col + dirs[j][1];
          while (r2 >= 0 && r2 <= 7 && c2 >= 0 && c2 <= 7) {
            t = r2 * 8 + c2;
            target = b[t];
            if (!target) {
              moves.push(makeMove(i, t, { piece: piece, color: us, flags: "" }));
            } else {
              if (colorOf(target) === them) {
                moves.push(
                  makeMove(i, t, {
                    piece: piece,
                    color: us,
                    captured: target,
                    flags: "c",
                  })
                );
              }
              break;
            }
            r2 += dirs[j][0];
            c2 += dirs[j][1];
          }
        }
      }
    }

    // Crazyhouse: drop pieces from the hand onto empty squares
    if (v === "crazyhouse") {
      var hand = this.hands[us];
      var types = ["p", "n", "b", "r", "q"];
      for (var ti = 0; ti < types.length; ti++) {
        var t = types[ti];
        if (!hand[t]) continue;
        for (var sq = 0; sq < 64; sq++) {
          if (b[sq]) continue;
          var tRow = sq >> 3;
          if (t === "p" && (tRow === 0 || tRow === 7)) continue; // no rank 1/8
          moves.push(
            makeMove(-1, sq, {
              piece: us === WHITE ? "P" : "p",
              color: us,
              flags: "d",
              drop: t,
            })
          );
        }
      }
    }
    return moves;
  };

  /**
   * Castling move generation (standard + Chess960). The king always
   * finishes on g1/c1 and the rook on f1/d1; every square between each
   * piece's start and finish (excluding the two castling pieces) must be
   * empty, and the king may not start in, pass through, or end in check.
   */
  ChessGame.prototype._genCastle = function (us, from, moves) {
    var b = this.board;
    var rights = this.castling;
    var ch = this.castleHome;
    var rowBase = us === WHITE ? 56 : 0;
    var them = opposite(us);
    var sides = [
      {
        flag: "k",
        right: us === WHITE ? rights.wk : rights.bk,
        rookFile: us === WHITE ? ch.wk : ch.bk,
      },
      {
        flag: "q",
        right: us === WHITE ? rights.wq : rights.bq,
        rookFile: us === WHITE ? ch.wq : ch.bq,
      },
    ];
    for (var s = 0; s < 2; s++) {
      var side = sides[s];
      if (!side.right || side.rookFile < 0) continue;
      var rookHome = side.rookFile + rowBase;
      if (b[rookHome] !== (us === WHITE ? "R" : "r")) continue;
      var destKing = (side.flag === "k" ? 6 : 2) + rowBase;
      var destRook = (side.flag === "k" ? 5 : 3) + rowBase;

      // both spans must be vacant apart from the king and castling rook
      var clear = true;
      clear = clear && this._spanEmpty(from, destKing, from, rookHome);
      clear = clear && this._spanEmpty(rookHome, destRook, from, rookHome);
      if (!clear) continue;

      // the king may not castle out of, through, or into check
      var attacked = false;
      var lo = Math.min(from, destKing);
      var hi = Math.max(from, destKing);
      for (var x = lo; x <= hi; x++) {
        if (this.isAttacked(x, them)) {
          attacked = true;
          break;
        }
      }
      if (attacked) continue;

      if (from !== destKing) {
        moves.push(
          makeMove(from, destKing, {
            piece: b[from],
            color: us,
            flags: side.flag,
          })
        );
      }
      // Chess960: also allow castling by moving the king onto its rook
      if (this.variant === "chess960" && rookHome !== destKing) {
        moves.push(
          makeMove(from, rookHome, {
            piece: b[from],
            color: us,
            flags: side.flag,
          })
        );
      }
    }
  };

  /** Are all squares between a and b (inclusive) empty except skip1/skip2? */
  ChessGame.prototype._spanEmpty = function (a, b2, skip1, skip2) {
    var lo = Math.min(a, b2);
    var hi = Math.max(a, b2);
    for (var x = lo; x <= hi; x++) {
      if (x === skip1 || x === skip2) continue;
      if (this.board[x]) return false;
    }
    return true;
  };

  /** All legal moves for the side to move. */
  ChessGame.prototype._legalMoves = function () {
    var us = this.turn;
    var them = opposite(us);
    var v = this.variant;
    var hadKing = this.kingPos[us] >= 0;
    var pseudo = this._pseudoMoves();
    var legal = [];
    for (var i = 0; i < pseudo.length; i++) {
      var m = pseudo[i];
      this._make(m);
      var ok = true;
      if (v === "atomic") {
        if (hadKing && this.kingPos[us] < 0) {
          ok = false; // the move exploded our own king
        } else if (this.kingPos[them] < 0) {
          ok = true; // exploding their king wins, whatever the cost
        } else if (hadKing && this.isAttacked(this.kingPos[us], them)) {
          ok = false; // left our king in check
        }
      } else {
        if (hadKing && this.isAttacked(this.kingPos[us], them)) ok = false;
        // Racing Kings: checking the opponent is as illegal as being checked
        if (
          ok &&
          v === "racingkings" &&
          this.kingPos[them] >= 0 &&
          this.isAttacked(this.kingPos[them], us)
        ) {
          ok = false;
        }
      }
      if (ok) legal.push(m);
      this._unmake();
    }
    return legal;
  };

  // -------------------------------------------------------------- SAN -----

  ChessGame.prototype._san = function (move, legal) {
    var san;
    if (move.drop != null) {
      san = move.drop.toUpperCase() + "@" + squareName(move.to);
    } else if (move.flags.indexOf("k") >= 0) {
      san = "O-O";
    } else if (move.flags.indexOf("q") >= 0) {
      san = "O-O-O";
    } else {
      var type = move.piece.toUpperCase();
      if (type === "P") {
        san = "";
        if (move.captured) san += FILES[move.from & 7] + "x";
        san += squareName(move.to);
        if (move.promotion) san += "=" + move.promotion.toUpperCase();
      } else {
        san = type;
        var others = [];
        for (var i = 0; i < legal.length; i++) {
          var m = legal[i];
          if (m !== move && m.piece === move.piece && m.to === move.to && m.from !== move.from) {
            others.push(m);
          }
        }
        if (others.length) {
          var sameFile = false;
          var sameRank = false;
          for (var k = 0; k < others.length; k++) {
            if ((others[k].from & 7) === (move.from & 7)) sameFile = true;
            if ((others[k].from >> 3) === (move.from >> 3)) sameRank = true;
          }
          if (!sameFile) san += FILES[move.from & 7];
          else if (!sameRank) san += String(8 - (move.from >> 3));
          else san += squareName(move.from);
        }
        if (move.captured) san += "x";
        san += squareName(move.to);
      }
    }

    // check / mate suffix
    this._make(move);
    var them = this.turn;
    if (this.kingPos[them] >= 0 && this.isAttacked(this.kingPos[them], move.color)) {
      san += this._legalMoves().length ? "+" : "#";
    }
    this._unmake();
    return san;
  };

  function normalizeSan(san) {
    return String(san)
      .trim()
      .replace(/0/g, "O")
      .replace(/e\.p\.$/i, "")
      .replace(/[+#?!]+$/, "")
      .replace(/\s+/g, "");
  }

  // ------------------------------------------------------- public API -----

  /** Public view of the legal moves (plain copies). */
  ChessGame.prototype.moves = function () {
    var legal = this._legalMoves();
    var out = [];
    for (var i = 0; i < legal.length; i++) out.push(Object.assign({}, legal[i]));
    return out;
  };

  ChessGame.prototype._findMove = function (spec) {
    var legal = this._legalMoves();
    var from, to;
    if (typeof spec === "string") {
      var san = normalizeSan(spec);
      if (san === "O-O" || san === "O-O-O") {
        for (var i = 0; i < legal.length; i++) {
          var flag = san === "O-O" ? "k" : "q";
          if (legal[i].flags.indexOf(flag) >= 0) {
            return { move: legal[i], san: this._san(legal[i], legal) };
          }
        }
        return null;
      }
      for (var j = 0; j < legal.length; j++) {
        if (normalizeSan(this._san(legal[j], legal)) === san) {
          return { move: legal[j], san: this._san(legal[j], legal) };
        }
      }
      return null;
    }

    // Crazyhouse drop: { drop: "p", to: "d5" }
    if (spec && spec.drop) {
      var dType = String(spec.drop).toLowerCase();
      var dTo = squareToIndex(spec.to);
      if (dTo < 0) return null;
      for (var d = 0; d < legal.length; d++) {
        var dm = legal[d];
        if (
          dm.drop != null &&
          dm.drop === dType &&
          dm.to === dTo
        ) {
          return { move: dm, san: this._san(dm, legal) };
        }
      }
      return null;
    }

    from = squareToIndex(spec.from);
    to = squareToIndex(spec.to);
    if (from < 0 || to < 0) return null;
    var promo = spec.promotion ? String(spec.promotion).toLowerCase() : null;
    var candidates = [];
    for (var n = 0; n < legal.length; n++) {
      var m = legal[n];
      if (m.from !== from || m.to !== to) continue;
      if (m.promotion) {
        if (!promo || m.promotion === promo) candidates.push(m);
      } else if (!promo) {
        candidates.push(m);
      }
    }
    if (!candidates.length) return null;
    var chosen = null;
    if (promo) {
      for (var q = 0; q < candidates.length; q++) {
        if (candidates[q].promotion === promo) chosen = candidates[q];
      }
    }
    if (!chosen) chosen = candidates[0];
    return { move: chosen, san: this._san(chosen, legal) };
  };

  /**
   * Play a move. Accepts SAN ("e4", "Nf3", "O-O", "exd5", "e8=Q")
   * or { from: "e2", to: "e4", promotion: "q" }.
   * Returns the move record (with .san) or null when illegal.
   */
  ChessGame.prototype.move = function (input) {
    if (input == null) return null;
    var found = this._findMove(input);
    if (!found) return null;
    var move = found.move;
    move.san = found.san;
    this._make(move, true); // real move — run the piece's triggers
    this._history.push(move);
    this._keys.push(this.positionKey());
    return move;
  };

  /** Undo the last move; returns the undone move record or null. */
  ChessGame.prototype.undo = function () {
    if (!this._history.length) return null;
    var move = this._stack.length ? this._unmake() : null;
    this._history.pop();
    this._keys.pop();
    return move;
  };

  ChessGame.prototype.inCheck = function (color) {
    color = color || this.turn;
    var kp = this.kingPos[color];
    if (kp < 0) return false;
    return this.isAttacked(kp, opposite(color));
  };

  ChessGame.prototype._epCaptureAvailable = function () {
    var ep = this.ep;
    if (ep < 0) return false;
    var us = this.turn;
    var them = opposite(us);
    var b = this.board;
    var epRow = ep >> 3;
    var epCol = ep & 7;
    var ourRow = us === WHITE ? epRow + 1 : epRow - 1;
    if (ourRow < 0 || ourRow > 7) return false;
    var ourPawn = us === WHITE ? "P" : "p";
    var theirPawn = us === WHITE ? "p" : "P";
    for (var dc = -1; dc <= 1; dc += 2) {
      var c2 = epCol + dc;
      if (c2 < 0 || c2 > 7) continue;
      var from = ourRow * 8 + c2;
      if (b[from] !== ourPawn) continue;
      if (b[ep] != null) continue;
      var capSq = us === WHITE ? ep + 8 : ep - 8;
      if (b[capSq] !== theirPawn) continue;
      var move = makeMove(from, ep, {
        piece: ourPawn,
        color: us,
        captured: theirPawn,
        flags: "e",
      });
      this._make(move);
      var ok = !this.isAttacked(this.kingPos[us], them);
      this._unmake();
      if (ok) return true;
    }
    return false;
  };

  ChessGame.prototype.insufficientMaterial = function () {
    // Crazyhouse: anything left in hand can still be dropped
    if (
      this.variant === "crazyhouse" &&
      (handTotal(this.hands.w) > 0 || handTotal(this.hands.b) > 0)
    ) {
      return false;
    }
    var minors = [];
    for (var i = 0; i < 64; i++) {
      var p = this.board[i];
      if (!p || p === "K" || p === "k") continue;
      var t = p.toUpperCase();
      if (t === "P" || t === "R" || t === "Q") return false;
      // a Workshop piece is worth at least a pawn and can force mate
      if (this.customByType[t]) return false;
      minors.push({ type: t, idx: i });
    }
    if (minors.length === 0) return true;
    if (minors.length === 1) return minors[0].type === "B" || minors[0].type === "N";
    if (minors.length === 2) {
      if (minors[0].type === "B" && minors[1].type === "B") {
        return isLightSquare(minors[0].idx) === isLightSquare(minors[1].idx);
      }
    }
    return false;
  };

  /**
   * Swap whole standard piece types for Workshop pieces (spec §5 — dragging a
   * custom piece onto a type replaces every instance of it on that side).
   * @param {Object} roster { w: { B: pieceId, ... }, b: { ... } }
   */
  ChessGame.prototype.applyRoster = function (roster) {
    if (!roster || !this.customs.length) return this;
    var colors = [WHITE, BLACK];
    for (var ci = 0; ci < colors.length; ci++) {
      var color = colors[ci];
      var map = roster[color];
      if (!map) continue;
      for (var stdType in map) {
        var want = String(map[stdType]);
        var letterIdx = -1;
        for (var li = 0; li < this.customs.length; li++) {
          if (this.customs[li].id === want) { letterIdx = li; break; }
        }
        if (letterIdx < 0) continue;
        var letter = this.letters[letterIdx];
        var from = color === WHITE ? stdType.toUpperCase() : stdType.toLowerCase();
        var to = color === WHITE ? letter : letter.toLowerCase();
        for (var s = 0; s < 64; s++) {
          if (this.board[s] === from) {
            this.board[s] = to;
            this.cmoved[s] = false;
            this.clock[s] = 0;
          }
        }
      }
    }
    this._keys = [this.positionKey()];
    return this;
  };

  ChessGame.prototype.repetitionCount = function (key) {
    key = key || this.positionKey();
    var n = 0;
    for (var i = 0; i < this._keys.length; i++) {
      if (this._keys[i] === key) n++;
    }
    return n;
  };

  ChessGame.prototype.isThreefold = function () {
    return this.repetitionCount() >= 3;
  };

  ChessGame.prototype.isFiftyMove = function () {
    return this.halfmove >= 100;
  };

  /**
   * Variant-specific terminal positions, without generating moves.
   * Returns null while the game is still on.
   */
  ChessGame.prototype.quickResult = function () {
    var v = this.variant;
    if (v === "atomic") {
      if (this.kingPos.w < 0) return { over: true, result: "0-1", reason: "exploded" };
      if (this.kingPos.b < 0) return { over: true, result: "1-0", reason: "exploded" };
    } else if (v === "horde") {
      var anyWhite = false;
      for (var i = 0; i < 64; i++) {
        var p = this.board[i];
        if (p && p === p.toUpperCase()) {
          anyWhite = true;
          break;
        }
      }
      if (!anyWhite) return { over: true, result: "0-1", reason: "horde" };
    } else if (v === "koth") {
      if (this.kingPos.w >= 0 && HILL[this.kingPos.w]) {
        return { over: true, result: "1-0", reason: "hill" };
      }
      if (this.kingPos.b >= 0 && HILL[this.kingPos.b]) {
        return { over: true, result: "0-1", reason: "hill" };
      }
    } else if (v === "threecheck") {
      if (this.checks.w >= 3) return { over: true, result: "1-0", reason: "threecheck" };
      if (this.checks.b >= 3) return { over: true, result: "0-1", reason: "threecheck" };
    } else if (v === "racingkings") {
      var wk = this.kingPos.w;
      var bk = this.kingPos.b;
      var wTop = wk >= 0 && (wk >> 3) === 0;
      var bTop = bk >= 0 && (bk >> 3) === 0;
      // whoever arrives first gets one move to be matched, else they win
      if (wTop && bTop) return { over: true, result: "1/2-1/2", reason: "arrival" };
      if (wTop && this.turn === WHITE) {
        return { over: true, result: "1-0", reason: "arrival" };
      }
      if (bTop && this.turn === BLACK) {
        return { over: true, result: "0-1", reason: "arrival" };
      }
    }
    return null;
  };

  /**
   * Game state.
   * @returns {{over:boolean, result:string, reason:string, check:boolean}}
   *  result: "1-0" | "0-1" | "1/2-1/2" | "*"
   */
  ChessGame.prototype.status = function () {
    var q = this.quickResult();
    if (q) {
      q.check = this.inCheck(this.turn);
      return q;
    }
    var legal = this._legalMoves();
    var check = this.inCheck(this.turn);
    if (!legal.length) {
      if (check) {
        return {
          over: true,
          result: this.turn === WHITE ? "0-1" : "1-0",
          reason: "checkmate",
          check: true,
        };
      }
      return { over: true, result: "1/2-1/2", reason: "stalemate", check: false };
    }
    if (this.variant !== "racingkings" && this.insufficientMaterial()) {
      return { over: true, result: "1/2-1/2", reason: "insufficient", check: check };
    }
    if (this.isThreefold()) {
      return { over: true, result: "1/2-1/2", reason: "threefold", check: check };
    }
    if (this.variant !== "racingkings" && this.isFiftyMove()) {
      return { over: true, result: "1/2-1/2", reason: "fifty", check: check };
    }
    return { over: false, result: "*", reason: "playing", check: check };
  };

  ChessGame.prototype.history = function () {
    return this._history.slice();
  };

  ChessGame.prototype.ply = function () {
    return this._history.length;
  };

  ChessGame.prototype.perft = function (depth) {
    if (depth <= 0) return 1;
    var moves = this._legalMoves();
    if (depth === 1) return moves.length;
    var total = 0;
    for (var i = 0; i < moves.length; i++) {
      this._make(moves[i]);
      total += this.perft(depth - 1);
      this._unmake();
    }
    return total;
  };

  var PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

  var api = {
    ChessGame: ChessGame,
    START_FEN: START_FEN,
    HORDE_FEN: HORDE_FEN,
    RACING_FEN: RACING_FEN,
    VARIANTS: VARIANTS,
    startFen: startFen,
    assembleFen: assembleFen,
    assignCustomLetters: assignCustomLetters,
    all960Ranks: all960Ranks,
    WHITE: WHITE,
    BLACK: BLACK,
    FILES: FILES,
    PIECE_VALUES: PIECE_VALUES,
    squareName: squareName,
    squareToIndex: squareToIndex,
    isLightSquare: isLightSquare,
    colorOf: colorOf,
    opposite: opposite,
    normalizeSan: normalizeSan,
  };

  global.ChessEngine = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
