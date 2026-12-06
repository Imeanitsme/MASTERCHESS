/**
 * Rules engine test suite: perft (move generation), SAN, FEN and all
 * game-ending rules.  Run with:  node tests/rules.test.mjs
 *
 * Perft values are the published reference numbers from the Chess
 * Programming Wiki / TalkChess (Martin Sedlak, Steve Maughan, BoardCrab).
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { ChessGame, START_FEN, squareToIndex, squareName } = require(
  join(root, "assets", "chess.js")
);

let passed = 0;
const failures = [];

function ok(cond, label) {
  if (cond) {
    passed++;
  } else {
    failures.push(label);
    console.log("  FAIL: " + label);
  }
}

function eq(a, b, label) {
  ok(
    a === b,
    `${label} — expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`
  );
}

// ------------------------------------------------------------- perft -----
// Two groups:
//  A) positions where every depth 1..N is published (CPW / TalkChess table)
//  B) edge-case positions with a single published node count at a given depth

const PERFT_CASES = [
  {
    name: "start position",
    fen: START_FEN,
    counts: [20, 400, 8902, 197281],
  },
  {
    name: "Kiwipete",
    fen: "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
    counts: [48, 2039, 97862, 4085603],
  },
  {
    name: "Position 3 (rooks/en passant)",
    fen: "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
    counts: [14, 191, 2812, 43238],
  },
  {
    name: "Position 4 (promotions, discovered checks)",
    fen: "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
    counts: [6, 264, 9467, 422333],
  },
  {
    name: "Position 5",
    fen: "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
    counts: [44, 1486, 62379],
  },
  {
    name: "Position 6",
    fen: "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
    counts: [46, 2079, 89890],
  },
  {
    name: "bare rooks + castling (TalkChess table)",
    fen: "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1",
    counts: [26, 568, 13744, 314346],
  },
  // ---- TalkChess / BoardCrab depth-1 & depth-2 edge cases ----
  {
    name: "en passant available",
    fen: "5k2/8/8/3Pp3/2K5/8/8/8 w - e6 0 2",
    counts: [8],
  },
  {
    name: "bishop-pin passant (legal)",
    fen: "8/2b5/1k6/3pP3/5K2/8/8/8 w - d6 0 2",
    counts: [7],
  },
  {
    name: "bishop-pin passant (illegal)",
    fen: "8/2k5/5K2/3pP3/8/2b5/8/8 w - d6 0 2",
    counts: [7],
  },
  {
    name: "rook-pin passant (illegal)",
    fen: "8/2k5/8/1r1pPK2/8/8/8/8 w - d6 0 2",
    counts: [7],
  },
  {
    name: "almost-rook-pin passant (legal)",
    fen: "8/2k5/8/rn1pPK2/8/8/8/8 w - d6 0 2",
    counts: [8],
  },
  {
    name: "en passant check capture",
    fen: "8/6k1/6p1/4NpPp/3PK2P/1r2P3/1br5/4RR2 w - f6 0 33",
    counts: [5],
  },
  {
    name: "single check",
    fen: "1k6/ppp3r1/8/8/4P1K1/1P1P1N2/PBP5/8 w - - 0 1",
    counts: [7],
  },
  {
    name: "double check",
    fen: "8/8/6k1/8/5q2/5n2/3KN3/8 w - - 0 1",
    counts: [4],
  },
  {
    name: "castle rights both sides",
    fen: "4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1",
    counts: [26],
  },
  {
    name: "no castle rights",
    fen: "4k3/8/8/8/8/8/8/R3K2R w - - 0 1",
    counts: [24],
  },
  {
    name: "one castle, queen covers",
    fen: "8/8/4k3/5q2/8/8/8/R3K2R w KQ - 0 1",
    counts: [23],
  },
  {
    name: "basic promotion",
    fen: "8/6P1/8/5K2/1k6/8/8/8 w - - 0 1",
    counts: [12],
  },
  {
    name: "crazy mate in 1",
    fen: "4b3/BP1P1P1P/q5Q1/1R1NkN1R/4B1n1/1n1P1Pb1/1r5r/3K4 w - - 0 1",
    counts: [71],
  },
  {
    name: "castling depth 2",
    fen: "r3k2r/3N4/8/8/4B3/4K3/4R3/8 w kq - 0 1",
    depth: 2,
    counts: [724],
  },
  {
    name: "many checks depth 2",
    fen: "1NR1n3/1k1n4/1q6/PB6/8/6Q1/6K1/8 w - - 0 1",
    depth: 2,
    counts: [1162],
  },
  // ---- TalkChess deep ep/stalemate/promotion positions ----
  // (published node count at a single depth)
  {
    name: "illegal ep move #1",
    fen: "3k4/3p4/8/K1P4r/8/8/8/8 b - - 0 1",
    depth: 6,
    counts: [1134888],
  },
  {
    name: "illegal ep move #2",
    fen: "8/8/4k3/8/2p5/8/B2P2K1/8 w - - 0 1",
    depth: 6,
    counts: [1015133],
  },
  {
    name: "ep capture checks opponent",
    fen: "8/8/1k6/2b5/2pP4/8/5K2/8 b - d3 0 1",
    depth: 6,
    counts: [1440467],
  },
  {
    name: "short castling gives check",
    fen: "5k2/8/8/8/8/8/8/4K2R w K - 0 1",
    depth: 6,
    counts: [661072],
  },
  {
    name: "long castling gives check",
    fen: "3k4/8/8/8/8/8/8/R3K3 w Q - 0 1",
    depth: 6,
    counts: [803711],
  },
  {
    name: "promotion to give check",
    fen: "4k3/1P6/8/8/8/8/K7/8 w - - 0 1",
    depth: 6,
    counts: [217342],
  },
  {
    name: "underpromotion to give check",
    fen: "8/P1k5/K7/8/8/8/8/8 w - - 0 1",
    depth: 6,
    counts: [92683],
  },
  {
    name: "self stalemate",
    fen: "K1k5/8/P7/8/8/8/8/8 w - - 0 1",
    depth: 6,
    counts: [2217],
  },
  {
    name: "stalemate & checkmate",
    fen: "8/k1P5/8/1K6/8/8/8/8 w - - 0 1",
    depth: 7,
    counts: [567584],
  },
  {
    name: "stalemate & checkmate 2",
    fen: "8/8/2k5/5q2/5n2/8/5K2/8 b - - 0 1",
    depth: 4,
    counts: [23527],
  },
];

console.log("== perft ==");
for (const c of PERFT_CASES) {
  const game = new ChessGame(c.fen);
  const startDepth = c.depth || 1;
  for (let i = 0; i < c.counts.length; i++) {
    const d = startDepth + i;
    const t0 = Date.now();
    const n = game.perft(d);
    const ms = Date.now() - t0;
    eq(n, c.counts[i], `${c.name} depth ${d} (${n} moves, ${ms}ms)`);
  }
}

// ---------------------------------------------------------- move rules ---

console.log("== basic moves ==");
{
  const g = new ChessGame();
  eq(g.moves().length, 20, "start position has 20 legal moves");
  eq(g.move("e4").san, "e4", "san e4");
  eq(g.move("e5").san, "e5", "san e5");
  eq(g.move("Nf3").san, "Nf3", "san Nf3");
  eq(g.move("Nc6").san, "Nc6", "san Nc6");
  eq(g.move("Bb5").san, "Bb5", "san Bb5 (Ruy Lopez)");
  ok(
    g.fen() ===
      "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
    "position after Ruy Lopez, got: " + g.fen()
  );

  const beforeUndo = g.fen();
  g.undo();
  eq(g.ply(), 4, "undo removes ply");
  eq(g.fen(), "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
    "undo restored previous fen");
  ok(beforeUndo !== g.fen(), "undo changed the fen");
}
{
  const g = new ChessGame();
  eq(g.move("e5"), null, "white cannot play e5");
  eq(g.move("Ke2"), null, "Ke2 is illegal (blocked pawn)");
  ok(g.move("Nf3") !== null, "Nf3 is legal");
  {
    const g2 = new ChessGame();
    g2.move("e4");
    g2.move("c5");
    ok(g2.move("Qh5") !== null, "Qh5 legal after 1.e4 c5");
  }
  ok(new ChessGame().move("Ke7") === null, "black cannot move when white to play");
}

// ------------------------------------------------------------- castling --

console.log("== castling ==");
{
  const g = new ChessGame("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  eq(g.move("O-O").san, "O-O", "white kingside castle SAN");
  eq(g.move("O-O-O").san, "O-O-O", "black queenside castle SAN");
  ok(!g.fen().includes("KQkq"), "castling rights gone after both sides castle");
}
{
  // rook on f-file attacks f1: kingside castle impossible, queenside fine
  const g = new ChessGame("r3k2r/8/8/8/5r2/8/8/R3K2R w KQkq - 0 1");
  ok(
    !g.moves().some((m) => m.flags.includes("k")),
    "no O-O through attacked f1"
  );
  ok(
    g.moves().some((m) => m.flags.includes("q")),
    "O-O-O still possible (e1,d1,c1 safe)"
  );
}
{
  // cannot castle while in check
  const g = new ChessGame("r3k2r/8/8/8/8/4q3/8/R3K2R w KQkq - 0 1");
  ok(
    !g.moves().some((m) => m.flags.includes("k") || m.flags.includes("q")),
    "no castling while in check"
  );
}
{
  // rook captured removes castling right
  const g = new ChessGame("r3k2r/6b1/8/8/8/8/8/R3K2R b KQkq - 0 1");
  ok(g.move("Bxa1") !== null, "Bxa1 is legal");
  ok(!g.castling.wq, "capturing a1 rook removes Q-side right");
  ok(g.castling.wk, "h1 rook right intact");
}
{
  // king move removes both rights
  const g = new ChessGame("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  g.move("Ke2");
  ok(!g.castling.wk && !g.castling.wq, "king move clears white rights");
}
{
  // rook move removes only that side's right
  const g = new ChessGame("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
  g.move("Rh2");
  ok(!g.castling.wk && g.castling.wq, "Rh2 clears only K-side right");
}

// ----------------------------------------------------------- en passant --

console.log("== en passant ==");
{
  const g = new ChessGame();
  g.move("e4");
  g.move("a6");
  g.move("e5");
  g.move("d5");
  eq(g.ep, squareToIndex("d6"), "ep target square set after double push");
  const m = g.move("exd6");
  ok(m && m.flags.includes("e"), "en passant capture accepted");
  eq(g.board[squareToIndex("d5")], null, "captured pawn removed");
  eq(g.board[squareToIndex("d6")], "P", "capturing pawn on d6");
}
{
  // ep capture that would expose the king along the 5th rank is illegal
  const g = new ChessGame("3k4/3p4/8/K1P4r/8/8/8/8 b - - 0 1");
  g.move("d5");
  const hasEp = g
    .moves()
    .some(
      (m) =>
        m.from === squareToIndex("c5") && m.to === squareToIndex("d6")
    );
  ok(!hasEp, "illegal ep capture excluded (pin along rank 5)");
  ok(g.moves().length > 0, "other black moves exist");
}
{
  // the same kind of capture is legal once the king is safe
  const g = new ChessGame("8/8/8/2kPp2Q/8/8/8/3K4 b - e3 0 1");
  // black pawn e5 just double-pushed? no — ep square e3 means white pawn d2
  // just double-pushed; black e5 cannot reach e3. Instead test white ep:
  const g2 = new ChessGame("8/8/8/8/k2Pp2Q/8/8/3K4 b - d3 0 1");
  const epMoves = g2.moves();
  eq(epMoves.length, 6, "published: illegal ep position has 6 moves (d3 ep excluded)");
  void g;
}

// ------------------------------------------------------------ promotion ---

console.log("== promotion ==");
{
  const g = new ChessGame("8/P7/8/8/7k/8/8/6K1 w - - 0 1");
  const moves = g.moves().filter((m) => squareName(m.from) === "a7");
  eq(moves.length, 4, "four promotion choices");
  const m = g.move({ from: "a7", to: "a8", promotion: "q" });
  eq(m.san, "a8=Q", "promotion SAN");
  eq(g.board[squareToIndex("a8")], "Q", "queen placed on a8");
  eq(g.board[squareToIndex("a7")], null, "pawn removed");
  ok(!g.castling.wq, "a8 rook-square rights cleared");
}
{
  const g = new ChessGame("8/P7/8/8/7k/8/8/6K1 w - - 0 1");
  const m = g.move("a8=N");
  eq(m.san, "a8=N", "underpromotion SAN");
}
{
  // promotion that mates gets '#'
  const g = new ChessGame("8/P7/8/8/8/8/8/k1K5 w - - 0 1");
  const m = g.move({ from: "a7", to: "a8", promotion: "q" });
  eq(m.san, "a8=Q#", "promotion mate SAN");
  eq(g.status().result, "1-0", "promotion mate wins");
}

// ------------------------------------------------------- check / mate ----

console.log("== check & mate ==");
{
  const g = new ChessGame();
  g.move("f3");
  g.move("e5");
  g.move("g4");
  const m = g.move("Qh4#");
  eq(m.san, "Qh4#", "fool's mate SAN with #");
  const s = g.status();
  ok(s.over, "fool's mate ends the game");
  eq(s.result, "0-1", "black wins");
  eq(s.reason, "checkmate", "reason checkmate");
}
{
  const g = new ChessGame();
  for (const san of ["e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6", "Qxf7#"]) {
    const m = g.move(san);
    ok(m !== null, "scholar's mate move " + san);
  }
  eq(g.status().result, "1-0", "white wins scholar's mate");
}
{
  const g = new ChessGame("4k3/8/8/8/8/8/8/R3K3 w - - 0 1");
  const m = g.move("Ra8+");
  ok(m.san.endsWith("+"), "check suffix");
  ok(g.inCheck("b"), "black in check");
  ok(g.moves().length > 0, "king can escape");
}
{
  const g = new ChessGame("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
  const s = g.status();
  ok(s.over, "stalemate over");
  eq(s.result, "1/2-1/2", "stalemate is a draw");
  eq(s.reason, "stalemate", "reason stalemate");
}

// ------------------------------------------------------- game endings ----

console.log("== draws ==");
{
  eq(new ChessGame("8/8/4k3/8/8/4K3/8/8 w - - 0 1").status().reason,
    "insufficient", "K vs K insufficient material");
}
{
  eq(new ChessGame("8/8/4k3/8/8/4KB2/8/8 w - - 0 1").status().reason,
    "insufficient", "KB vs K");
}
{
  eq(new ChessGame("8/8/4k3/8/8/4KN2/8/8 w - - 0 1").status().reason,
    "insufficient", "KN vs K");
}
{
  // white bishop g2 + black bishop g4, both light squares
  const g = new ChessGame("8/8/4k3/8/6b1/4K3/6B1/8 w - - 0 1");
  eq(g.status().reason, "insufficient", "KB vs KB same colour");
}
{
  const g = new ChessGame("8/8/4k3/8/6b1/4K3/8/4B3 w - - 0 1");
  ok(
    g.status().reason !== "insufficient",
    "KB vs KB opposite colours not auto-draw"
  );
}
{
  const g = new ChessGame("8/8/4k3/8/8/4K3/8/R3r3 w - - 0 1");
  ok(!g.status().over, "KR vs KR continues");
}
{
  const g = new ChessGame();
  const cycle = ["Nf3", "Nf6", "Ng1", "Ng8", "Nf3", "Nf6", "Ng1", "Ng8"];
  for (const san of cycle) g.move(san);
  const s = g.status();
  ok(s.over, "threefold ends game");
  eq(s.reason, "threefold", "reason threefold");
  eq(s.result, "1/2-1/2", "threefold draw");
  ok(!g.isFiftyMove(), "not a 50-move draw");
}
{
  const g = new ChessGame();
  for (const san of ["Nf3", "Nf6", "Ng1", "Ng8"]) g.move(san);
  ok(!g.status().over, "two occurrences do not end the game");
}
{
  // non-capture move pushes halfmove clock to 100 (white not in check:
  // black rook sits on f1, white king on e3)
  const g = new ChessGame("8/8/4k3/8/8/4K3/8/R4r2 w - - 99 60");
  ok(!g.inCheck("w"), "white not in check before the move");
  ok(g.move("Ra2") !== null, "Ra2 is legal");
  eq(g.halfmove, 100, "halfmove counter reaches 100");
  const s = g.status();
  ok(s.over, "50-move rule ends game");
  eq(s.reason, "fifty", "reason fifty");
}
{
  // back-rank mate on the 100th half-move still wins
  const g = new ChessGame("6k1/5ppp/8/8/8/8/8/R5K1 w - - 99 60");
  const m = g.move("Ra8#");
  ok(m !== null, "mate move played");
  eq(m.san, "Ra8#", "mate SAN");
  const s = g.status();
  eq(s.reason, "checkmate", "checkmate takes precedence over 50-move");
  eq(s.result, "1-0", "white wins");
}

// ----------------------------------------------------------- SAN edge ----

console.log("== SAN disambiguation ==");
{
  // file disambiguation: knights on b1 and f1 both reach d2
  const g = new ChessGame("4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1");
  const m = g.move({ from: "b1", to: "d2" });
  eq(m.san, "Nbd2", "file disambiguation Nbd2");
}
{
  // rank disambiguation: rooks on a1 and a3 both reach a2
  const g = new ChessGame("4k3/8/8/8/8/R7/8/R3K3 w - - 0 1");
  const m = g.move({ from: "a3", to: "a2" });
  eq(m.san, "R3a2", "rank disambiguation R3a2");
}
{
  // file disambiguation for rooks on the same rank
  const g = new ChessGame("4k3/8/8/8/3K4/8/8/R5R1 w - - 0 1");
  const m = g.move({ from: "a1", to: "f1" });
  eq(m.san, "Raf1", "file disambiguation Raf1");
}
{
  const g = new ChessGame("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1");
  eq(g.move("exd5").san, "exd5", "pawn capture SAN");
}
{
  // no disambiguation needed for the only piece that can reach the square
  const g = new ChessGame("4k3/8/8/8/8/8/8/R3K3 w - - 0 1");
  eq(g.move("Ra7").san, "Ra7", "plain rook move SAN");
}

// ------------------------------------------------------------- FEN -------

console.log("== FEN round trip ==");
{
  const fens = [
    START_FEN,
    "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
    "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 b - - 0 1",
    "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
    "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
  ];
  for (const fen of fens) {
    const g = new ChessGame(fen);
    eq(g.fen(), fen, "round trip: " + fen.slice(0, 32));
  }
}
{
  const g = new ChessGame();
  g.move("e4");
  const g2 = new ChessGame(g.fen());
  eq(g2.fen(), g.fen(), "reloaded FEN matches");
  eq(g2.ply(), 0, "fresh game from FEN has no history");
}

// ------------------------------------------------------- takeback/undo ---

console.log("== undo consistency ==");
{
  const g = new ChessGame();
  const startFen = g.fen();
  const sans = ["d4", "Nf6", "c4", "e6", "Nc3", "Bb4", "Qc2", "O-O", "a3", "Bxc3+"];
  const played = [];
  for (const s of sans) {
    const m = g.move(s);
    ok(m !== null, "playback " + s);
    if (m) played.push(m.san);
  }
  const midFen = g.fen();
  while (g.ply() > 0) g.undo();
  eq(g.fen(), startFen, "full undo restores start position");
  for (const s of played) ok(g.move(s) !== null, "replay after undo: " + s);
  eq(g.fen(), midFen, "replay reaches same position");
  eq(g.repetitionCount(g._keys[0]), 1, "repetition keys cleaned by undo");
}

// ------------------------------------------------------- SAN replay ------

console.log("== SAN round trip (pgn games) ==");
{
  const games = [
    ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "Be7",
     "Re1", "b5", "Bb3", "d6", "c3", "O-O", "h3", "Nb8", "d4", "Nbd7"],
    ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Be7", "e3", "O-O",
     "Nf3", "h6", "Bh4", "b6", "cxd5", "Nxd5", "Bxe7", "Qxe7", "Nxd5", "exd5"],
    ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6",
     "Be3", "e5", "Nb3", "Be6", "f3", "Be7", "Qd2", "O-O", "O-O-O", "Nbd7"],
    ["f4", "d5", "Nf3", "g6", "e3", "Bg7", "Be2", "Nf6", "O-O", "O-O",
     "d3", "c5", "Qe1", "Nc6", "h3", "e5", "fxe5", "Nxe5", "Nxe5", "Bd7", "Qc3"],
  ];
  for (const sans of games) {
    const g = new ChessGame();
    for (const s of sans) {
      const m = g.move(s);
      ok(m !== null, "pgn move " + s);
      if (m) eq(m.san, s, "san identity for " + s);
    }
    ok(g.fen().length > 10, "game produced a FEN");
  }
}

// ---------------------------------------------------------- summary ------

console.log("");
if (failures.length) {
  console.log(`RESULT: ${passed} passed, ${failures.length} FAILED`);
  process.exitCode = 1;
} else {
  console.log(`RESULT: all ${passed} checks passed`);
}
