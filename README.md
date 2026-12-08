# Chess

A 2D chess game with a Chess.com-style interface and FIDE-accurate rules.
Plain HTML/CSS/JS — no build step, no framework.

Open the **lobby** (`index.html`), pick a mode, and the game opens in
`game.html`.

## Features

### Lobby

The landing page is a Chess.com-style lobby:

- **Reverse-tilted control rail** with a chessboard-grid watermark and a green
  seam, plus a **floating nav stack anchored to the lower-left edge** of the
  window — Play Online, Play Computer, Analyze Board, Piece Workshop, Custom
  Match, My Matches, Settings. Buttons slide out from behind the divider on
  load and float on hover. (The dead *Puzzles / Tournaments / Lessons* tabs
  and their *Coming soon* entries are gone.)
- **Top bar** — brand logo, an **Events** button (visible only when events
  are posted) and a HUD with the player card and Blitz/Rapid rating chips.
- **Events** — drop files into `Events/`: every `<name>.PNG` pairs with a
  `<name>.json` sidecar (same basename; a plain `<name>.txt` still works).
  The JSON carries display attributes — `title`, `text`, `kicker`, `date`,
  `reward` (a crown amount, or `{ crowns, board, pieces }` — the CTA
  always plays a pack-opening cutscene and grants while `limit` allows;
  `limit` defaults to 1 claim),
  `cta`, `link`, `image` — and **any extra keys you add are preserved and
  listed automatically** in the reader (e.g. `prize_pool`), so new fields
  need no code changes. **Static hosting:** GitHub Pages cannot list
  folders, so the lobby falls back to the committed `Events/index.json`
  manifest — the dev server refreshes it automatically, or run
  `node tools/events.mjs` before you push (`.nojekyll` keeps Jekyll out of
  the way). `link` sends the stage button straight to a page,
  `image` covers picture-less events, and the first line of `text` becomes
  the stage sub-line. No manifest — `tools/serve.mjs` returns a JSON
  directory listing, and the section hides itself when the folder is empty.
- **Dynamic preview stage** — the idle stage is the **events feed**: it
  scrolls through the posted events (picture, title and the first line of
  the text) every few seconds and shows **NO EVENT YET** while the folder is
  empty. Hovering a rail button swaps in that mode's preview; leaving the
  rail returns to the feed. Painted with the player's chosen board asset
  and **real piece sprites** (not font glyphs).
- **Profile sheet** — username, ratings and the **match history
  archive**: every game is saved with its moves, classifications and evals,
  and can be re-opened for analysis or deleted to free space.
- **Settings sheet** — board/piece grids plus all switches (theme, sound,
  animation, coordinates, hints, real-time analysis).
- **Event Shop** — a crown economy over the cosmetics: rated games bank
  crowns (**15** for a win, **20** when you upset a stronger opponent, **6**
  for a draw, **2** for turning up). It sells six name flairs (equipped
  titles show under your name in the HUD) plus **every board (150 crowns)
  and piece set (120 crowns)** — everything except the classic defaults
  (the Brown board; the Neo and classic piece sets). Locked themes are
  greyed out in Settings until bought, and whatever you already have
  equipped is grandfathered in.
- **Mobile** — the tilted rail is desktop-only decoration (on phones it
  only left a stray fragment under the header, now removed), the preview
  board keeps its tilt, and board / type / nav sizes scale fluidly with the
  viewport at the 940px and 560px breakpoints.

### Rules engine

- **Accurate rules** — full legal move generation (pins, checks, en passant,
  castling, promotion), SAN generation/parsing, FEN, checkmate, stalemate,
  insufficient material, threefold repetition and the 50-move rule. Verified
  against published perft counts (Kiwipete, CPW/TalkChess positions) with
  `tests/rules.test.mjs` — **331 checks, all passing**.
