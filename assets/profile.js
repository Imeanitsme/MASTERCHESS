/* ==========================================================================
   Player profile — display name and mode ratings.
   Classic <script>; exposes global.Profile.
   ========================================================================== */
(function (global) {
  "use strict";

  var KEY = "chess.profile";

  var DEFAULTS = {
    name: "",
    // Base rating is 0 — every point is earned through play.
    ratings: { blitz: 0, rapid: 0, bullet: 0 },
    // Event Shop state: crowns are earned from rated games
    coins: 0,
    title: "",   // equipped name flair
    owned: [],   // purchases: "board:x", "piece:y", "title:z"
    claimed: [], // event rewards already opened (by event base name)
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
        owned: Array.isArray(raw.owned) ? raw.owned : [],
        claimed: Array.isArray(raw.claimed) ? raw.claimed : [],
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
    before = before == null || before === "" ? 0 : Number(before);
    if (!isFinite(before)) before = 0;
    opp = opp == null || opp === "" ? before : Number(opp);
    if (!isFinite(opp)) opp = before;
    var avg = Math.round((before + opp) / 2);
    var next;
    if (score === 1) next = (opp < before ? before : avg) + 10 + (bonus || 0);
    else if (score === 0) next = (opp > before ? before : avg) - 10;
    else next = avg;
    next = Math.round(next);
    return Math.max(0, isFinite(next) ? next : before);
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
      return p.ratings[pool] != null ? p.ratings[pool] : 0;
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
      var before = p.ratings[pool] != null ? p.ratings[pool] : 0;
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

    /* ---------------------------------------------- Event Shop -------- */

    coins: function () {
      var c = Number(read().coins);
      return isFinite(c) && c > 0 ? Math.round(c) : 0;
    },

    /** Bank crowns from a rated game (never below 0). */
    addCoins: function (n) {
      var p = read();
      var cur = Number(p.coins);
      if (!isFinite(cur) || cur < 0) cur = 0;
      p.coins = Math.max(0, cur + Math.round(Number(n) || 0));
      write(p);
      return p.coins;
    },

    owned: function () {
      var o = read().owned;
      return Array.isArray(o) ? o : [];
    },

    owns: function (id) {
      var o = read().owned;
      return Array.isArray(o) && o.indexOf(id) >= 0;
    },

    /** Spend crowns on a shop item. */
    buy: function (id, price) {
      var p = read();
      var owned = Array.isArray(p.owned) ? p.owned.slice() : [];
      if (owned.indexOf(id) >= 0) return { ok: true, reason: "owned" };
      var coins = Number(p.coins);
      if (!isFinite(coins) || coins < 0) coins = 0;
      if (coins < price) return { ok: false, reason: "coins" };
      p.coins = coins - price;
      owned.push(id);
      p.owned = owned;
      write(p);
      return { ok: true, reason: "" };
    },

    /** Event rewards are opened once each — keyed by event base name. */
    hasClaim: function (key) {
      var c = read().claimed;
      return Array.isArray(c) && c.indexOf(String(key).toLowerCase()) >= 0;
    },

    claim: function (key) {
      var p = read();
      var list = Array.isArray(p.claimed) ? p.claimed.slice() : [];
      // one entry per claim — claimCount() turns these into a limit counter
      list.push(String(key).toLowerCase());
      p.claimed = list;
      write(p);
      return list;
    },

    /** How many times an event's reward has been claimed (for "limit"). */
    claimCount: function (key) {
      var c = read().claimed;
      if (!Array.isArray(c)) return 0;
      var k = String(key).toLowerCase();
      var n = 0;
      for (var i = 0; i < c.length; i++) if (c[i] === k) n++;
      return n;
    },

    title: function () {
      return read().title || "";
    },

    equipTitle: function (t) {
      var p = read();
      p.title = String(t || "");
      write(p);
      return p.title;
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
