# Custom Piece Construction & Sync System — Feature Specification

Source: user-provided GDD. Constants below are normative (used by tests).

## 1. Core Architecture & Global Rules

### Overview
Piece Construction Mode + Custom Gamemode Integration let players design, edit, save and
network-synchronize custom chess pieces using a timeline-based action editor and asset importer.

### Game Mode Restrictions
Custom pieces are **strictly restricted** to Custom Mode lobbies:
- Local Multiplayer
- P2P Network Matches
- Dedicated Custom Lobbies

Custom pieces **cannot** be selected or used in standard ranked or casual matchmaking modes.

### AI Engine Exclusion
Computer-controlled AI opponents are **strictly prohibited** from using or playing against
custom pieces.

The AI relies on static piece evaluations; dynamic movement timelines and complex action
scripts are **bypass-locked** for AI entities to avoid pathfinding loops, performance
degradation, or engine crashes.

## 2. Construction Lobby Interface

Central hub for custom piece management, previewing and initiating creation.

### Top Registry Bar
- Spans the top of the screen, shows all locally saved custom pieces.
- Each piece is a **rounded-edge placeholder chip** containing: custom uploaded icon,
  piece name, auto-calculated point value badge.
- Clicking a chip opens a context menu with:
  - **Edit** — re-opens the two-stage editor with parameters pre-loaded.
  - **Delete** — confirmation dialog, then permanent removal from local storage.

### Central Inspection Area
- Prominent viewport with an enlarged, high-resolution rendering of the currently
  selected / most recently edited piece.
- **Pointer-tracking tilt effect**: sprite/model smoothly tilts and pivots in 3D/2D space
  following the real-time mouse position relative to screen center.
- Adjacent **information card**: display name, point value, movement summary,
  creation date, author tag.

### Bottom-Right Action Anchor
- High-contrast **"+ NEW PIECE"** button anchored bottom-right.
- Clicking initiates Stage 1.

## 3. Two-Stage Piece Creation & Timeline Workspace

Two sequential stages: identity initialization, then timeline composition.

### Stage 1 — Asset & Identity Initialization Modal
Triggered by "+ NEW PIECE".
- **File upload box** accepting transparent **PNG and SVG**; real-time thumbnail preview.
- **Piece Name** text input.
- **Royalty Flag** checkbox — piece acts as a King equivalent (subject to check/checkmate).
- **Point Value** field locked to **"Auto-Calculated"** (manual entry disabled).
- **"Confirm & Build"** saves identity and transitions to Stage 2.

### Stage 2 — Interactive Board Workspace & Timeline Editor

**Central Empty Board Viewport**
- Empty 8x8 board with the new piece on a central square (**d4/e4**).
- Real-time overlays as timeline blocks are added/modified:
  - **Blue** — valid movement destination squares.
  - **Red** — capture/attack landing squares.
  - **Yellow arc** traces — jump paths over intermediate pieces.
  - **Purple zones** — AOE action radii / passive aura boundaries.

**Action & Condition Palette** (side palette, drag into bottom timeline track)
- *Movement Blocks*: Orthogonal step/slide, Diagonal step/slide, Knight L-jump, custom vector offsets.
- *Special Action Blocks*: Jump/Phase (ignore blocking pieces), Teleport (instant relocation to any empty square),
  Ranged Capture (destroy target piece without moving to its square),
  Passive Aura/AOE (freeze or modify movement of adjacent enemy pieces).
- *Condition Modifiers*: First-move only, turn cooldown counters, specific target value restrictions.

**Bottom Timeline Track**
- Sequential panel along the bottom with ordered step slots (Step 1, Step 2, Step 3, …).
- Actions execute **sequentially left-to-right** during a move.
  Example: `Step 1: Jump 2 Orthogonal → Step 2: Slide 1 Diagonal → Step 3: Ranged Capture`.
- Each block allows inline parameter configuration (distance sliders, direction toggles, delete).

## 4. Algorithmic Point Valuation Engine

Values computed **dynamically in real time** from timeline complexity, board coverage and
action potency. **Manual point input is completely disabled.**

### Formula
```
Total Piece Value = Base Cost (1) + Mobility Score + Action Multipliers − Condition Discounts
```

