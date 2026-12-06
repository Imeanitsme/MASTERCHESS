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
  };

  // d4, e4, d5, e5 — King of the Hill goal squares
  var HILL = { 35: 1, 36: 1, 27: 1, 28: 1 };

  function emptyHand() {
    return { p: 0, n: 0, b: 0, r: 0, q: 0 };
  }

  function handTotal(h) {
    return h.p + h.n + h.b + h.r + h.q;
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
    this.load(fen || startFen(this.variant));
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
        } else if ("pnbrqkPNBRQK".indexOf(ch) >= 0) {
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
    return false;
  };

  // ------------------------------------------------------- make/unmake ----

  ChessGame.prototype._make = function (move) {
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

    // clocks
    if (move.piece.toUpperCase() === "P" || move.captured) this.halfmove = 0;
    else this.halfmove++;
    if (us === BLACK) this.fullmove++;

    this.turn = opposite(us);
    this._countCheck(move);
    this._stack.push(undo);
  };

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
    this._make(move);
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
