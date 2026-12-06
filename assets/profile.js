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
      return Object.assign({}, DEFAULTS, raw, {
        ratings: Object.assign({}, DEFAULTS.ratings, raw.ratings || {}),
        friends: Array.isArray(raw.friends) ? raw.friends : DEFAULTS.friends,
      });
    } catch (e) {
      return JSON.parse(JSON.stringify(DEFAULTS));
    }
  }

  function write(p) {
    try { global.localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) {}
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
     * Standard Elo update after one rated game.
     * @param {"blitz"|"rapid"|"bullet"} pool
     * @param {number} score 1 = win, 0.5 = draw, 0 = loss
     * @param {number} opponentRating
     * @returns {{rating:number, delta:number}}
     */
    recordResult: function (pool, score, opponentRating) {
      var p = read();
      var before = p.ratings[pool] != null ? p.ratings[pool] : 1500;
      var opp = opponentRating != null ? opponentRating : before;
      var expected = 1 / (1 + Math.pow(10, (opp - before) / 400));
      var delta = Math.round(32 * (score - expected));
      if (before + delta < 100) delta = 100 - before;
      p.ratings[pool] = before + delta;
      write(p);
      return { rating: p.ratings[pool], delta: delta };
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

    /** Map a time control onto the rated pool it updates. */
    poolForTc: function (tc) {
      if (!tc || tc === "inf") return null;
      var base = parseInt(String(tc).split("+")[0], 10);
      if (isNaN(base)) return null;
      if (base <= 3) return "bullet";
      if (base <= 10) return "blitz";
      return "rapid";
    },
  };

  global.Profile = Profile;
})(typeof globalThis !== "undefined" ? globalThis : this);