### Valuation Breakdown
| Component | Points |
|---|---|
| Base Cost (default) | **1** |
| Single-tile step (Orthogonal or Diagonal) | **+0.5 per direction** |
| Multi-tile slide / unlimited raycast | **+1.5 per direction line** |
| Jump / pass-through privilege | **+1.5** |
| Ranged Capture | **+3.5** |
| Teleportation (unrestricted destination) | **+5.0** |
| AOE Freeze / movement restriction | **+4.0** |
| Extra Turn / multi-attack | **+6.0** |
| First-move only restriction | **−1.0** |
| Turn cooldown (≥2 turns) | **−1.5** |
| Specific target value restrictions | **−1.0** |

### Worked Example
Piece **"The Maw"** = Unlimited Orthogonal Jump + Ranged AOE Capture:
```
Base (1) + Unlimited Orthogonal Jump (4.5) + Ranged AOE Capture (4.5) = 10 Points
```
> Note: "Unlimited Orthogonal Jump" prices as jump (1.5) + 2 orthogonal slide lines (1.5×2 = 3.0) = 4.5.

## 5. Pre-Match Draft Pool & 39-Point Army Budget

### Standard Army Baseline = 39 Points
| Piece | Count | Each | Total |
|---|---|---|---|
| Pawns | 8 | 1 | 8 |
| Knights | 2 | 3 | 6 |
| Bishops | 2 | 3 | 6 |
| Rooks | 2 | 5 | 10 |
| Queen | 1 | 9 | 9 |
| King | 1 | 0 | 0 (mandatory royal) |
| **Total** | | | **39** |

### Drag-and-Drop Replacement
- Draft pool panel holds saved custom pieces alongside standard reserve pieces.
- Dragging a custom piece onto a standard piece type on the board **swaps all instances of that
  type on the player's side**.
- Example: dragging **"The Maw" (10 pts)** onto a Bishop replaces both Bishops (6 total) with
  2 Maws (20 total) → **+14 points**.

### Budget Enforcement & Ready Lockout
- **Army Budget Meter** shows current total, e.g. `"53 / 39 Points"`.
- If total **> 39**, Submit/Ready is **locked and disabled**, with warning banner:
  > "Army budget exceeded (53 / 39 Pts). You must bench or swap pieces to balance your roster
  > to 39 points or fewer."
- Player must replace/bench until total **≤ 39**, then Submit unlocks.

## 6. Network Bundle Synchronization & P2P Protocol

5-phase handshake when hosting/joining custom network matches.

| Phase | Message | Behavior |
|---|---|---|
| **1. Manifest Discovery** | `MSG_BUNDLE_MANIFEST` | Exchanges Bundle ID, piece count, author handle, **SHA-256 hash** of dataset. Receiver checks local storage; **hash match ⇒ skip download**. |
| **2. Bundle Payload Broadcast** | `MSG_REQUEST_BUNDLE_DATA` → `MSG_BUNDLE_PAYLOAD` | If not cached, receiver requests; sender transmits full payload over reliable channels: identity metadata, base attributes, timeline node sequences, **Base64-encoded icon data**. |
| **3. Client Security & Engine Validation** | `MSG_VALIDATION_FAILURE` | Local **3-pass security check** before display: **(a) Bounds Check** — movement vectors within **−7..+7**; **(b) Point Recalculation** — run incoming timeline through local valuation engine, mismatch ⇒ flag tampered & reject; **(c) Asset Sanitization** — verify **max 256×256 px**, strip executable code. |
| **4. User Acceptance Prompt** | — | Modal: "Opponent custom piece bundle received: [Bundle Name]" showing icons, names, mechanics, point values. **Accept & Download** or **Decline** (decline cancels the custom match and returns both players to menu). |
| **5. Local Registration & Session Lock** | `MSG_LOBBY_READY` | Accepting writes to `/CustomPieces/Imported/`, registers into Construction Lobby with **[Imported]** tag, grants full management rights (inspect, edit w/ local re-valuation, delete). Both clients send `MSG_LOBBY_READY` ⇒ unlocks pre-match drafting. |