- **8 variants** (`assets/chess.js`), covered by `tests/variants.test.mjs` —
  **182 checks, all passing**:

  | Variant | Twist |
  | --- | --- |
  | Standard | FIDE rules |
  | Chess960 | random back ranks, castling king→g1/c1, rook→f1/d1 |
  | Atomic | captures explode the capturer and all surrounding non-pawns |
  | King of the Hill | king reaching d4/e4/d5/e5 wins immediately |
  | Three-Check | give three checks to win; counters shown in the status |
  | Crazyhouse | captured pieces go to your hand and can be dropped back |
  | Horde | white's 36-pawn army vs. black's full army |
  | Racing Kings | race to the first rank; no checks given or received |

  Variant and analysis options are set in **both** the New Game modal and the
  online room-creation dialog.

- **Piece Workshop** — a Construction Lobby for custom pieces: a top registry
  bar of saved pieces (icon, name, auto-calculated point value), a central
  inspection viewport with pointer-tracking 3D tilt, an info card with the full
  valuation breakdown, and a bottom-right **+ NEW PIECE** anchor. Creation is
  two-stage: **Stage 1** uploads a transparent PNG/SVG sprite (oversized icons
  are auto-scaled to ≤256 px, aspect preserved), sets the name and royalty flag
  (point value stays locked to *Auto-Calculated*); **Stage 2** is a board
  workspace with a **Scratch-style script editor**: colored *hat* blocks for
  each trigger (`On move`, `Capture`, `Turn start`, `Turn end`, `Destroyed`),
  a palette grouped into Movement / Special / Trigger effects / Conditions, and
  pointer drag & drop with a floating ghost and insertion indicator — click to
  append, drag a block out of the script to delete. Every block carries a
  funnel button opening a **`when` filter** (`has_moved`, tag, region,
  `in_check`) so it only runs in certain states. Live overlays show blue
  destinations, red captures, yellow jump arcs and purple AOE zones.
  - **Test arena** — the same board doubles as a sandbox: switch to *Test
    arena* and the piece is a real playable piece (tap to select, tap to move,
    engine-legal moves only), with a spawn tray (standard pieces + this piece),
    side toggle, eraser, swap-turn, clear and reset. Script edits rebuild the
    arena in place, preserving the arrangement.
  - **Valuation engine** (`assets/pieces.js`) computes the point value from
    timeline complexity exactly per spec §4 — `Base (1) + Mobility + Actions −
    Conditions`. Manual point input is not possible.
  - **3-pass security check** for received pieces: vector bounds (±7), point
    recalculation (rejects tampering), and icon sanitisation.
  - Pieces persist in `localStorage` with quota-safe pruning; imported bundles
    carry an **[Imported]** tag.
  - **Share codes** — the *Share* button copies a portable `PCS-XXXX-XXXX-…`
    Base64 code for the selected piece; *IMPORT CODE* decodes it, runs the
    3-pass security check (bounds, point recalculation, icon sanitisation) and
    saves it as a fresh local copy. Format and schema:
    `docs/block-engine.md`.

### Game modes

- **Computer** — Stockfish 19 Lite (single-threaded WASM) in a Web Worker,
  8 difficulty levels (skill level + think time). A built-in alpha-beta search
  with variant-aware evaluation is the fallback if the worker cannot start.
  Non-Stockfish variants (Atomic, KOTH, Three-Check, Crazyhouse, Horde, Racing
  Kings) are routed to that fallback so their rules are never mis-evaluated.
- **Two Players** — local hot-seat on one device.
- **Online** — PeerJS rooms. The host is authoritative: it validates moves and
  broadcasts full game state, so extra connections can watch as spectators.
  Share the invite link (`?join=CODE`) or the room code. Chat, draw offers,
  resign, takeback, rematch (colours swap) and variant sync are supported.
