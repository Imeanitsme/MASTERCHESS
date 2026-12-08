/* ==========================================================================
   Player profile — display name, mode ratings, membership badge, friends.
   Classic <script>; exposes global.Profile.
   ========================================================================== */
(function (global) {
  "use strict";

  var KEY = "chess.profile";

  var DEFAULTS = {
    name: "",
    // Ratings are seeded once and drift with results. Chess.com-style
    // starting points for the three rated pools.
    ratings: { blitz: 1540, rapid: 1680, bullet: 1420 },
    vip: true,
    friends: [
      { id: "f1", name: "MagnusWannabe", status: "online", rating: 1892, challenge: true },
      { id: "f2", name: "pawnstorm88", status: "playing", rating: 1611, challenge: false },
      { id: "f3", name: "EndgameEve", status: "online", rating: 1745, challenge: true },
      { id: "f4", name: "caissa_fan", status: "offline", rating: 1388, challenge: false },
      { id: "f5", name: "blunderbuss", status: "online", rating: 1207, challenge: false },
      { id: "f6", name: "zuggzwang", status: "offline", rating: 1553, challenge: false },
    ],
  };

  function read() {
    try {
      var raw = JSON.parse(global.localStorage.getItem(KEY) || "{}");
      // only finite numbers survive from storage — a past NaN write lands as
      // JSON null and must fall back to the seeded default
      var ratings = Object.assign({}, DEFAULTS.ratings);
      var rawR = (raw.ratings && typeof raw.ratings === "object") ? raw.ratings : {};
      Object.keys(ratings).forEach(function (k) {
        if (typeof rawR[k] === "number" && isFinite(rawR[k])) ratings[k] = rawR[k];
      });
      return Object.assign({}, DEFAULTS, raw, {
        ratings: ratings,
        friends: Array.isArray(raw.friends) ? raw.friends : DEFAULTS.friends,
      });
    } catch (e) {
      return JSON.parse(JSON.stringify(DEFAULTS));
    }
  }

  function write(p) {
    try { global.localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) {}
  }

  // module-level helpers so the API never depends on `this`
  var AI_RATINGS = [880, 1060, 1240, 1420, 1600, 1780, 1960, 2140];

  function computeRating(before, opp, score, bonus) {
    // a corrupted value (JSON turns NaN into null) must never poison the math
    before = before == null || before === "" ? 1500 : Number(before);
    if (!isFinite(before)) before = 1500;
    opp = opp == null || opp === "" ? before : Number(opp);
    if (!isFinite(opp)) opp = before;
    var avg = Math.round((before + opp) / 2);
    var next;
    if (score === 1) next = (opp < before ? before : avg) + 10 + (bonus || 0);
    else if (score === 0) next = (opp > before ? before : avg) - 10;
    else next = avg;
    next = Math.round(next);
    return Math.max(100, isFinite(next) ? next : before);
  }

  var Profile = {
    get: read,

    name: function () {
      return read().name || "";
    },

    setName: function (n) {
      var p = read();
      p.name = String(n || "").slice(0, 24);
      write(p);
      return p.name;
    },

    rating: function (pool) {
      var p = read();
      return p.ratings[pool] != null ? p.ratings[pool] : 1500;
    },

    /**
     * House rating rules — averaging system:
     *   win  vs a LOWER-rated opponent → flat +10 (no averaging)
     *   win  vs a HIGHER-rated opponent→ average of both, then +10
     *   loss vs a HIGHER-rated opponent→ flat −10
     *   loss vs a LOWER-rated opponent → average of both, then −10
     *   draw                            → average of both
     * Wins may add `bonus` points for achievement conditions (computed by
     * the game controller: checkmate, clean sheet, quick strike).
     *
     * @param {number} before the player's current rating
     * @param {number} opp the opponent's rating
     * @param {number} score 1 = win, 0.5 = draw, 0 = loss
     * @param {number} [bonus] extra points added on top of a win
     * @returns {number} the new rating (never below 100)
     */
    computeRating: function (before, opp, score, bonus) {
      return computeRating(before, opp, score, bonus);
    },

    /**
     * Apply one rated result to a pool.
     * @param {"blitz"|"rapid"|"bullet"} pool
     * @param {number} score 1 = win, 0.5 = draw, 0 = loss
     * @param {number} opponentRating
     * @param {number} [bonus] achievement bonus (wins only)
     * @returns {{rating:number, delta:number, before:number, bonus:number}}
     */
    recordResult: function (pool, score, opponentRating, bonus) {
      var p = read();
      var before = p.ratings[pool] != null ? p.ratings[pool] : 1500;
      var opp = opponentRating != null ? opponentRating : before;
      var after = computeRating(before, opp, score, bonus);
      var delta = after - before;
      p.ratings[pool] = after;
      write(p);
      return { rating: after, delta: delta, before: before, bonus: bonus || 0 };
    },

    /** The computer's rating for each difficulty level (1..8). */
    AI_RATINGS: [880, 1060, 1240, 1420, 1600, 1780, 1960, 2140],

    opponentForLevel: function (level) {
      var i = Math.max(1, Math.min(8, Number(level) || 1)) - 1;
      return AI_RATINGS[i];
    },

    isVip: function () {
      return !!read().vip;
    },

    friends: function () {
      return read().friends;
    },

    onlineCount: function () {
      return read().friends.filter(function (f) { return f.status !== "offline"; }).length;
    },

    /** Map a time control onto the rated pool it updates (UI labels). */
    poolForTc: function (tc) {
      if (!tc || tc === "inf") return null;
      var base = parseInt(String(tc).split("+")[0], 10);
      if (isNaN(base)) return null;
      if (base <= 2) return "bullet";  // 1|0
      if (base <= 9) return "blitz";   // 3|2, 5|0
      return "rapid";                  // 10|0, 15|10, 30|0
    },
  };

  global.Profile = Profile;
})(typeof globalThis !== "undefined" ? globalThis : this);
