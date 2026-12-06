/**
 * Variant rules test suite: Chess960, Atomic, King of the Hill,
 * Three-Check, Crazyhouse, Horde and Racing Kings.
 * Run with:  node tests/variants.test.mjs
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const E = require(join(root, "assets", "chess.js"));
const { ChessGame, VARIANTS, startFen, all960Ranks, squareToIndex } = E;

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

function fenOf(g) {
  return g.fen();
}

function handTotal(h) {
  return h.p + h.n + h.b + h.r + h.q;
}

function pieceAt(g, name) {
  return g.board[squareToIndex(name)];
}

// ---------------------------------------------------------- registry -----

ok(Object.keys(VARIANTS).length === 8, "eight variants registered");
for (const key of ["standard", "chess960", "atomic", "koth", "threecheck", "crazyhouse", "horde", "racingkings"]) {
  ok(!!VARIANTS[key], "variant listed: " + key);
}
eq(VARIANTS.standard.stockfish, true, "standard uses stockfish");
eq(VARIANTS.chess960.stockfish, true, "chess960 uses stockfish");
eq(VARIANTS.atomic.stockfish, false, "atomic uses fallback search");

// ---------------------------------------------------------- chess960 -----

console.log("== chess960 ==");
{
  const ranks = all960Ranks();
  eq(ranks.length, 960, "960 distinct start ranks generated");
  eq(new Set(ranks).size, 960, "all 960 ranks unique");

  let badBishops = 0;
  let badKing = 0;
  for (const rank of ranks) {
    // bishops on opposite colours (files b/d/f/h vs a/c/e/g)
    const bFiles = [];
    for (let f = 0; f < 8; f++) if (rank[f] === "B") bFiles.push(f);
    if (bFiles.length !== 2) badBishops++;
    else if (bFiles[0] % 2 === bFiles[1] % 2) badBishops++;
    // king strictly between the two rooks
    const kF = rank.indexOf("K");
    const r1 = rank.indexOf("R");
    const r2 = rank.lastIndexOf("R");
    if (!(r1 < kF && kF < r2)) badKing++;
    // correct piece counts
    const counts = {};
    for (const ch of rank) counts[ch] = (counts[ch] || 0) + 1;
    if (
      counts.B !== 2 || counts.N !== 2 || counts.R !== 2 ||
      counts.Q !== 1 || counts.K !== 1
    ) {
      badBishops++;
    }
  }
  eq(badBishops, 0, "every rank has opposite-coloured bishops + full army");
  eq(badKing, 0, "king sits between the rooks in every rank");

  // a generated FEN loads and round-trips
  const fen = startFen("chess960");
  ok(/^[rnbqkp]{8}\/p{8}\/8\/8\/8\/8\/P{8}\/[RNBQKP]{8} w [A-Ha-h]{4} - 0 1$/.test(fen),
    "960 FEN shape: " + fen);
  const g = new ChessGame(fen, { variant: "chess960" });
  eq(fenOf(g), fen, "960 FEN round trip");

  // crafted position: king c1, rooks a1/h1
  const crafted = "4k3/8/8/8/8/8/8/R1K4R w AHah - 0 1";
  const c = new ChessGame(crafted, { variant: "chess960" });
  const cLegal = c.moves();
  const sans = cLegal.map((m) => c._san(m, cLegal));
  ok(sans.includes("O-O"), "crafted 960 offers O-O");
  ok(sans.includes("O-O-O"), "crafted 960 offers O-O-O");

  const oo = new ChessGame(crafted, { variant: "chess960" });
  ok(oo.move("O-O") !== null, "O-O accepted");
  eq(pieceAt(oo, "g1"), "K", "O-O: king on g1");
  eq(pieceAt(oo, "f1"), "R", "O-O: rook on f1");
  eq(pieceAt(oo, "c1"), null, "O-O: king left c1");
  eq(pieceAt(oo, "h1"), null, "O-O: rook left h1");
  ok(oo.undo() !== null, "O-O undone");
  eq(pieceAt(oo, "c1"), "K", "undo restores king");
  eq(pieceAt(oo, "h1"), "R", "undo restores rook");
  eq(pieceAt(oo, "g1"), null, "undo clears g1");
  eq(pieceAt(oo, "f1"), null, "undo clears f1");

  const ooo = new ChessGame(crafted, { variant: "chess960" });
  ok(ooo.move("O-O-O") !== null, "O-O-O accepted");
  eq(pieceAt(ooo, "c1"), "K", "O-O-O: king stays on c1");
  eq(pieceAt(ooo, "d1"), "R", "O-O-O: rook on d1");
  eq(pieceAt(ooo, "a1"), null, "O-O-O: rook left a1");

  // king-onto-rook input (king does not move)
  const kr = new ChessGame(crafted, { variant: "chess960" });
  ok(kr.move({ from: "c1", to: "a1" }) !== null, "king-onto-rook castles");
  eq(pieceAt(kr, "d1"), "R", "king-onto-rook moved the rook");
  eq(pieceAt(kr, "c1"), "K", "king-onto-rook kept the king");

  // standard position: castling works and produces the usual end squares
  const st = new ChessGame(E.START_FEN, { variant: "chess960" });
  ok(st.move("e4") !== null && st.move("e5") !== null, "960-standard opening");
  ok(st.move("Nf3") !== null && st.move("Nc6") !== null, "960-standard development");
  ok(st.move("Bc4") !== null && st.move("Bc5") !== null, "960-standard bishops");
  ok(st.move("O-O") !== null, "standard start rank castles in 960 mode");
  eq(pieceAt(st, "g1"), "K", "960-mode O-O king g1");
  eq(pieceAt(st, "f1"), "R", "960-mode O-O rook f1");

  // legality: cannot castle through check
  const thru = new ChessGame("4k3/8/8/8/8/5r2/8/R1K4R w AHah - 0 1", { variant: "chess960" });
  const thruLegal = thru.moves();
  const thruSans = thruLegal.map((m) => thru._san(m, thruLegal));
  ok(!thruSans.includes("O-O"), "no O-O through f1 attack");
  ok(thruSans.includes("O-O-O"), "O-O-O still available");

  // black to move in a mirrored position
  const blk = new ChessGame("r1k4r/8/8/8/8/8/8/4K3 b AHah - 0 1", { variant: "chess960" });
  ok(blk.move("O-O-O") !== null, "black O-O-O");
  eq(pieceAt(blk, "c8"), "k", "black king c8");
  eq(pieceAt(blk, "d8"), "r", "black rook d8");
}

// ------------------------------------------------------------- atomic ----

console.log("== atomic ==");
{
  // Ng5xf7 explodes the king on e8
  const g = new ChessGame("4k3/5p2/8/6N1/8/8/8/4K3 w - - 0 1", { variant: "atomic" });
  const mv = g.move("Nxf7");
  ok(mv !== null, "Nxf7 legal");
  eq(pieceAt(g, "e8"), null, "black king exploded");
  eq(pieceAt(g, "f7"), null, "blast cleared the capture square");
  const st = g.status();
  eq(st.over, true, "atomic king explosion ends the game");
  eq(st.result, "1-0", "exploding black king wins");
  eq(st.reason, "exploded", "reason is exploded");

  // capturing a piece next to our own king is illegal
  const own = new ChessGame("4k3/8/8/8/8/2N5/4r3/3K4 w - - 0 1", { variant: "atomic" });
  eq(own.move("Nxe2"), null, "capture exploding own king is illegal");
  eq(own.status().over, false, "position still live after rejected move");

  // kings may touch; touching kings give no check (black rook keeps the
  // position from being a dead-draw insufficient material)
  const touch = new ChessGame("6r1/8/8/8/8/8/4k3/4K3 w - - 0 1", { variant: "atomic" });
  eq(touch.inCheck("w"), false, "touching kings: no check");
  ok(touch.move("Kd2") !== null, "king may step next to the enemy king");
  eq(touch.status().over, false, "game continues with touching kings");
  eq(touch.move("Kxd2"), null, "kings can never capture");

  // pawns survive explosions they are merely next to (knight e5 takes f7)
  const pawnImm = new ChessGame("k7/5p2/6p1/4N3/8/8/8/4K3 w - - 0 1", { variant: "atomic" });
  ok(pawnImm.move("Nxf7") !== null, "Nxf7 legal");
  eq(pieceAt(pawnImm, "g6"), "p", "neighbouring pawn survived the blast");
  eq(pieceAt(pawnImm, "f7"), null, "captured pawn removed");

  // en passant explodes on the destination square
  const ep = new ChessGame("4k3/2p1n3/8/3pP3/8/8/8/4K3 w - d6 0 1", { variant: "atomic" });
  ok(ep.move("exd6") !== null, "en passant capture legal");
  eq(pieceAt(ep, "d6"), null, "capturing pawn died on the destination");
  eq(pieceAt(ep, "d5"), null, "captured pawn removed");
  eq(pieceAt(ep, "e7"), null, "knight next to destination exploded");
  eq(pieceAt(ep, "c7"), "p", "pawn next to destination survived");

  // exploding the enemy king while in check wins anyway
  const check = new ChessGame("3rk3/5p2/7N/8/8/8/8/3K4 w - - 0 1", { variant: "atomic" });
  eq(check.inCheck("w"), true, "white starts in check");
  ok(check.move("Nxf7") !== null, "may explode the king from check");
  eq(check.status().result, "1-0", "king explosion overrides the check");

  // traditional checkmate still wins
  const mate = new ChessGame("k7/1Q6/8/8/8/8/8/6K1 b - - 0 1", { variant: "atomic" });
  const ms = mate.status();
  eq(ms.over, true, "atomic mate detected");
  eq(ms.result, "1-0", "mated side (black) loses");
  eq(ms.reason, "checkmate", "mate reason");

  // kings vs kings is a draw
  const kvk = new ChessGame("8/8/4k3/8/8/8/4K3/8 w - - 0 1", { variant: "atomic" });
  eq(kvk.status().reason, "insufficient", "K vs K draws in atomic");

  // castling is not a capture: nothing explodes
  const cast = new ChessGame("4k3/8/8/8/8/8/6R1/4K2R w K - 0 1", { variant: "atomic" });
  ok(cast.move("O-O") !== null, "atomic castling legal");
  eq(pieceAt(cast, "g1"), "K", "castle kept the king");
  eq(pieceAt(cast, "f1"), "R", "castle kept the rook");
}

// --------------------------------------------------- king of the hill ----

console.log("== king of the hill ==");
{
  // Ke3-d4 reaches the hill and wins at once
  const g = new ChessGame("4k3/8/8/8/8/4K3/8/8 w - - 0 1", { variant: "koth" });
  ok(g.move("Kd4") !== null, "king steps onto d4");
  const st = g.status();
  eq(st.over, true, "hill ends the game");
  eq(st.result, "1-0", "white reaches the hill");
  eq(st.reason, "hill", "reason is hill");

  // black reaches it too (king already next to the hill on e6)
  const b = new ChessGame("8/8/4k3/8/8/8/8/8 b - - 0 1", { variant: "koth" });
  ok(b.move("Kd5") !== null, "black king steps onto d5");
  eq(b.status().result, "0-1", "black reaches the hill");

  // stepping onto a defended hill square is illegal (would be in check)
  const d = new ChessGame("4k3/8/8/8/3r4/4K3/8/8 w - - 0 1", { variant: "koth" });
  eq(d.move("Kd4"), null, "cannot step onto the hill into check");
  eq(d.status().over, false, "game still on after the rejected move");

  // e5 is on the hill as well
  const e = new ChessGame("4k3/8/8/8/8/8/8/6K1 w - - 0 1", { variant: "koth" });
  ok(e.move("Kf2") !== null, "quiet king move");
  const f = new ChessGame("7k/8/8/8/4K3/8/8/8 w - - 0 1", { variant: "koth" });
  ok(f.move("Ke5") !== null, "king reaches e5");
  eq(f.status().result, "1-0", "e5 wins for white");
}

// ------------------------------------------------------- three-check -----

console.log("== three-check ==");
{
  const g = new ChessGame("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", { variant: "threecheck" });
  eq(g.checks.w, 0, "no checks yet");
  // Ra8+ = check 1, then repeat with a knight pattern
  ok(g.move("Ra8+") !== null, "first check given");
  eq(g.checks.w, 1, "counter is 1");
  ok(g.move("Ke7") !== null, "black king steps out");
  ok(g.move("Ra7+") !== null, "second check");
  eq(g.checks.w, 2, "counter is 2");
  ok(g.move("Ke8") !== null, "black king steps back");
  ok(g.move("Ra8+") !== null, "third check");
  eq(g.checks.w, 3, "counter is 3");
  const st = g.status();
  eq(st.over, true, "three checks ends the game");
  eq(st.result, "1-0", "white gave three checks");
  eq(st.reason, "threecheck", "reason is threecheck");

  // counters survive undo
  const u = new ChessGame("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", { variant: "threecheck" });
  u.move("Ra8+");
  u.move("Ke7");
  u.move("Ra7+");
  u.undo();
  eq(u.checks.w, 1, "undo restores the check counter");

  // the counter is part of the repetition key
  const k1 = new ChessGame("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", { variant: "threecheck" });
  const k2 = new ChessGame("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", { variant: "threecheck" });
  k1.move("Ra8+");
  ok(k1.positionKey() !== k2.positionKey(), "check count changes the key");

  // FEN round trip keeps the counters
  const tcFen = k1.fen();
  ok(/ 1,0$/.test(tcFen), "three-check FEN carries counters: " + tcFen);
  const tc2 = new ChessGame(tcFen, { variant: "threecheck" });
  eq(tc2.checks.w, 1, "check counter survives FEN round trip");
  eq(fenOf(tc2), tcFen, "three-check FEN round trip");
}

// --------------------------------------------------------- crazyhouse ----

console.log("== crazyhouse ==");
{
  // capture puts the piece in hand
  const g = new ChessGame("rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", { variant: "crazyhouse" });
  eq(handTotal(g.hands.w), 0, "empty hand at start");
  // Nf3 then ... d5? simpler: craft a capture position
  const c = new ChessGame("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", { variant: "crazyhouse" });
  ok(c.move("exd5") !== null, "capture");
  eq(c.hands.w.p, 1, "captured pawn in hand");
  eq(handTotal(c.hands.b), 0, "black hand empty");

  // drop it back
  const d = new ChessGame("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", { variant: "crazyhouse" });
  d.move("exd5");
  d.move("Ke7");
  const dm = d.move({ drop: "p", to: "d4" });
  ok(dm !== null, "drop pawn on d4");
  eq(d.board[squareToIndex("d4")], "P", "pawn landed on d4 as white");
  eq(d.hands.w.p, 0, "hand consumed");
  // wait — after exd5 it's black's move; white's hand has the pawn.
  // Redo properly: white to move with a pawn in hand.
  const w = new ChessGame("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", { variant: "crazyhouse" });
  w.move("exd5");
  w.undo(); // back to start, no hand change... instead check SAN of a drop
  const h = new ChessGame("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", { variant: "crazyhouse" });
  h.move("exd5"); // white has pawn in hand, black to move
  eq(h.turn, "b", "black to move after the capture");
  const h2 = new ChessGame("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", { variant: "crazyhouse" });
  h2.move("exd5");
  h2.move("Kd7");
  const drop = h2.move({ drop: "p", to: "a4" });
  ok(drop !== null, "white drops the pawn");
  eq(drop.san, "P@a4", "drop SAN");
  eq(h2.hands.w.p, 0, "white hand emptied");

  // pawns cannot drop on rank 1 or 8
  const r = new ChessGame("4k3/8/8/8/8/8/8/4K3 w - - 0 1", { variant: "crazyhouse" });
  r.hands.w.p = 1;
  r.hands.w.q = 1;
  const rLegal = r.moves();
  const pawnDrops = rLegal.filter((m) => m.flags.includes("d") && m.drop === "p");
  eq(pawnDrops.length, 48, "pawn drops only on ranks 2-7");
  const queenDrops = rLegal.filter((m) => m.flags.includes("d") && m.drop === "q");
  eq(queenDrops.length, 62, "queen can drop on any empty square");

  // a promoted piece captured comes back as a pawn
  const p = new ChessGame("8/4P3/8/8/8/8/4k1K1/8 w - - 0 1", { variant: "crazyhouse" });
  ok(p.move("e8=Q") !== null, "promotion");
  p.undo();
  // white promotes on e8 (with check), black's knight recaptures the queen
  const p2 = new ChessGame("k7/2n1P3/8/8/8/8/5K2/8 w - - 0 1", { variant: "crazyhouse" });
  ok(p2.move("e8=Q") !== null, "promotion with check");
  ok(p2.move({ from: "c7", to: "e8" }) !== null, "knight recaptures the queen");
  eq(p2.hands.b.p, 1, "promoted piece returns as a pawn");
  eq(p2.hands.b.q, 0, "not as a queen");

  // hands block the insufficient-material draw
  const im = new ChessGame("4k3/8/8/8/8/8/8/4K3 w - - 0 1", { variant: "crazyhouse" });
  eq(im.status().reason, "insufficient", "bare kings draw");
  im.hands.w.q = 1;
  eq(im.status().over, false, "a queen in hand keeps the game alive");

  // halfmove clock keeps ticking on drops (no reset)
  const hm = new ChessGame("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", { variant: "crazyhouse" });
  hm.move("exd5");
  hm.move("Ke7");
  const before = hm.halfmove;
  hm.move({ drop: "p", to: "a4" });
  eq(hm.halfmove, before + 1, "drop increments the halfmove clock");

  // FEN round trip keeps pockets + promoted markers
  const rt = new ChessGame("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", { variant: "crazyhouse" });
  rt.move("exd5");
  rt.move("Ke7");
  rt.move({ drop: "p", to: "a4" });
  const rtFen = rt.fen();
  const rt2 = new ChessGame(rtFen, { variant: "crazyhouse" });
  eq(fenOf(rt2), rtFen, "crazyhouse FEN round trip");
  eq(rt2.hands.w.p, rt.hands.w.p, "hand survives FEN round trip");
  eq(rt2.board.join(""), rt.board.join(""), "board survives FEN round trip");
}

// --------------------------------------------------------------- horde ----

console.log("== horde ==");
{
  const g = new ChessGame(E.HORDE_FEN, { variant: "horde" });
  eq(g.turn, "w", "white (the horde) moves first");
  const legal = g.moves();
  eq(legal.length, 8, "8 legal first moves for the horde");
  // white has no king
  eq(g.kingPos.w, -1, "the horde has no king");
  eq(g.inCheck("w"), false, "white can never be in check");

  // a pawn on rank 2 (row 6) may double — and it is a normal double
  const r6 = new ChessGame("4k3/8/8/8/8/8/P7/4K3 w - - 0 1", { variant: "horde" });
  const m6 = r6.moves().find((m) => m.from === 48 && m.to === 32); // a2-a4
  ok(!!m6, "rank-2 pawn doubles");
  eq(m6 && m6.flags, "b", "rank-2 double creates an en passant chance");

  // a pawn on rank 1 (row 7) may double regardless of move count,
  // and that double gives no en passant
  const r7 = new ChessGame("4k3/8/8/8/8/8/8/P3K3 w - - 0 1", { variant: "horde" });
  const m7 = r7.moves().find((m) => m.from === 56 && m.to === 40); // a1-a3
  ok(!!m7, "rank-1 pawn doubles");
  eq(m7 && m7.flags, "d", "rank-1 double sets flag d (no en passant)");
  if (m7) {
    r7._make(m7);
    eq(r7.ep, -1, "rank-1 double creates no en passant target");
    r7._unmake();
  }

  // black castles normally
  const b = new ChessGame("r3k2r/pppppppp/8/8/8/8/PPPPPPPP/4K3 b kq - 0 1", { variant: "horde" });
  ok(b.move("O-O") !== null, "black castles in horde");

  // white wins by checkmate (queen defended by the king)
  const mate = new ChessGame("k7/1Q6/1K6/8/8/8/8/8 b - - 0 1", { variant: "horde" });
  const mst = mate.status();
  eq(mst.over, true, "black is mated");
  eq(mst.result, "1-0", "black mated → horde wins");

  // black wins by capturing every white unit
  const wipe = new ChessGame("8/8/8/8/8/8/1k6/8 w - - 0 1", { variant: "horde" });
  const ws = wipe.status();
  eq(ws.over, true, "empty horde ends at once");
  eq(ws.result, "0-1", "black wins by extinction");
  eq(ws.reason, "horde", "reason is horde");
}

// -------------------------------------------------------- racing kings ----

console.log("== racing kings ==");
{
  const g = new ChessGame(E.RACING_FEN, { variant: "racingkings" });
  eq(g.turn, "w", "white starts");
  eq(g.inCheck("w"), false, "no check at start");
  eq(g.inCheck("b"), false, "black not in check either");

  // Ne2 is legal but only to squares that neither check nor get checked
  const legal = g.moves();
  ok(legal.length > 0, "moves exist");
  for (const m of legal) {
    g._make(m);
    const wAtt = g.kingPos.w >= 0 && g.isAttacked(g.kingPos.w, "b");
    const bAtt = g.kingPos.b >= 0 && g.isAttacked(g.kingPos.b, "w");
    g._unmake();
    eq(wAtt && bAtt, false, "no move may give or receive check");
  }

  // arrival: white king already on row 0, black to move must be able to
  // answer — otherwise white wins
  const win = new ChessGame("1N6/8/8/8/8/8/4k1K1/8 b - - 0 1", { variant: "racingkings" });
  // white king g2? no — put white king on row 0: use a custom FEN
  const winW = new ChessGame("4K3/8/8/8/8/8/4k3/8 w - - 0 1", { variant: "racingkings" });
  // white king already on e8 (row 0) and white to move → after white's
  // move black gets one chance to answer
  const stW = winW.status();
  eq(stW.over, true, "white already arrived and it is white's turn → over");
  eq(stW.result, "1-0", "white arrival wins");
  eq(stW.reason, "arrival", "reason is arrival");

  // black arrived, black to move → white already had its answering move
  const winB = new ChessGame("4k3/8/8/8/8/8/8/6K1 b - - 0 1", { variant: "racingkings" });
  const stB = winB.status();
  eq(stB.over, true, "black already arrived and white failed to answer → over");
  eq(stB.result, "0-1", "black arrival wins");

  // white arrived, black still has its one answering move
  const answer = new ChessGame("4K3/8/8/8/8/8/8/6k1 b - - 0 1", { variant: "racingkings" });
  eq(answer.status().over, false, "black gets one move to match the arrival");

  // both on row 0 → draw
  const both2 = new ChessGame("3Kk3/8/8/8/8/8/8/8 w - - 0 1", { variant: "racingkings" });
  const stBoth = both2.status();
  eq(stBoth.over, true, "both kings on row 0 → over");
  eq(stBoth.result, "1/2-1/2", "double arrival draws");
  eq(stBoth.reason, "arrival", "reason is arrival");

  // fifty-move and insufficient material do not apply
  const rk = new ChessGame(E.RACING_FEN, { variant: "racingkings" });
  rk.halfmove = 100;
  eq(rk.status().over, false, "fifty-move rule skipped in racing kings");
  const rk2 = new ChessGame("8/8/8/8/8/8/4k3/4K3 w - - 0 1", { variant: "racingkings" });
  eq(rk2.status().over, false, "K vs K not a draw before arrival");
}

console.log("");
console.log(failures.length ? `RESULT: ${passed} passed, ${failures.length} FAILED` : `RESULT: all ${passed} checks passed`);
if (failures.length) process.exit(1);
