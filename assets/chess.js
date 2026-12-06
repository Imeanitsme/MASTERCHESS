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
  var FILES = "abcdefgh";
  var WHITE = "w";
  var BLACK = "b";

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

  function ChessGame(fen) {
    this.board = new Array(64).fill(null);
    this.turn = WHITE;
    this.castling = { wk: false, wq: false, bk: false, bq: false };
    this.ep = -1;
    this.halfmove = 0;
    this.fullmove = 1;
    this.kingPos = { w: -1, b: -1 };
    this._stack = [];
    this._history = [];
    this._keys = [];
    this.load(fen || START_FEN);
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
    if (castle === "-" || /^[KQkq]+$/.test(castle)) {
      // ok
    } else {
      throw new Error("Invalid FEN castling: " + castle);
    }

    var ep = parts[3] === "-" ? -1 : squareToIndex(parts[3]);
    if (parts[3] !== "-" && ep < 0) throw new Error("Invalid FEN ep square");

    this.board = board;
    this.turn = turn;
    this.castling = {
      wk: castle.indexOf("K") >= 0,
      wq: castle.indexOf("Q") >= 0,
      bk: castle.indexOf("k") >= 0,
      bq: castle.indexOf("q") >= 0,
    };
    this.ep = ep;
    this.halfmove = parts[4] !== undefined ? parseInt(parts[4], 10) || 0 : 0;
    this.fullmove = parts[5] !== undefined ? parseInt(parts[5], 10) || 1 : 1;

    this.kingPos = { w: -1, b: -1 };
    for (var s = 0; s < 64; s++) {
      if (board[s] === "K") this.kingPos.w = s;
      else if (board[s] === "k") this.kingPos.b = s;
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
    var castle =
      (this.castling.wk ? "K" : "") +
      (this.castling.wq ? "Q" : "") +
      (this.castling.bk ? "k" : "") +
      (this.castling.bq ? "q" : "") || "-";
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
      this.fullmove
    );
  };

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
    return rows.join("/") + " " + this.turn + " " + castle + " " + ep;
  };

  // ------------------------------------------------------- attack test ----

  /** Is `target` attacked by any piece of color `by`? */
  ChessGame.prototype.isAttacked = function (target, by) {
    var b = this.board;
    var row = target >> 3;
    var col = target & 7;
    var i, dr, dc, r2, c2;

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

    // king
    var king = by === WHITE ? "K" : "k";
    for (i = 0; i < KING_DELTAS.length; i++) {
      r2 = row + KING_DELTAS[i][0];
      c2 = col + KING_DELTAS[i][1];
      if (r2 < 0 || r2 > 7 || c2 < 0 || c2 > 7) continue;
      if (b[r2 * 8 + c2] === king) return true;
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
      capturedSquare: -1,
      capturedPiece: null,
    };

    var from = move.from;
    var to = move.to;
    var us = move.color;
    var i;

    // remove captured piece
    if (move.flags.indexOf("e") >= 0) {
      var capSq = us === WHITE ? to + 8 : to - 8;
      undo.capturedSquare = capSq;
      undo.capturedPiece = b[capSq];
      b[capSq] = null;
    } else if (move.captured) {
      undo.capturedSquare = to;
      undo.capturedPiece = b[to];
      b[to] = null;
    }

    // move the piece
    b[to] = b[from];
    b[from] = null;

    // promotion
    if (move.promotion) {
      b[to] =
        us === WHITE ? move.promotion.toUpperCase() : move.promotion.toLowerCase();
    }

    // castling: move the rook as well
    if (move.flags.indexOf("k") >= 0) {
      b[to - 1] = b[to + 1];
      b[to + 1] = null;
    } else if (move.flags.indexOf("q") >= 0) {
      b[to + 1] = b[to - 2];
      b[to - 2] = null;
    }

    if (move.piece === "K" || move.piece === "k") this.kingPos[us] = to;

    // castling rights
    var c = this.castling;
    if (move.piece === "K") {
      c.wk = false;
      c.wq = false;
    } else if (move.piece === "k") {
      c.bk = false;
      c.bq = false;
    }
    if (from === 63 || to === 63) c.wk = false; // h1
    if (from === 56 || to === 56) c.wq = false; // a1
    if (from === 7 || to === 7) c.bk = false; // h8
    if (from === 0 || to === 0) c.bq = false; // a8

    // en passant target
    if (move.flags.indexOf("b") >= 0) this.ep = (from + to) >> 1;
    else this.ep = -1;

    // clocks
    if (move.piece.toUpperCase() === "P" || move.captured) this.halfmove = 0;
    else this.halfmove++;
    if (us === BLACK) this.fullmove++;

    this.turn = opposite(us);
    this._stack.push(undo);
  };

  ChessGame.prototype._unmake = function () {
    var undo = this._stack.pop();
    if (!undo) return null;
    var move = undo.move;
    var b = this.board;
    var from = move.from;
    var to = move.to;

    this.turn = move.color;
    this.castling = undo.castling;
    this.ep = undo.ep;
    this.halfmove = undo.halfmove;
    this.fullmove = undo.fullmove;
    this.kingPos.w = undo.kingW;
    this.kingPos.b = undo.kingB;

    // restore origin square (undoes promotion + the move itself)
    b[from] = move.piece;
    b[to] = null;

    // restore captured piece
    if (undo.capturedSquare >= 0) {
      b[undo.capturedSquare] = undo.capturedPiece;
    }

    // restore castling rook
    if (move.flags.indexOf("k") >= 0) {
      b[to + 1] = b[to - 1];
      b[to - 1] = null;
    } else if (move.flags.indexOf("q") >= 0) {
      b[to - 2] = b[to + 1];
      b[to + 1] = null;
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
    };
  }

  ChessGame.prototype._pseudoMoves = function () {
    var b = this.board;
    var us = this.turn;
    var them = opposite(us);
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
          if (row === startRow && !b[twoRow * 8 + col]) {
            moves.push(
              makeMove(i, twoRow * 8 + col, {
                piece: piece,
                color: us,
                flags: "b",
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

        // castling
        if (type === "K") {
          var rights = this.castling;
          if (us === WHITE && i === 60) {
            if (
              rights.wk &&
              !b[61] &&
              !b[62] &&
              b[63] === "R" &&
              !this.isAttacked(60, them) &&
              !this.isAttacked(61, them) &&
              !this.isAttacked(62, them)
            ) {
              moves.push(makeMove(60, 62, { piece: piece, color: us, flags: "k" }));
            }
            if (
              rights.wq &&
              !b[59] &&
              !b[58] &&
              !b[57] &&
              b[56] === "R" &&
              !this.isAttacked(60, them) &&
              !this.isAttacked(59, them) &&
              !this.isAttacked(58, them)
            ) {
              moves.push(makeMove(60, 58, { piece: piece, color: us, flags: "q" }));
            }
          } else if (us === BLACK && i === 4) {
            if (
              rights.bk &&
              !b[5] &&
              !b[6] &&
              b[7] === "r" &&
              !this.isAttacked(4, them) &&
              !this.isAttacked(5, them) &&
              !this.isAttacked(6, them)
            ) {
              moves.push(makeMove(4, 6, { piece: piece, color: us, flags: "k" }));
            }
            if (
              rights.bq &&
              !b[3] &&
              !b[2] &&
              !b[1] &&
              b[0] === "r" &&
              !this.isAttacked(4, them) &&
              !this.isAttacked(3, them) &&
              !this.isAttacked(2, them)
            ) {
              moves.push(makeMove(4, 2, { piece: piece, color: us, flags: "q" }));
            }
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
    return moves;
  };

  /** All legal moves for the side to move. */
  ChessGame.prototype._legalMoves = function () {
    var us = this.turn;
    var pseudo = this._pseudoMoves();
    var legal = [];
    for (var i = 0; i < pseudo.length; i++) {
      var m = pseudo[i];
      this._make(m);
      if (!this.isAttacked(this.kingPos[us], this.turn)) legal.push(m);
      this._unmake();
    }
    return legal;
  };

  // -------------------------------------------------------------- SAN -----

  ChessGame.prototype._san = function (move, legal) {
    var san;
    if (move.flags.indexOf("k") >= 0) {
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
   * Game state.
   * @returns {{over:boolean, result:string, reason:string, check:boolean}}
   *  result: "1-0" | "0-1" | "1/2-1/2" | "*"
   */
  ChessGame.prototype.status = function () {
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
    if (this.insufficientMaterial()) {
      return { over: true, result: "1/2-1/2", reason: "insufficient", check: check };
    }
    if (this.isThreefold()) {
      return { over: true, result: "1/2-1/2", reason: "threefold", check: check };
    }
    if (this.isFiftyMove()) {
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
