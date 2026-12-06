/* ==========================================================================
 * ai.js — computer opponent + analysis engine
 *
 * Primary engine : Stockfish 19 Lite (single-threaded WASM) in a Worker
 *                  (vendor/stockfish/stockfish-19-lite-single.js).
 * Fallback       : small alpha-beta search built on chess.js, used when the
 *                  worker cannot start (e.g. opened via file:// — workers
 *                  are blocked there) AND for the non-Stockfish variants
 *                  (atomic, koth, threecheck, crazyhouse, horde,
 *                  racingkings), with a variant-aware evaluation.
 *
 * Difficulty 1..8 maps to Stockfish Skill Level + a search-time budget, so
 * weak levels are genuinely beatable and level 8 is strong.
 *
 * AI.createAnalyzer() runs a second worker with MultiPV 2 for real-time
 * analysis (eval bar + move classification in analyze.js); non-Stockfish
 * variants are analysed with the built-in search.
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
  var pending = null; // { resolve, level, fen, variant }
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
      // Chess960: Stockfish then parses Shredder-FEN and encodes castling
      // as king-takes-rook (which our move finder accepts).
      worker.postMessage(
        "setoption name UCI_Chess960 value " +
          (p.variant === "chess960" ? "true" : "false")
      );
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

  // Chebyshev distance from a king to the hill block d4/e4/d5/e5
  // (rows 3-4, cols 3-4 on the 0..63 board)
  function hillDist(sq) {
    if (sq < 0) return 9;
    var r = sq >> 3;
    var c = sq & 7;
    var dr = r < 3 ? 3 - r : r > 4 ? r - 4 : 0;
    var dc = c < 3 ? 3 - c : c > 4 ? c - 4 : 0;
    return Math.max(dr, dc);
  }

  function handValue(h) {
    return h.p * VALUES.p + h.n * VALUES.n + h.b * VALUES.b +
      h.r * VALUES.r + h.q * VALUES.q;
  }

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
    var v = g.variant;
    var score = 0;
    for (var i = 0; i < 64; i++) {
      var p = board[i];
      if (!p) continue;
      var white = p === p.toUpperCase();
      var t = p.toUpperCase();
      var idx = white ? i : (i ^ 56); // mirror for black
      var val = VALUES[t.toLowerCase()] + PST[t][idx];
      score += white ? val : -val;
    }
    if (v === "crazyhouse") {
      // pieces in hand are real material
      score += handValue(g.hands.w) - handValue(g.hands.b);
    } else if (v === "koth") {
      // pull both kings toward the hill (white wants a small distance)
      score += (hillDist(g.kingPos.b) - hillDist(g.kingPos.w)) * 35;
    } else if (v === "threecheck") {
      // every delivered check is progress toward the third
      score += (g.checks.w - g.checks.b) * 90;
    } else if (v === "racingkings") {
      // the race dominates; material is only a tie-breaker
      var pw = g.kingPos.w;
      var pb = g.kingPos.b;
      var prW = pw >= 0 ? 7 - (pw >> 3) : -7;
      var prB = pb >= 0 ? 7 - (pb >> 3) : -7;
      score = (prW - prB) * 150 + score * 0.25;
    }
    return score; // from white's perspective
  }

  /**
   * Score of a terminal variant position for the side to move
   * (negamax convention), or null while the game continues.
   */
  function terminalScore(g) {
    var q = g.quickResult();
    if (!q) return null;
    if (q.result === "1/2-1/2") return 0;
    var winner = q.result === "1-0" ? "w" : "b";
    return winner === g.turn ? 90000 : -90000;
  }

  function orderMoves(moves) {
    // captures first (MVV), promotions high, drops last-but-useful
    return moves.sort(function (a, b) {
      var sa = a.captured ? VALUES[String(a.captured).toLowerCase()] : 0;
      var sb = b.captured ? VALUES[String(b.captured).toLowerCase()] : 0;
      if (a.promotion) sa += 800;
      if (b.promotion) sb += 800;
      if (a.drop) sa -= 40; // searching quiet board moves first keeps it fast
      if (b.drop) sb -= 40;
      return sb - sa;
    });
  }

  function quiesce(g, alpha, beta, deadline) {
    var term = terminalScore(g);
    if (term !== null) return term;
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
    var term = terminalScore(g);
    if (term !== null) return term;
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

    var g = new E.ChessGame(p.fen, { variant: p.variant || "standard" });
    if (terminalScore(g) !== null) {
      if (p.id === job && p.resolve) { var c0 = p.resolve; p.resolve = null; c0(null); }
      return;
    }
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
      if (pick.drop != null) {
        cb2({ from: null, to: E.squareName(pick.to), drop: pick.drop });
      } else {
        cb2({
          from: E.squareName(pick.from),
          to: E.squareName(pick.to),
          promotion: pick.promotion || undefined,
        });
      }
    }
  }

  // ---------------------------------------------------------- analyzer ----
  // A second Stockfish instance (MultiPV 2) for real-time analysis: the top
  // line feeds the eval bar, the second line tells a Great move (the only
  // good move) apart from a plain Best move in analyze.js. Non-Stockfish
  // variants — and environments without workers — use the built-in search.

  function encodeUci(m) {
    if (m && m.drop != null) return m.drop + "@" + E.squareName(m.to);
    return E.squareName(m.from) + E.squareName(m.to) + (m.promotion || "");
  }

  // Stockfish scores as comparable centipawns; mating scores keep their
  // ordering (mate in 1 scores above mate in 3).
  function toCp(kind, val) {
    if (kind === "mate") return (val >= 0 ? 1 : -1) * (100000 - Math.abs(val) * 100);
    return val;
  }

  function usesStockfish(variant) {
    return !!(E.VARIANTS[variant] && E.VARIANTS[variant].stockfish);
  }

  /**
   * Independent analyzer instance (own worker so it never fights the
   * playing engine for the CPU). One analysis runs at a time; a newer
   * request replaces the not-yet-started one, and a running one is left to
   * finish (the caller discards stale results by ply).
   *
   * cb(list): [{ uci, cp, mate }] best-first, scores from the side-to-move's
   * perspective; [] = game over (no legal moves); null = cancelled/failed.
   */
  function createAnalyzerInstance() {
    var aw = null;
    var awReady = false;
    var awBroken = false;
    var waiters = [];
    var inflight = null; // { fen, variant, timeMs, cb, infos }
    var queued = null;
    var cur960 = null; // UCI_Chess960 currently set on the worker

    function post(cmd) {
      try { aw.postMessage(cmd); } catch (e) {}
    }

    function notifyWaiters(ok) {
      var ws = waiters;
      waiters = [];
      for (var i = 0; i < ws.length; i++) ws[i](ok);
    }

    function ensureAw(cb) {
      if (awBroken || typeof Worker === "undefined") { cb(false); return; }
      if (awReady) { cb(true); return; }
      waiters.push(cb);
      if (waiters.length > 1) return; // boot already in progress
      try {
        aw = new Worker(WORKER_URL);
      } catch (e) {
        awBroken = true;
        aw = null;
        notifyWaiters(false);
        return;
      }
      aw.onmessage = function (ev) {
        var line = typeof ev.data === "string" ? ev.data : "";
        if (line.indexOf("uciok") === 0) {
          awReady = true;
          post("setoption name MultiPV value 2");
          post("setoption name Skill Level value 20");
          post("setoption name Hash value 32");
          notifyWaiters(true);
          return;
        }
        if (line.indexOf("info ") === 0 && inflight) {
          var sc = / score (cp|mate) (-?\d+)/.exec(line);
          if (!sc) return;
          var mm = / multipv (\d+)/.exec(line);
          var pv = / pv (.+)$/.exec(line);
          var idx = mm ? parseInt(mm[1], 10) : 1;
          // later lines are from deeper iterations — keep overwriting
          inflight.infos[idx] = {
            cp: toCp(sc[1], parseInt(sc[2], 10)),
            mate: sc[1] === "mate" ? parseInt(sc[2], 10) : null,
            pv: pv ? pv[1].split(/\s+/)[0] : null,
          };
          return;
        }
        if (line.indexOf("bestmove") === 0) {
          var req = inflight;
          if (!req) return;
          var bm = line.split(/\s+/)[1] || "";
          var list = [];
          if (bm && bm !== "(none)") {
            var i1 = req.infos[1];
            list.push({ uci: bm, cp: i1 ? i1.cp : 0, mate: i1 ? i1.mate : null });
            var i2 = req.infos[2];
            if (i2 && i2.pv && i2.pv !== bm) {
              list.push({ uci: i2.pv, cp: i2.cp, mate: i2.mate });
            }
          }
          complete(req, list);
        }
      };
      aw.onerror = function () {
        awBroken = true;
        awReady = false;
        try { aw.terminate(); } catch (e) {}
        aw = null;
        notifyWaiters(false);
        // a `go` may have been in flight — salvage it with the fallback
        if (inflight && usesStockfish(inflight.variant)) fallbackAnalyze(inflight);
      };
      post("uci");
    }

    function complete(req, list) {
      if (inflight !== req || !req.cb) return;
      inflight = null;
      var cb = req.cb;
      req.cb = null;
      cb(list);
      startQueued();
    }

    function startQueued() {
      if (!inflight && queued) {
        inflight = queued;
        queued = null;
        run(inflight);
      }
    }

    function run(req) {
      if (!usesStockfish(req.variant)) {
        fallbackAnalyze(req);
        return;
      }
      ensureAw(function (ok) {
        if (inflight !== req) return;
        if (!ok) {
          fallbackAnalyze(req);
          return;
        }
        req.infos = {};
        var want960 = req.variant === "chess960";
        if (cur960 !== want960) {
          cur960 = want960;
          post("setoption name UCI_Chess960 value " + (want960 ? "true" : "false"));
        }
        post("position fen " + req.fen);
        post("go movetime " + (req.timeMs || 500));
      });
    }

    // Built-in search scored for every root move (the played move may not
    // be #1 — the caller derives its value from the next position's eval).
    function fallbackAnalyze(req) {
      var g;
      try {
        g = new E.ChessGame(req.fen, { variant: req.variant });
      } catch (e) {
        complete(req, null);
        return;
      }
      var term = terminalScore(g);
      if (term !== null) {
        complete(req, []);
        return;
      }
      var moves = g._legalMoves();
      if (!moves.length) {
        complete(req, []);
        return;
      }
      var deadline = Date.now() + Math.max(req.timeMs || 500, 700);
      moves = orderMoves(moves);
      var scored = [];
      for (var i = 0; i < moves.length; i++) {
        g._make(moves[i]);
        var s = -negamax(g, 4, -Infinity, Infinity, deadline);
        g._unmake();
        scored.push({ uci: encodeUci(moves[i]), cp: s, mate: null });
      }
      scored.sort(function (a, b) { return b.cp - a.cp; });
      complete(req, scored.slice(0, 2));
    }

    return {
      analyze: function (fen, opts, cb) {
        opts = opts || {};
        var req = {
          fen: fen,
          variant: opts.variant || "standard",
          timeMs: opts.timeMs || 500,
          cb: cb,
          infos: {},
        };
        if (inflight) {
          if (queued && queued.cb) queued.cb(null); // superseded before start
          queued = req;
          return;
        }
        inflight = req;
        run(req);
      },

      destroy: function () {
        if (queued && queued.cb) queued.cb(null);
        queued = null;
        if (inflight && inflight.cb) {
          var c = inflight.cb;
          inflight.cb = null;
          c(null);
        }
        inflight = null;
        if (aw) {
          try { aw.terminate(); } catch (e) {}
        }
        aw = null;
        awReady = false;
        awBroken = true;
        waiters = [];
      },
    };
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
     * @param {function} resolve  called with {from,to,promotion} | {drop,to} | null
     * @param {object} [opts]  { variant: "standard" | ... }
     * @returns {number} job id (for cancellation)
     */
    getMove: function (fen, level, resolve, opts) {
      opts = opts || {};
      var variant = opts.variant || "standard";
      job++;
      var p = {
        fen: fen,
        level: level,
        resolve: resolve,
        id: job,
        variant: variant,
      };

      // only Standard + Chess960 go to Stockfish; everything else uses the
      // built-in variant-aware search
      var sfVariant = E.VARIANTS[variant] && E.VARIANTS[variant].stockfish;
      if (sfVariant && ensureWorker()) {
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
      // no worker (or non-Stockfish variant): run the built-in search
      // (setTimeout keeps the UI alive for one frame so "thinking" paints)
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

    /**
     * A separate analysis engine (own worker, MultiPV 2).
     * @returns {{analyze:function, destroy:function}}
     */
    createAnalyzer: function () {
      return createAnalyzerInstance();
    },
  };

  global.AI = AI;
})(typeof globalThis !== "undefined" ? globalThis : this);