- **Custom matches (online)** — *Custom Match* picks the time control, then
  **both armies are assembled after the opponent joins**: each player gets a
  popup showing **their own half** of the board (their colour's orientation,
  king's square locked) with a pool of standard + Workshop pieces along the
  bottom. Dragging from the pool **replaces exactly one square** — square to
  square swaps, dropping back into the pool clears it, there is **no
  replace-all** step. When both players press **Ready** the host validates
  both halves, merges them into the start FEN (castling rights only where
  the king and rooks are still home) and starts the match. Cached bundles
  rebuild from the piece-id list without re-downloading (spec §6 phase 1);
  local matches open the same popup with the **whole board**, so both
  players arrange their armies on one screen (kings locked, colour follows
  the row a piece lands on).

### Ratings

Every finished **computer** or **online** game updates a per-pool rating
(bullet / blitz / rapid — the pool follows the time control) using the house
averaging rules:

| Result | Opponent | Change |
| --- | --- | --- |
| Win | lower-rated | flat **+10** (no averaging) |
| Win | higher-rated | **average** of both, then **+10** |
| Loss | higher-rated | flat **−10** |
| Loss | lower-rated | **average** of both, then **−10** |
| Draw | either | **average** |

- Wins also earn **achievement bonuses**: **+5** delivered checkmate, **+5**
  clean sheet (your opponent captured none of your material), **+3** quick
  strike (decided within 20 moves).
- The computer carries fixed ratings per level (880 → 2140); online
  opponents exchange their rating map over the PeerJS handshake; local
  hot-seat, spectators and unlimited clocks are unrated. The **base rating
  is 0** and it never drops below 0.
- Every rated game also banks **crowns** for the Event Shop: 15 for a win
  (20 for an upset), 6 for a draw, 2 for a loss — shown next to the rating
  change in the game-over dialog.
- The game-over dialog shows the exact change
  (`Bullet 1420 → 1410 (-10)`), and the result is stored with the match
  record. Rules live in `Profile.computeRating()` /
  `tests/profile.test.mjs`.

### Interface

- Player cards with clocks and captured material, move list with
  click-to-review, last-move/check highlights, legal-move dots, drag & drop
  *and* click-to-move, promotion chooser, board flip, draw/takeback/resign,
  chat, game-over dialog with rematch.
- **Clocks** — 1|0, 3|2, 5|0, 10|0, 15|10, 30|0 and unlimited, with increment,
  low-time warning and flag fall. Online: only the host runs the clock and
  guests display what it broadcasts.
- **Move animation** — pieces glide along the `left`/`top` transition curve
  (`board-anim`); disable via the animation switch for instant moves.
- **Themes** — 37 boards and 40 piece sets from
  [chess.com-boards-and-pieces](https://github.com/GiorgioMegrelli/chess.com-boards-and-pieces),
  plus light/dark UI, coordinates and legal-move hints, all persisted in
  `localStorage`.
- **Sound** — synthesized with the Web Audio API (move, capture, check,
  castle, promotion, flag, win/lose), no audio files.

### Analysis

- **Post-match analysis is the default flow.** Real-time analysis exists as an
  option but ships **off** (`analyze: false`); when it is off, takeback and
  undo stay available.
- After the game, **Analyze game** runs the engine over every position and
  classifies each move — book, brilliant, great, best, excellent, good,
  **missed** (a winning move existed and the player chose another), inaccuracy,
  mistake, blunder — and the result is saved with the match.
- **Suggested-move arrow** — on a miss/inaccuracy/mistake/blunder ply the board
  draws the engine's recommended move (orange arrow, white halo + dark edge so
  it reads on both square colors), anchored to the board's flip orientation.
- **Eval bar** — follows the position being inspected; per-ply scores are
  stored so a finished game replays its own bar without re-running the engine.
  Positions not yet analysed show a dimmed *pending* state rather than a stale
  number.
- **Floating move navigation** — a rewind/step pill over the board
  (`« ‹ ply › »`, plus keyboard arrows) so reviewing never requires scrolling
  the move list.
- **Per-piece badge** — the classification for the displayed move appears as a
  round chip centred on the grid intersection at the top-right of the
  destination square (clamped on edge squares so it never leaves the board).
- The analyzer runs on its **own** Stockfish worker (MultiPV 2, skill 20) so it
  never competes with the playing engine; `createAnalyzer()` falls back to a
  full root-move search for non-Stockfish variants.

## Running

The Stockfish engine is WebAssembly, so the game must be served over HTTP
(opening the HTML via `file://` blocks Web Workers — the built-in fallback
engine kicks in there instead):

```bash
node tools/serve.mjs          # http://localhost:8080
node tools/serve.mjs 3000     # custom port
```

The server sets the correct MIME types, notably `application/wasm`, without
which Chrome refuses to compile the module.

> `python`/`git` are not required — only Node (any recent version).

Deep links: `game.html?mode=ai|local|online`, `?tc=3+2`, `?join=CODE`,
`?review=<id>|last`.

## Tests

```bash
node tests/rules.test.mjs     # 331 checks — FIDE rules, perft, SAN/FEN
node tests/variants.test.mjs  # 182 checks — the 7 non-standard variants
node tests/pieces.test.mjs    #  93 checks — custom piece valuation + security
```

`rules.test.mjs` runs perft against published node counts, SAN
generation/parsing, FEN round-trips, castling/en-passant/promotion edge cases,
draw detection, undo consistency and PGN replay. Standard-chess FEN output is
byte-identical to plain FEN (the extra variant fields only appear for variant
states).

## Project layout

```
index.html            lobby (landing page: rail, stage, HUD, profile, settings)
game.html             the game (board, sidebar, modals, replay bar, badge layer)
construction.html     Piece Workshop (construction lobby + two-stage editor)
assets/
  chess.js            rules engine + 8 variants + block/trigger engine
  pieces.js           custom piece model, valuation engine, security checks
  construction.js     workshop controller (registry, Scratch editor, arena)
  construction.css    workshop + script editor + arena layout
  style.css           Chess.com-inspired layout, dark/light themes
  lobby.css           lobby layout (rail, stage, HUD, sheets, dock)
  themes.js           board & piece-set catalog
  sound.js            WebAudio sound effects
  ai.js               Stockfish worker + fallback + createAnalyzer()
  analyze.js          move classification, book, eval/orchestration
  net.js              PeerJS rooms (host-authoritative broadcast)
  ui.js               board rendering, input, highlights, promotion, drops
  app.js              game controller (modes, clocks, analysis, archive…)
  lobby.js            lobby controller (menus, stage previews, sheets)
  archive.js          match history store (localStorage, quota-safe)
  profile.js          player profile: ratings, record, friends
boards/               37 board images (1600×1600 PNG)
pieces/               40 piece sets × 12 pieces
vendor/stockfish/     Stockfish 19 Lite (WASM) + license
docs/                 design notes (custom pieces spec, block engine reference)
tools/
  serve.mjs           static server (+ JSON directory listings)
  fetch-assets.mjs    one-off downloader for boards/pieces
  default-config.json readable names for the theme catalog
tests/
  rules.test.mjs      FIDE rules suite (331 checks)
  variants.test.mjs   variant suite (182 checks)
  pieces.test.mjs     custom piece suite (93 checks)
  custom.test.mjs     block/trigger engine suite (124 checks)
  bundle.test.mjs     P2P bundle manifest suite (39 checks)
  profile.test.mjs    house rating rules (36 checks)
```

## Credits

- Boards & pieces: [GiorgioMegrelli/chess.com-boards-and-pieces](https://github.com/GiorgioMegrelli/chess.com-boards-and-pieces)
- Engine: [Stockfish 19 Lite](https://stockfishchess.org/) — GPLv3 (see
  `vendor/stockfish/LICENSE.txt`)
- Networking: [PeerJS](https://peerjs.com/) · icons: [Lucide](https://lucide.dev)
