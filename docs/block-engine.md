# Block & Trigger Engine — Implementation Reference

Normative reference for the Scratch-style construction editor
(`construction.html` → `assets/construction.js`), the rules engine
(`assets/chess.js`), the valuation model (`assets/pieces.js`) and the P2P
bundle format (`assets/bundle.js`). Companion to `custom-pieces-spec.md`.

---

## 1. Piece JSON schema

A custom piece is one JSON object. Everything not listed here is stripped by
`Pieces.normalize()` — unknown block types, unknown triggers and unknown
`when` keys never reach the engine.

```jsonc
{
  "id": "p_mbxylv9oz1ux",        // local uid, regenerated on import
  "name": "Paladin",              // 1..40 chars
  "royalty": false,               // true ⇒ the piece is a King (check/mate)
  "icon": "data:image/png;base64,…",  // PNG/SVG data URL, ≤256×256 after auto-scale
  "created": 1796568673319,       // epoch ms
  "author": "",                   // 0..40 chars
  "imported": false,              // set by the receiver, never shared
  "value": 7.5,                   // claim embedded in a share code (see §5)

  "timeline": [                   // movement: ON_SELECT_MOVE, evaluated top→bottom
    { "type": "step_ortho", "params": { "dirs": 4, "max_distance": 1 },
      "when": { /* optional per-block filter, see §2.4 */ } }
  ],

  "conditions": [                 // whole-piece gates (price: discounts)
    { "type": "cooldown", "params": { "turns": 2 } }
  ],

  "triggers": {                   // effect stacks; `on_select_move` IS the timeline
    "on_move_execute": [ /* effect blocks */ ],
    "on_capture":      [ /* effect blocks */ ],
    "on_turn_start":   [ /* effect blocks */ ],
    "on_turn_end":     [ /* effect blocks */ ],
    "on_destroyed":    [ /* effect blocks */ ]
  }
}
```

### JSON Schema (draft-07)

```json
{
  "$id": "https://mastchess.local/schemas/custom-piece.json",
  "type": "object",
  "required": ["name", "timeline"],
  "additionalProperties": false,
  "properties": {
    "id":       { "type": "string", "maxLength": 64 },
    "name":     { "type": "string", "minLength": 1, "maxLength": 40 },
    "royalty":  { "type": "boolean" },
    "icon":     { "type": "string", "pattern": "^data:image/(png|svg\\+xml|webp|jpeg);base64," },
    "created":  { "type": "integer", "minimum": 0 },
    "author":   { "type": "string", "maxLength": 40 },
    "imported": { "type": "boolean" },
    "value":    { "type": "number" },
    "timeline": {
      "type": "array", "maxItems": 32,
      "items": { "$ref": "#/definitions/block" }
    },
    "conditions": {
      "type": "array", "maxItems": 8,
      "items": {
        "type": "object", "required": ["type"], "additionalProperties": false,
        "properties": {
          "type":   { "enum": ["first_move", "cooldown", "target_value"] },
          "params": { "type": "object" }
        }
      }
    },
    "triggers": {
      "type": "object", "additionalProperties": false,
      "properties": {
        "on_move_execute": { "$ref": "#/definitions/effects" },
        "on_capture":      { "$ref": "#/definitions/effects" },
        "on_turn_start":   { "$ref": "#/definitions/effects" },
        "on_turn_end":     { "$ref": "#/definitions/effects" },
        "on_destroyed":    { "$ref": "#/definitions/effects" }
      }
    }
  },
  "definitions": {
    "block": {
      "type": "object", "required": ["type"], "additionalProperties": false,
      "properties": {
        "type": { "enum": ["step_ortho","step_diag","slide_ortho","slide_diag",
                           "knight","vector","jump","teleport","ranged","aoe",
                           "extra_turn","ranged_aoe","displace"] },
        "params": { "type": "object" },
        "when":   { "$ref": "#/definitions/when" }
      }
    },
    "effects": {
      "type": "array", "maxItems": 16,
      "items": {
        "type": "object", "required": ["type"], "additionalProperties": false,
        "properties": {
          "type":   { "enum": ["add_tag","remove_tag","spawn","transform"] },
          "params": { "type": "object" },
          "when":   { "$ref": "#/definitions/when" }
        }
      }
    },
    "when": {
      "type": "object", "additionalProperties": false,
      "properties": {
        "has_moved":      { "type": "boolean" },
        "in_check":       { "type": "boolean" },
        "tag":            { "type": "string", "maxLength": 32 },
        "region":         { "enum": ["home","enemy_territory","center",
                                     "back_rank","enemy_back_rank"] },
        "target_region":  { "enum": ["home","enemy_territory","center",
                                     "back_rank","enemy_back_rank"] }
      }
    }
  }
}
```

