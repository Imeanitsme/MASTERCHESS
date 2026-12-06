/**
 * pieces.js — Custom piece core: data model, storage, and the algorithmic
 * point-valuation engine described in docs/custom-pieces-spec.md §4.
 *
 * Constants are normative (spec §4/§5) and covered by tests/pieces.test.mjs.
 * Works as a browser global (`Pieces`) and as CommonJS for the test runner.
 */
(function (global) {
  "use strict";

  /* ---------------------------------------------------------- constants -- */

  /** Base cost of any custom piece (spec §4 "Base Cost (default)"). */
  var BASE_COST = 1;

  /** Movement vectors must stay inside this inclusive range (spec §6.3a). */
  var VECTOR_LIMIT = 7;

  /** Imported icons may not exceed this (spec §6.3c). */
  var MAX_ICON_PX = 256;

  /** Standard army baseline budget (spec §5). */
  var ARMY_BUDGET = 39;

  /** The standard reserve, priced by the budget table (spec §5). */
  var STANDARD_ARMY = {
    P: { count: 8, each: 1 },
    N: { count: 2, each: 3 },
    B: { count: 2, each: 3 },
    R: { count: 2, each: 5 },
    Q: { count: 1, each: 9 },
    K: { count: 1, each: 0 },
  };

  /** Action Multipliers — price of each timeline block (spec §4 table). */
  var PRICES = {
    step_ortho: 0.5, // single-tile step, per direction
    step_diag: 0.5, // single-tile step, per direction
    slide_ortho: 1.5, // multi-tile slide, per direction line
    slide_diag: 1.5, // multi-tile slide, per direction line
    vector: 0.5, // custom vector offset, per direction
    knight: 1.5, // jump / pass-through privilege
    jump: 1.5, // jump / pass-through privilege
    ranged: 3.5, // ranged capture
    aoe: 4.0, // AOE freeze / movement restriction
    extra_turn: 6.0, // extra turn / multi-attack
    teleport: 5.0, // unrestricted teleportation
    ranged_aoe: 4.5, // ranged AOE capture (spec §4 worked example)
  };

  /** Condition Discounts — subtracted from the total (spec §4 table). */
  var CONDITION_PRICES = {
    first_move: -1.0, // first-move only restriction
    cooldown: -1.5, // turn cooldown (>= 2 turns)
    target_value: -1.0, // specific target value restrictions
  };

  /** Default direction counts when a block does not specify its own. */
  var DEFAULT_DIRS = {
    step_ortho: 4,
    step_diag: 4,
    slide_ortho: 2, // horizontal + vertical lines
    slide_diag: 2, // the two diagonal lines
    vector: 1,
  };

  /** Palette shown in the Stage 2 editor (spec §3). */
  var ACTIONS = [
    { type: "step_ortho", label: "Orthogonal step", group: "movement" },
    { type: "step_diag", label: "Diagonal step", group: "movement" },
    { type: "slide_ortho", label: "Orthogonal slide", group: "movement" },
    { type: "slide_diag", label: "Diagonal slide", group: "movement" },
    { type: "knight", label: "Knight L-jump", group: "movement" },
    { type: "vector", label: "Custom vector", group: "movement" },
    { type: "jump", label: "Jump / phase", group: "special" },
    { type: "teleport", label: "Teleport", group: "special" },
    { type: "ranged", label: "Ranged capture", group: "special" },
    { type: "aoe", label: "AOE freeze", group: "special" },
    { type: "extra_turn", label: "Extra turn", group: "special" },
    { type: "ranged_aoe", label: "Ranged AOE capture", group: "special" },
  ];

  var CONDITIONS = [
    { type: "first_move", label: "First-move only" },
    { type: "cooldown", label: "Turn cooldown" },
    { type: "target_value", label: "Target value restriction" },
  ];

  /* ---------------------------------------------------------- valuation -- */

  /**
   * How many directions/lines a block prices over.
   * @param {{dirs?:number|Array}} params
   * @param {string} type
   * @returns {number}
   */
  function dirCount(params, type) {
    var p = params || {};
    if (Array.isArray(p.dirs)) return p.dirs.length;
    if (typeof p.dirs === "number") return p.dirs;
    if (typeof p.lines === "number") return p.lines;
    if (typeof p.vectors === "number") return p.vectors;
    var def = DEFAULT_DIRS[type];
    return def == null ? 1 : def;
  }

  /**
   * Price of one timeline block.
   * @param {{type:string, params?:Object}} block
   * @returns {number}
   */
  function blockValue(block) {
    if (!block || !block.type) return 0;
    var price = PRICES[block.type];
    if (price == null) return 0;
    if (block.type === "vector") return price * dirCount(block.params, block.type);
    if (
      block.type === "step_ortho" ||
      block.type === "step_diag" ||
      block.type === "slide_ortho" ||
      block.type === "slide_diag"
    ) {
      return price * dirCount(block.params, block.type);
    }
    return price;
  }

  /**
   * Full valuation breakdown for a piece.
   *   Total = Base Cost (1) + Mobility Score + Action Multipliers
   *           − Condition Discounts
   * @param {{timeline?:Array, conditions?:Array}} piece
   * @returns {{base:number, mobility:number, actions:number, discounts:number,
   *            total:number, parts:Array}}
   */
  function breakdown(piece) {
    piece = piece || {};
    var timeline = piece.timeline || [];
    var conditions = piece.conditions || [];
    var base = BASE_COST;
    var actions = 0;
    var parts = [];

    for (var i = 0; i < timeline.length; i++) {
      var v = blockValue(timeline[i]);
      actions += v;
      parts.push({
        kind: "action",
        type: timeline[i].type,
        label: labelOf(timeline[i].type, ACTIONS),
        value: v,
      });
    }

    var discounts = 0;
    for (var j = 0; j < conditions.length; j++) {
      var c = conditions[j];
      var cv = CONDITION_PRICES[c.type] || 0;
      discounts += cv;
      parts.push({
        kind: "condition",
        type: c.type,
        label: labelOf(c.type, CONDITIONS),
        value: cv,
      });
    }

    // mobility = everything priced from movement blocks; actions = specials.
    var MOBILE = {
      step_ortho: 1, step_diag: 1, slide_ortho: 1, slide_diag: 1,
      vector: 1, knight: 1, jump: 1,
    };
    var mobility = 0;
    var special = 0;
    for (var k = 0; k < parts.length; k++) {
      if (parts[k].kind !== "action") continue;
      if (MOBILE[parts[k].type]) mobility += parts[k].value;
      else special += parts[k].value;
    }

    var total = base + mobility + special - Math.abs(discounts);
    // discounts can stack past the base cost; a piece is never worth < 0
    if (total < 0) total = 0;
    return {
      base: base,
      mobility: round1(mobility),
      actions: round1(special),
      discounts: round1(discounts),
      total: round1(total),
      parts: parts,
    };
  }

  /** Total point value of a piece (spec §4). Manual input is never allowed. */
  function value(piece) {
    return breakdown(piece).total;
  }

  function labelOf(type, list) {
    for (var i = 0; i < list.length; i++) if (list[i].type === type) return list[i].label;
    return type;
  }

  function round1(n) {
    return Math.round(n * 10) / 10;
  }

  /* -------------------------------------------------------- validation -- */

  /**
   * 3-pass security check for an incoming piece (spec §6.3).
   *   (a) bounds check   — movement vectors within −7..+7
   *   (b) point recalc   — recompute value; a mismatch means tampering
   *   (c) asset check    — icon must be a plain image data URL (no script)
   *
   * @param {Object} raw untrusted piece
   * @param {{skipAsset?:boolean}} [opts]
   * @returns {{ok:boolean, errors:string[], piece:Object|null}}
   */
  function validate(raw, opts) {
    opts = opts || {};
    var errors = [];
    if (!raw || typeof raw !== "object") {
      return { ok: false, errors: ["malformed payload"], piece: null };
    }

    var piece = normalize(raw);

    // (a) bounds
    var tl = piece.timeline || [];
    for (var i = 0; i < tl.length; i++) {
      var vecs = (tl[i].params && tl[i].params.vectors) || [];
      if (!Array.isArray(vecs)) { errors.push("block " + i + ": bad vectors"); continue; }
      for (var v = 0; v < vecs.length; v++) {
        var pair = vecs[v];
        var dx = Array.isArray(pair) ? pair[0] : pair && pair.x;
        var dy = Array.isArray(pair) ? pair[1] : pair && pair.y;
        if (typeof dx !== "number" || typeof dy !== "number" ||
            Math.abs(dx) > VECTOR_LIMIT || Math.abs(dy) > VECTOR_LIMIT) {
          errors.push("block " + i + ": vector out of bounds");
        }
      }
      if (PRICES[tl[i].type] == null) errors.push("block " + i + ": unknown action");
    }

    // (b) point recalculation — recompute from the timeline we were given
    if (raw.value != null) {
      var claimed = round1(Number(raw.value));
      if (claimed !== value(piece)) errors.push("point value mismatch (tampered)");
    }

    // (c) asset sanitisation
    if (!opts.skipAsset && piece.icon) {
      if (!/^data:image\/(png|svg\+xml|webp|jpeg);base64,/.test(piece.icon)) {
        errors.push("icon is not an image data URL");
      }
      if (/javascript:|<script|onerror\s*=|onload\s*=/i.test(piece.icon)) {
        errors.push("icon contains executable markup");
      }
    }

    if (piece.name && piece.name.length > 40) errors.push("name too long");

    return { ok: errors.length === 0, errors: errors, piece: errors.length ? null : piece };
  }

  /* ----------------------------------------------------------- model ---- */

  function uid() {
    return "p_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  /** A blank, valid piece ready for Stage 1 identity. */
  function blank(name) {
    return {
      id: uid(),
      name: name || "New Piece",
      royalty: false,
      icon: "",
      created: Date.now(),
      author: "",
      imported: false,
      timeline: [],
      conditions: [],
    };
  }

  /** Coerce untrusted input into a well-formed piece. */
  function normalize(raw) {
    var p = blank(typeof raw.name === "string" ? raw.name.slice(0, 40) : "Piece");
    if (raw.id) p.id = String(raw.id);
    p.royalty = !!raw.royalty;
    p.icon = typeof raw.icon === "string" ? raw.icon : "";
    p.created = typeof raw.created === "number" ? raw.created : Date.now();
    p.author = typeof raw.author === "string" ? raw.author.slice(0, 40) : "";
    p.imported = !!raw.imported;
    p.timeline = Array.isArray(raw.timeline)
      ? raw.timeline.filter(function (b) { return b && PRICES[b.type] != null; })
          .map(function (b) {
            return { type: b.type, params: b.params && typeof b.params === "object" ? b.params : {} };
          })
      : [];
    p.conditions = Array.isArray(raw.conditions)
      ? raw.conditions.filter(function (c) { return c && CONDITION_PRICES[c.type] != null; })
          .map(function (c) { return { type: c.type, params: c.params || {} }; })
      : [];
    return p;
  }

  /* ---------------------------------------------------------- storage -- */

  var KEY = "chess.custompieces";
  var MAX_PIECES = 60;

  function store() {
    try {
      return global.localStorage;
    } catch (e) {
      return null;
    }
  }

  function read() {
    var ls = store();
    if (!ls) return [];
    try {
      var raw = JSON.parse(ls.getItem(KEY) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch (e) {
      return [];
    }
  }

  function write(list) {
    var ls = store();
    if (!ls) return false;
    var trimmed = list.slice(0, MAX_PIECES);
    // always attempt at least one write (an empty list must still persist),
    // then drop the oldest entries until the quota fits
    for (;;) {
      try {
        ls.setItem(KEY, JSON.stringify(trimmed));
        return true;
      } catch (e) {
        if (!trimmed.length) return false;
        trimmed.pop(); // quota — drop the oldest entry and retry
      }
    }
  }

  var Pieces = {
    // constants
    BASE_COST: BASE_COST,
    VECTOR_LIMIT: VECTOR_LIMIT,
    MAX_ICON_PX: MAX_ICON_PX,
    ARMY_BUDGET: ARMY_BUDGET,
    STANDARD_ARMY: STANDARD_ARMY,
    PRICES: PRICES,
    CONDITION_PRICES: CONDITION_PRICES,
    ACTIONS: ACTIONS,
    CONDITIONS: CONDITIONS,

    // valuation
    breakdown: breakdown,
    value: value,
    blockValue: blockValue,

    // model
    blank: blank,
    normalize: normalize,
    uid: uid,
    validate: validate,

    // storage
    list: read,
    save: function (piece) {
      var p = normalize(piece);
      var all = read();
      for (var i = 0; i < all.length; i++) {
        if (all[i].id === p.id) { all[i] = p; return write(all); }
      }
      all.unshift(p);
      return write(all);
    },
    get: function (id) {
      var all = read();
      for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
      return null;
    },
    remove: function (id) {
      var all = read();
      for (var i = 0; i < all.length; i++) {
        if (all[i].id === id) { all.splice(i, 1); return write(all); }
      }
      return false;
    },
    clear: function () {
      var ls = store();
      if (ls) ls.removeItem(KEY);
    },
    bytes: function () {
      var ls = store();
      if (!ls) return 0;
      var v = ls.getItem(KEY) || "";
      return v.length;
    },
  };

  global.Pieces = Pieces;
  if (typeof module !== "undefined" && module.exports) module.exports = Pieces;
})(typeof globalThis !== "undefined" ? globalThis : this);
