/* ==========================================================================
 * ai.js — computer opponent
 *
 * Primary engine : Stockfish 19 Lite (single-threaded WASM) in a Worker
 *                  (vendor/stockfish/stockfish-19-lite-single.js).
 * Fallback       : small alpha-beta search built on chess.js, used when the
 *                  worker cannot start (e.g. opened via file:// — workers
 *                  are blocked there).
 *
 * Difficulty 1..8 maps to Stockfish Skill Level + a search-time budget, so
 * weak levels are genuinely beatable and level 8 is strong.
 *
 * Classic <script>; exposes window.AI.
 * ========================================================================== */
(function (global) {
  "use strict";

  var E = global.ChessEngine;

  var WORKER_URL = "vendor/stockfish/stockfish-19-lite-single.js";
  var worker = null;
  var workerReady = false;
  var workerBroken = false;
  var pending = null; // { resolve, level, fen }
  var job = 0;        // invalidates stale callbacks

  // level -> { skill: 0..20, time: ms }
  var LEVELS = {
    1: { skill: 0, time: 250 },
    2: { skill: 3, time: 250 },
    3: { skill: 6, time: 350 },
    4: { skill: 9, time: 450 },
    5: { skill: 12, time: 600 },
    6: { skill: 15, time: 800 },
    7: { skill: 18, time: 1100 },
    8: { skill: 20, time: 1600 },
  };

  var LEVEL_HINTS = {
    1: "Level 1 — brand new to chess",
    2: "Level 2 — knows how the pieces move",
    3: "Level 3 — very casual player",
    4: "Level 4 — casual club player",
    5: "Level 5 — solid club player",
    6: "Level 6 — strong club player",
    7: "Level 7 — expert strength",
    8: "Level 8 — master strength",
  };

  // ------------------------------------------------------------ worker ----

  function ensureWorker() {
    if (workerReady) return true;
    if (workerBroken || typeof Worker === "undefined") return false;
    try {
      worker = new Worker(WORKER_URL);
    } catch (e) {
      workerBroken = true;
      worker = null;
      return false;
    }

    worker.onmessage = function (ev) {
      var line = typeof ev.data === "string" ? ev.data : "";
      if (line.indexOf("uciok") === 0) {
        workerReady = true;
        if (pending) flushPending();
        return;
      }
      if (line.indexOf("bestmove") === 0) {
        var p = pending;
        pending = null;
        if (!p) return;
        var parts = line.split(/\s+/);
        var uci = parts[1] || "";
        if (uci === "(none)") {
          resolveMove(p, null);
        } else {
          resolveMove(p, {
            from: uci.slice(0, 2),
            to: uci.slice(2, 4),
            promotion: uci.length > 4 ? uci[4] : undefined,
          });
        }
      }
    };

    worker.onerror = function () {
      // broken worker (typically file:// or missing wasm) — fall back
      workerBroken = true;
      workerReady = false;
      try { worker.terminate(); } catch (e) {}
      worker = null;
      if (pending) {
        var p = pending;
        pending = null;
        fallbackSearch(p);
      }
    };

    try {
      worker.postMessage("uci");
    } catch (e) {
      workerBroken = true;
      worker = null;
      return false;
    }
    return true;
  }

  function flushPending() {
    var p = pending;
    if (!p) return;
    var lv = LEVELS[p.level] || LEVELS[4];
    try {
      worker.postMessage("setoption name Skill Level value " + lv.skill);
      worker.postMessage("setoption name Hash value 16");
      worker.postMessage("position fen " + p.fen);
      worker.postMessage("go movetime " + lv.time);
    } catch (e) {
      pending = null;
      fallbackSearch(p);
    }
  }

  function resolveMove(p, mv) {
    if (p.id !== job) return; // stale — a newer search replaced this one
    var cb = p.resolve;
    p.resolve = null;
    if (mv) cb(mv);
    else {
      // "(none)" — game is over, hand back any legal move (caller should
      // have checked status already; return null and let app handle it)
      cb(null);
    }
  }

  // ---------------------------------------------------------- fallback ----
  // Alpha-beta + quiescence on chess.js. Weaker than Stockfish but plays
  // recognizably decent chess at levels 1-4.

  var VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

  var PST_P = [
     0,  0,  0,  0,  0,  0,  0,  0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
     5,  5, 10, 25, 25, 10,  5,  5,
     0,  0,  0, 20, 20,  0,  0,  0,
     5, -5,-10,  0,  0,-10, -5,  5,
     5, 10, 10,-20,-20, 10, 10,  5,
     0,  0,  0,  0,  0,  0,  0,  0,
  ];
  var PST_N = [
    -50,-40,-30,-30,-30,-30,-40,-50,
    -40,-20,  0,  0,  0,  0,-20,-40,
    -30,  0, 10, 15, 15, 10,  0,-30,
    -30,  5, 15, 20, 20, 15,  5,-30,
    -30,  0, 15, 20, 20, 15,  0,-30,
    -30,  5, 10, 15, 15, 10,  5,-30,
    -40,-20,  0,  5,  5,  0,-20,-40,
    -50,-40,-30,-30,-30,-30,-40,-50,
  ];
  var PST_B = [
    -20,-10,-10,-10,-10,-10,-10,-20,
    -10,  0,  0,  0,  0,  0,  0,-10,
    -10,  0,  5, 10, 10,  5,  0,-10,
    -10,  5,  5, 10, 10,  5,  5,-10,
    -10,  0, 10, 10, 10, 10,  0,-10,
    -10, 10, 10, 10, 10, 10, 10,-10,
    -10,  5,  0,  0,  0,  0,  5,-10,
    -20,-10,-10,-10,-10,-10,-10,-20,
  ];
  var PST_R = [
      0,  0,  0,  0,  0,  0,  0,  0,
      5, 10, 10, 10, 10, 10, 10,  5,
     -5,  0,  0,  0,  0,  0,  0, -5,
     -5,  0,  0,  0,  0,  0,  0, -5,
     -5,  0,  0,  0,  0,  0,  0, -5,
     -5,  0,  0,  0,  0,  0,  0, -5,
     -5,  0,  0,  0,  0,  0,  0, -5,
      0,  0,  0,  5,  5,  0,  0,  0,
  ];
  var PST_Q = [
    -20,-10,-10, -5, -5,-10,-10,-20,
    -10,  0,  0,  0,  0,  0,  0,-10,
    -10,  0,  5,  5,  5,  5,  0,-10,
     -5,  0,  5,  5,  5,  5,  0, -5,
      0,  0,  5,  5,  5,  5,  0, -5,
    -10,  5,  5,  5,  5,  5,  0,-10,
    -10,  0,  5,  0,  0,  0,  0,-10,
    -20,-10,-10, -5, -5,-10,-10,-20,
  ];
  var PST_K_MID = [
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -30,-40,-40,-50,-50,-40,-40,-30,
    -20,-30,-30,-40,-40,-30,-30,-20,
    -10,-20,-20,-20,-20,-20,-20,-10,
     20, 20,  0,  0,  0,  0, 20, 20,
     20, 30, 10,  0,  0, 10, 30, 20,
  ];

  var PST = { P: PST_P, N: PST_N, B: PST_B, R: PST_R, Q: PST_Q, K: PST_K_MID };

  function evaluate(g) {
    var board = g.board;
    var score = 0;
    for (var i = 0; i < 64; i++) {
      var p = board[i];
      if (!p) continue;
      var white = p === p.toUpperCase();
      var t = p.toUpperCase();
      var idx = white ? i : (i ^ 56); // mirror for black
      var v = VALUES[t] + PST[t][idx];
      score += white ? v : -v;
    }
    return score; // from white's perspective
  }

  function orderMoves(moves) {
    // captures first (MVV), promotions high
    return moves.sort(function (a, b) {
      var sa = a.captured ? VALUES[a.captured.toUpperCase()] : 0;
      var sb = b.captured ? VALUES[b.captured.toUpperCase()] : 0;
      if (a.promotion) sa += 800;
      if (b.promotion) sb += 800;
      return sb - sa;
    });
  }

  function quiesce(g, alpha, beta, deadline) {
    var side = g.turn === E.WHITE ? 1 : -1;
    var stand = evaluate(g) * side;
    if (stand >= beta) return beta;
    if (stand > alpha) alpha = stand;
    if (Date.now() > deadline) return alpha;

    var caps = orderMoves(g._legalMoves().filter(function (m) {
      return m.captured || m.promotion;
    }));
    for (var i = 0; i < caps.length; i++) {
      g._make(caps[i]);
      var s = -quiesce(g, -beta, -alpha, deadline);
      g._unmake();
      if (s >= beta) return beta;
      if (s > alpha) alpha = s;
    }
    return alpha;
  }

  function negamax(g, depth, alpha, beta, deadline) {
    if (Date.now() > deadline) return evaluate(g) * (g.turn === E.WHITE ? 1 : -1);
    var moves = g._legalMoves();
    if (!moves.length) {
      if (g.inCheck(g.turn)) return -100000 + (10 - depth); // prefer faster mates
      return 0;
    }
    if (depth <= 0) return quiesce(g, alpha, beta, deadline);

    moves = orderMoves(moves);
    var best = -Infinity;
    for (var i = 0; i < moves.length; i++) {
      g._make(moves[i]);
      var s = -negamax(g, depth - 1, -beta, -alpha, deadline);
      g._unmake();
      if (s > best) best = s;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  function fallbackSearch(p) {
    var lv = LEVELS[p.level] || LEVELS[4];
    // depth scales with level; hard time budget as a safety net
    var depth = p.level <= 2 ? 2 : p.level <= 4 ? 3 : p.level <= 6 ? 4 : 5;
    var budget = Math.max(lv.time, 300) * 2;
    var deadline = Date.now() + budget;

    var g = new E.ChessGame(p.fen);
    var moves = orderMoves(g._legalMoves());
    if (!moves.length) {
      if (p.id === job && p.resolve) { var cb = p.resolve; p.resolve = null; cb(null); }
      return;
    }

    // negamax already scores from the side-to-move's perspective, so the
    // root simply maximises it. Randomness for weak levels: pick among
    // near-best moves.
    var noise = p.level <= 3 ? 90 : p.level <= 5 ? 45 : p.level <= 6 ? 20 : 0;

    var best = -Infinity;
    var bestMoves = [];
    for (var i = 0; i < moves.length; i++) {
      g._make(moves[i]);
      var s = -negamax(g, depth - 1, -Infinity, Infinity, deadline);
      g._unmake();
      s += (Math.random() * 2 - 1) * noise;
      if (s > best + 0.001) {
        best = s;
        bestMoves = [moves[i]];
      } else if (Math.abs(s - best) <= 0.001) {
        bestMoves.push(moves[i]);
      }
      if (Date.now() > deadline) break;
    }

    var pick = bestMoves[Math.floor(Math.random() * bestMoves.length)] || moves[0];
    if (p.id === job && p.resolve) {
      var cb2 = p.resolve;
      p.resolve = null;
      cb2({
        from: E.squareName(pick.from),
        to: E.squareName(pick.to),
        promotion: pick.promotion || undefined,
      });
    }
  }

  // ------------------------------------------------------------- public ---

  var AI = {
    levelHints: LEVEL_HINTS,

    isStockfish: function () {
      return workerReady && !workerBroken;
    },

    /** Pre-warm the engine so the first move has no load delay. */
    preload: function () {
      ensureWorker();
    },

    /**
     * Ask for a move.
     * @param {string} fen
     * @param {number} level 1..8
     * @param {function} resolve  called with {from,to,promotion} or null
     * @returns {number} job id (for cancellation)
     */
    getMove: function (fen, level, resolve) {
      job++;
      var p = { fen: fen, level: level, resolve: resolve, id: job };

      if (ensureWorker()) {
        pending = p;
        if (workerReady) {
          flushPending();
        } else {
          // the engine may still be fetching/compiling the wasm — give it a
          // moment, then fall back so the game never stalls
          setTimeout(function () {
            if (pending === p && !workerReady) {
              pending = null;
              fallbackSearch(p);
            }
          }, 6000);
        }
        return job;
      }
      // no worker: run the built-in search (setTimeout keeps the UI alive
      // for one frame so the "thinking" state paints first)
      pending = null;
      setTimeout(function () { fallbackSearch(p); }, 30);
      return job;
    },

    /** Cancel any in-flight search. */
    cancel: function () {
      job++;
      if (pending) {
        var p = pending;
        pending = null;
        p.resolve = null;
      }
      if (worker && workerReady) {
        try { worker.postMessage("stop"); } catch (e) {}
      }
    },
  };

  global.AI = AI;
})(typeof globalThis !== "undefined" ? globalThis : this);
