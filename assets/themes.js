/* ==========================================================================
 * themes.js — board & piece-set catalog (from chess.com-boards-and-pieces)
 *
 * Every id maps to a file we downloaded:
 *   boards/<id>.png            (1600x1600 full-board image)
 *   pieces/<set>/<w|b><type>.png
 *
 * Classic <script>; exposes window.Themes.
 * ========================================================================== */
(function (global) {
  "use strict";

  // id -> readable name (from the repo's default-config.json)
  var BOARD_NAMES = {
    brown: "Brown",
    "9rdwe": "Green",
    "4fs27": "Blue",
    g715q: "Pink",
    dark_wood: "Wood",
    glass: "Glass",
    icy_sea: "Icy Sea",
    newspaper: "Newspaper",
    walnut: "Walnut",
    sky: "Sky",
    lolz: "Lolz",
    stone: "Stone",
    bases: "Bases",
    "8_bit": "8-Bit",
    marble: "Marble",
    purple: "Purple",
    translucent: "Overlay",
    metal: "Metal",
    tournament: "Tournament",
    dash: "Dash",
    burled_wood: "Burled Wood",
    blue: "Dark Blue",
    bubblegum: "Bubblegum",
    checkers: "Checkers",
    graffiti: "Graffiti",
    light: "Light",
    neon: "Neon",
    orange: "Orange",
    parchment: "Parchment",
    red: "Red",
    sand: "Sand",
    tan: "Tan",
    my2xa: "Chess The Musical",
    bju81: "Naroditsky Memorial",
    z4m3d: "Esports World Cup 2026",
    "6m5lc": "Sky and Sea",
    ohdxn: "Band Class",
  };

  var PIECE_NAMES = {
    ejgfv: "Neo",
    "8qetl": "Neo Angle",
    game_room: "Game Room",
    wood: "Wood",
    glass: "Glass",
    gothic: "Gothic",
    classic: "Classic",
    metal: "Metal",
    bases: "Bases",
    neo_wood: "Neo-Wood",
    icy_sea: "Icy Sea",
    club: "Club",
    ocean: "Ocean",
    newspaper: "Newspaper",
    space: "Space",
    cases: "Cases",
    condal: "Condal",
    "3d_chesskid": "3D ChessKid",
    "8_bit": "8-Bit",
    marble: "Marble",
    book: "Book",
    alpha: "Alpha",
    bubblegum: "Bubblegum",
    dash: "Dash",
    graffiti: "Graffiti",
    light: "Light",
    lolz: "Lolz",
    luca: "Luca",
    maya: "Maya",
    modern: "Modern",
    nature: "Nature",
    neon: "Neon",
    sky: "Sky",
    tigers: "Tigers",
    tournament: "Tournament",
    vintage: "Vintage",
    "3d_wood": "Real 3D",
    "3d_staunton": "3D Staunton",
    "3d_plastic": "3D Plastic",
    ca09k: "Band Class",
  };

  function ids(map) {
    return Object.keys(map);
  }

  function boardUrl(id) {
    return "boards/" + id + ".png";
  }

  /** piece: one of wp wn wb wr wq wk bp bn bb br bq bk */
  function pieceUrl(set, piece) {
    return "pieces/" + set + "/" + piece + ".png";
  }

  global.Themes = {
    boardIds: ids(BOARD_NAMES),
    pieceIds: ids(PIECE_NAMES),
    boardName: function (id) { return BOARD_NAMES[id] || id; },
    pieceName: function (id) { return PIECE_NAMES[id] || id; },
    boardUrl: boardUrl,
    pieceUrl: pieceUrl,
    DEFAULT_BOARD: "brown",
    DEFAULT_PIECES: "ejgfv",
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
