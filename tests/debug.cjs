const { ChessGame, squareName } = require("../assets/chess.js");

// 1. Position 3: what moves does the engine find?
const g1 = new ChessGame("8/2p5/3p4/KP5r/1R3p1k/8/6P1/8 w - - 0 1");
console.log("pos3 moves:", g1.moves().map(m => m.piece + squareName(m.from) + squareName(m.to) + (m.captured ? "x" : "")).join(", "));

// 2. Ruy Lopez position
const g2 = new ChessGame();
for (const s of ["e4","e5","Nf3","Nc6","Bb5"]) g2.move(s);
console.log("ruy fen:", g2.fen());
console.log("want:      r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 3 4");

// 3. promotion position
const g3 = new ChessGame("8/P7/8/8/8/8/8/k1K5 w - - 0 1");
console.log("promo san:", g3.move({from:"a7",to:"a8",promotion:"q"}).san);

// 4. halfmove test position — is white in check?
const g4 = new ChessGame("8/8/4k3/8/8/4K3/8/R3r3 w - - 99 60");
console.log("in check?", g4.inCheck("w"), "| legal moves:", g4.moves().map(m=>m.piece+squareName(m.from)+squareName(m.to)).join(","));

// 5. mate-on-100th test position
const g5 = new ChessGame("8/8/8/8/8/8/R6k/K7 w - - 99 60");
console.log("g5 legal:", g5.moves().map(m=>m.piece+squareName(m.from)+squareName(m.to)).join(","));