---

## 2. Block reference

### 2.0 Where each block belongs (tab routing)

Every action belongs to the script(s) where it can actually fire. The
editor's palette only offers the blocks for the open script, and drops into
the wrong script are refused.

| Block | Move | On move | Capture | Turn start | Turn end | Destroyed |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| `step_*`, `slide_*`, `knight`, `vector`, `jump`, `teleport` | ✓ | | | | | |
| `ranged` | ✓ | | ✓ | | | ✓ |
| `aoe` | ✓ | | ✓ | ✓ | ✓ | ✓ |
| `ranged_aoe` | ✓ | | ✓ | | | ✓ |
| `displace` | ✓ | | ✓ | | | ✓ |
| `extra_turn` | ✓ | | | | ✓ | |
| `add_tag`, `remove_tag`, `spawn`, `transform` | | ✓ | ✓ | ✓ | ✓ | ✓ |
| conditions (`first_move`, `cooldown`, `target_value`) | ✓ | | | | | |

Rules of thumb:

- **Move script** = *capabilities*: how the piece moves and fights, evaluated
  while generating its moves (plus the condition discounts).
- **Event scripts** = *what happens when*: effects fire at the moment the
  event occurs, applied from the acting square (the mover's square, or the
  death square for `on_destroyed`).
- In an event script the combat blocks apply their Move-script behaviour
  immediately:
  - `aoe` — freeze every **enemy** standing next to the acting square for
    `duration` plies (`0` = permanent). The `frozen` tag is honoured by the
    move generator for *all* pieces, standard or custom.
  - `ranged` — strike along the eight rays, capturing the first enemy on
    each line (any piece ends the line, exactly like the Move capability).
  - `ranged_aoe` — the ranged strike **and** the adjacent freeze.
  - `displace` — shove the piece `range` squares along `direction` aside to
    a clear square (or the `land` coordinate), carrying its tags/cooldown.
  - `extra_turn` (Turn end) — the piece that just moved keeps the turn;
    `on_turn_start` never fires because the turn never ended.
  - **Royalty is safe**: trigger strikes never capture a king (or a
    royalty-flagged custom piece), and never shove one.
- Effects may also target coordinates (`sq`) — see §2.2.1.

### 2.1 Movement blocks (`timeline`)

| `type` | Params | Price | Meaning |
|---|---|---|---|
| `step_ortho` | `dirs` (1–4, def 4), `max_distance` (1–7, def 1) | +0.5 / dir | Single-tile (or short) N/S/E/W steps |
| `step_diag` | `dirs` (1–4, def 4), `max_distance` (1–7, def 1) | +0.5 / dir | Diagonal steps |
| `slide_ortho` | `lines` (1–2, def 2), `max_distance` (1–7, def 8→7) | +1.5 / line | Rook-like rays, blocked by the first piece |
| `slide_diag` | `lines` (1–2, def 2), `max_distance` (1–7, def 8→7) | +1.5 / line | Bishop-like rays |
| `knight` | — | +1.5 | Knight L-deltas, always leaps |
| `vector` | `vectors`: `[[dx,dy], …]` (each ±7) | +0.5 / vector | Custom offsets; `dy` mirrored for Black |
| `jump` | `dist` (1–7, def 7), `all` (bool, def false), `leap_over_obstacles` | +1.5 | Leap `dist` along each ray ignoring blockers; sets the global pass-through flag so later slides also phase |
| `teleport` | — | +5.0 | Any empty square |
| `ranged` | — | +3.5 | Capture from the origin square (flag `R`); the piece does not move |
| `aoe` | — | +4.0 | Freeze every orthogonally adjacent enemy next turn |
| `ranged_aoe` | — | +4.5 | Ranged capture that also applies the AOE freeze |
| `extra_turn` | — | +6.0 | Move keeps the turn (flag `x`), turn hooks are skipped |
| `displace` | `direction` `[dx,dy]`, `distance` (1–7, def 1), `range` (1–7, def 1), `land` (optional coordinate) | +2.0 | Shove the captured/target piece `distance` squares along `direction` (mirrored for Black); `range` = gap it may strike across (flag `D`, `move.push`). With `land` filled the shoved piece is placed on that exact square instead (must be empty and on the board; no path requirement) |

Every movement block accepts the per-block `when` filter (§2.4). Blocks
**chain**: only the final frontier squares are legal destinations; a capture
ends its path; `jump` makes later slides pass blockers.

### 2.2 Effect blocks (`triggers.*`)

