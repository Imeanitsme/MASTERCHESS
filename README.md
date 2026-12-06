# Chess

A 2D chess game with a Chess.com-style interface and FIDE-accurate rules.
Plain HTML/CSS/JS — no build step, no framework.

## Features

- **Accurate rules engine** — full legal move generation (pins, checks, en
  passant, castling, promotion), SAN generation/parsing, FEN, checkmate,
  stalemate, insufficient material, threefold repetition and the 50-move rule.
  Verified against published perft counts (Kiwipete, CPW/TalkChess positions)
  with `tests/rules.test.mjs` — **331 checks, all passing**.
- **Three game modes**
  - **Computer** — Stockfish 19 Lite (single-threaded WASM) running in a Web
    Worker, with 8 difficulty levels. A small built-in alpha-beta search is
    used as a fallback if the worker cannot start.
  - **Two Players** — local hot-seat play on one device.
  - **Online** — PeerJS rooms. The host is authoritative: it validates moves
    and broadcasts the full game state to every connection, so extra visitors
    can watch. Share the invite link (`?join=CODE`) or the room code.
- **Chess.com-style interface** — player cards with clocks and captured
  material, move list with click-to-review history, last-move/check
  highlights, legal-move dots, drag & drop *and* click-to-move, promotion
  chooser, board flip, draw/takeback/resign, chat, game-over dialog with
  rematch (colours swap).
- **Clocks** —1|0, 3|2, 5|0, 10|0, 15|10, 30|0 and unlimited, with increment,
  low-time warning and flag fall. In online play only the host runs the
  clock and guests display what it broadcasts.
- **Themes** —37 boards and40 piece sets taken from
  [chess.com-boards-and-pieces](https://github.com/GiorgioMegrelli/chess.com-boards-and-pieces),
  plus light/dark UI, move animation, coordinates and legal-move hints, all
  persisted in `localStorage`.
- **Sound** — synthesized with the Web Audio API (move, capture, check,
  castle, promotion, flag, win/lose), no audio files.

## Running

The Stockfish engine is WebAssembly, so the game must be served over HTTP
(opening `index.html` via `file://` blocks Web Workers — the built-in
fallback engine kicks in there instead):

```bash
node tools/serve.mjs          # http://localhost:8080
node tools/serve.mjs 3000     # custom port
```

The server sets the correct MIME types, notably `application/wasm`, without
which Chrome refuses to compile the module.

> `python`/`git` are not required — only Node (any recent version).

## Tests

```bash
node tests/rules.test.mjs
```

Runs perft against published node counts, SAN generation/parsing, FEN
round-trips, castling/en-passant/promotion edge cases, draw detection, undo
consistency and PGN replay.

## Project layout

```
index.html            page structure (board, sidebar, modals)
assets/
  chess.js            rules engine (browser global + CommonJS)
  style.css           Chess.com-inspired layout, dark/light themes
  themes.js           board & piece-set catalog
  sound.js            WebAudio sound effects
  ai.js               Stockfish worker + alpha-beta fallback
  net.js              PeerJS rooms (host-authoritative broadcast)
  ui.js               board rendering, input, highlights, promotion
  app.js              game controller (modes, clocks, move list, chat…)
boards/               37 board images (1600×1600 PNG)
pieces/               40 piece sets × 12 pieces
vendor/stockfish/     Stockfish19 Lite (WASM) + license
tools/
  serve.mjs           static server
  fetch-assets.mjs    one-off downloader for boards/pieces
  default-config.json readable names for the theme catalog
tests/rules.test.mjs  engine test suite
```

## Credits

- Boards & pieces: [GiorgioMegrelli/chess.com-boards-and-pieces](https://github.com/GiorgioMegrelli/chess.com-boards-and-pieces)
- Engine: [Stockfish19 Lite](https://stockfishchess.org/) — GPLv3 (see
  `vendor/stockfish/LICENSE.txt`)
- Networking: [PeerJS](https://peerjs.com/) · icons: [Lucide](https://lucide.dev)