| `type` | Params | Price | Meaning |
|---|---|---|---|
| `add_tag` | `tag` (≤32 chars), `duration` (plies, `0` = permanent), `target` (`"self"` \| `"adjacent"` \| `"square"`), `sq` (coordinate, when `target` is `"square"`) | +1.0 | Attach a state tag; `adjacent` hits every occupied neighbouring square, `square` hits the named squares/offsets whether occupied or not |
| `remove_tag` | `tag`, `duration`, `target`, `sq` | +0.5 | Detach a state tag |
| `spawn` | `piece` (standard letter `p n b r q k` or custom id), `count` (1–8, def 1), `where` (`"adjacent"` \| `"square"` \| else = the square just vacated), `sq` (coordinate, when `where` is `"square"`) | +2.5 | Put new pieces on the board; named squares must be empty or nothing spawns |
| `transform` | `to` (standard letter or custom id) | +3.0 | Replace the piece in place (keeps square, updates king tracking) |

### 2.2.1 Coordinates (`sq`, `land`)

Placement fields accept a whitespace/`;`-separated list of tokens:

- **algebraic square** — `d4`, `h8` (absolute, case-insensitive);
- **offset** — `dx,dy` measured from the acting square, `dy` mirrored for
  Black exactly like Custom vector (`0,-1` = one square "forward"), each
  component within ±7.

Examples: `a5`, `0,1`, `d6 0,-1`. Invalid tokens are ignored by the engine;
the editor rejects them on entry. Placement (`spawn`, `land`) only uses
**empty, in-bounds** squares — a piece is never overwritten or pushed off
the board. Tags may be written to occupied or empty squares.

Effect blocks accept `when` too. Effects are recorded on the move's undo
frame and reversed newest-first on takeback.

### 2.3 Conditions (`conditions`)

| `type` | Params | Price | Meaning |
|---|---|---|---|
| `first_move` | — | −1.0 | The piece may only move once ever (`cmoved[sq]`) |
| `cooldown` | `turns` (min 2, def 2) | −1.5 | The piece rests `turns` plies between moves (`clock[sq]`) |
| `target_value` | `values`: `[1,3,5,9]` subset (empty = unrestricted) | −1.0 | Captures only against pieces of the listed worth |

### 2.4 Per-block filter (`when`)

```jsonc
"when": {
  "has_moved": true,          // only after the piece has moved once
  "tag": "blessed",           // only while this tag is active on the origin
  "region": "enemy_territory",// origin square must be inside the region
  "target_region": "center",  // each candidate destination must be inside it
  "in_check": true            // only while (or, if false, only while not) in check
}
```

Regions: `home`, `enemy_territory`, `center` (d4–d5… the middle 2×2),
`back_rank`, `enemy_back_rank` — always from the moving side's point of view.

---

## 3. Example — Paladin

A knight that charges in straight lines, shoves what it hits, and blesses the
square it conquered. JSON as stored in `localStorage` / the bundle payload:

```json
{
  "id": "p_paladin00001",
  "name": "Paladin",
  "royalty": false,
  "icon": "data:image/png;base64,iVBORw0KGgo…",
  "created": 1796568673319,
  "author": "Local author",
  "imported": false,

  "timeline": [
    { "type": "step_ortho", "params": { "dirs": 4, "max_distance": 1 } },
    { "type": "slide_ortho", "params": { "lines": 2, "max_distance": 2 },
      "when": { "region": "enemy_territory" } },
    { "type": "displace", "params": { "direction": [1, 0], "distance": 1 } }
  ],

  "conditions": [
    { "type": "cooldown", "params": { "turns": 2 } }
  ],

  "triggers": {
    "on_capture": [
      { "type": "add_tag",
        "params": { "tag": "blessed", "duration": 2, "target": "self" } }
    ],
    "on_turn_end": [
      { "type": "remove_tag",
        "params": { "tag": "blessed", "duration": 0, "target": "self" } }
    ]
  }
}
```

Valuation (`Pieces.breakdown()`):

```
Base cost                         1.0
Orthogonal step   4 dirs    ×0.5  2.0
Orthogonal slide  2 lines   ×1.5  3.0
Displace (push)                  2.0
Add tag (on capture)             1.0
Remove tag (turn end)            0.5
Turn cooldown (≥2 turns)        -1.5
                                ------
                                8.0 pts
```

Play pattern: step one square orthogonally; if standing in enemy territory,
charge up to two more squares along a rank/file; whatever it captures gets
shoved one square along the charge direction, the Paladin is tagged
`blessed` for two plies, and the tag clears at turn end. The cooldown makes
it a every-other-turn piece — the discount pays for part of the slide.

---

## 4. Execution loop (pseudo-code)

```
# ── move generation (ON_SELECT_MOVE) ────────────────────────────────────
function customDests(game, sq, color):
    def  = game.customByType[board[sq].upper()]
    if any condition blocks game: return []          # first_move / cooldown
    pass   = def contains "jump"                     # global phase flag
    ranged = def contains "ranged" | "ranged_aoe"
    frontier = {sq}

    for block in def.timeline:                       # CHAIN, top → bottom
        if not blockWhenActive(game, block, sq, color): continue
        next = {}
        for origin in frontier:
            for target in blockDests(game, origin, block, pass, color):
                if block.when.target_region and not inRegion(target_region, target):
                    continue
                move = buildMove(origin, target, block)
                if isCapture(target):
                    record move                     # capture ENDS the path
                    if ranged: move.flags += "R"     # strike from origin
                    if block == displace: move.flags += "D", move.push = {...}
                else:
                    next += target                   # quiet squares feed next block
        frontier = next
        if frontier empty: break

    if def contains "extra_turn": add flag "x" to every move
    filter out moves leaving own king in check (royalty pieces only)
    return moves


# ── trigger dispatch points (all inside ChessGame.move, before/after make) ──
function move(game, mv):
    undo = snapshot(board, cmoved, clock, tags, kings, …)
    undo.capturedSquare / undo.capturedPiece = …      # for ON_DESTROYED

    runTriggers(game, ON_MOVE_EXECUTE, mv, undo)      # mover's stack
    if mv.captured: runTriggers(game, ON_CAPTURE, mv, undo)

    make(mv)                                          # board update

    if mv.flags has "D" and mv.push: displace(mv.push) # record on undo.effects
    if mv.captured: runDestroyedTriggers(game, undo)   # victim's stack, square empty
    if mv.flags has "x":
        # extra turn: turn does NOT end → turn hooks skipped
    else:
        runTurnTriggers(game, undo, ended = mv.color, started = opposite)
        runTurnTriggers(game, undo, ended = null,    started = opposite)
    push undo onto game._history

function runTriggers(game, key, mv, undo):
    for sq on board where piece is custom and belongs to mover:
        for block in def.triggers[key]:
            if blockWhenActive(game, block, sq, color):
                runEffectBlock(game, block, sq, mv, undo.effects)

# ── effect application ─────────────────────────────────────────────────
runEffectBlock:
    add_tag    → targets = [sq] or adjacent occupied squares
                 record {k:"tag", sq, prev} on undo.effects
                 setTag(name, duration)               # 0 ⇒ permanent
    remove_tag → clearTag(name)
    transform  → record {k:"xf", sq, prev}; board[sq] = resolve(to)
    spawn      → spots = adjacent empties, else mv.from
                 for each spot (up to count): record {k:"sp", sq, prev}; board[sq] = piece

# ── undo (takeback) ────────────────────────────────────────────────────
_unmake(undo):
    for effect in reverse(undo.effects):              # newest first
        restore effect.prev (tags / board letter / spawned square)
    restore board, cmoved, clock, kings, halfmove, ep from the snapshot
```

Turn hooks use a synthetic move `{from:-1, to:-1, color, captured:null, flags:""}`;
`ON_DESTROYED` uses the same shape with the victim's colour and runs after the
capturing move has been applied, so its blocks see the final position.

---

## 5. Share codes (`PCS-…`)

Portable one-string export of a piece — the *Share* button in the Piece
Workshop copies it, *IMPORT CODE* reads it back.

```
encode:  JSON(piece) → UTF-8 → Base64 → URL-safe (- _ , no padding)
         → group into 4-char chunks → join with "-" → prefix "PCS-"
decode:  strip prefix (case-insensitive) and "-" → Base64 → JSON → validate
```

- Format: `PCS-XXXX-XXXX-…` — e.g. the spec's short form `PCS-9x2A-K7F1`.
  Long codes simply carry more groups (the icon data URL dominates length).
- Whitespace around the code is ignored; the `PCS-` prefix accepts any case.
- The payload embeds `value`, the claim computed by `Pieces.shareCode`.
  Decoding runs the **3-pass security check** (`Pieces.validate`):
  1. **Bounds** — every `vector` entry within ±7, every block type priced;
  2. **Point recalculation** — `value` must equal the locally recomputed
     total, otherwise the code is rejected as tampered;
  3. **Asset sanitisation** — icon must be a plain image data URL with no
     executable markup.
- A decoded piece is normalised, flagged `imported: true`, given a fresh
     local `id`, and saved through the quota-safe store.

API: `Pieces.shareCode(piece) → string`,
`Pieces.parseShareCode(code) → {ok, errors[], piece}`.
Covered by `tests/pieces.test.mjs` (share-code section).
