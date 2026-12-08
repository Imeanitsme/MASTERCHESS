/* ==========================================================================
   Match archive — every finished game, stored locally, replayable.
   Classic <script>; exposes global.Archive.
   ========================================================================== */
(function (global) {
  "use strict";

  var KEY = "chess.archive";
  var MAX_MATCHES = 150;      // hard cap on stored games
  var MAX_BYTES = 4 * 1024 * 1024; // prune older games if we approach quota

  function read() {
    try {
      var v = JSON.parse(global.localStorage.getItem(KEY) || "[]");
      return Array.isArray(v) ? v : [];
    } catch (e) {
      return [];
    }
  }

  function write(list) {
    // Drop the oldest games until the payload fits both caps and the
    // browser's localStorage quota.
    while (list.length > MAX_MATCHES) list.pop();
    for (;;) {
      try {
        global.localStorage.setItem(KEY, JSON.stringify(list));
        return true;
      } catch (e) {
        if (list.length <= 1) {
          // Quota is unusable — clear rather than throw on every save.
          try { global.localStorage.removeItem(KEY); } catch (e2) {}
          return false;
        }
        list.pop();
      }
    }
  }

  function uid() {
    return "m_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  /**
   * Normalise a record so a partial one (e.g. saved without analysis) is
   * always safe for the lobby list and the review screen.
   */
  function normalize(rec) {
    var out = rec || {};
    return {
      id: out.id || uid(),
      ts: out.ts || Date.now(),
      mode: out.mode || "local",
      variant: out.variant || "standard",
      tc: out.tc || "10+0",
      level: out.level == null ? null : out.level,
      result: out.result || "*",
      reason: out.reason || "",
      loser: out.loser == null ? null : out.loser,
      names: out.names || { w: "White", b: "Black" },
      mySide: out.mySide == null ? null : out.mySide,
      // house-rating result of this game (pool, delta, before, bonus)
      rating: out.rating && typeof out.rating === "object" ? out.rating : null,
      startFen: out.startFen || "",
      sans: Array.isArray(out.sans) ? out.sans : [],
      marks: Array.isArray(out.marks) ? out.marks : null,
      evals: Array.isArray(out.evals) ? out.evals : null,
      analyzed: !!out.analyzed,
      // Workshop pieces must survive or the archived board cannot be rebuilt
      customs: Array.isArray(out.customs) && out.customs.length ? out.customs : null,
      roster: out.roster && typeof out.roster === "object" ? out.roster : null,
    };
  }

  var Archive = {
    /** Newest-first list of stored matches. */
    list: function () {
      return read().slice().sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    },

    get: function (id) {
      var all = read();
      for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
      return null;
    },

    count: function () {
      return read().length;
    },

    /** Append a match. Returns its id (null when storage is unavailable). */
    add: function (rec) {
      var entry = normalize(rec);
      var all = read();
      all.push(entry);
      if (!write(all)) return null;
      return entry.id;
    },

    /** Merge fields into an existing match (used when analysis finishes later). */
    update: function (id, patch) {
      var all = read();
      for (var i = 0; i < all.length; i++) {
        if (all[i].id !== id) continue;
        all[i] = normalize(Object.assign({}, all[i], patch, { id: all[i].id, ts: all[i].ts }));
        write(all);
        return all[i];
      }
      return null;
    },

    remove: function (id) {
      var all = read();
      var next = all.filter(function (m) { return m.id !== id; });
      if (next.length === all.length) return false;
      write(next);
      return true;
    },

    clear: function () {
      try { global.localStorage.removeItem(KEY); } catch (e) {}
    },

    /** Approximate payload size, for the lobby's storage readout. */
    bytes: function () {
      try {
        return (global.localStorage.getItem(KEY) || "").length;
      } catch (e) {
        return 0;
      }
    },

    /** Result label used in the lobby list. */
    label: function (m) {
      if (!m) return "";
      if (m.result === "1-0") return "1–0";
      if (m.result === "0-1") return "0–1";
      if (m.result === "1/2-1/2") return "½–½";
      return "*";
    },

    /**
     * Did the local player win / lose / draw? Returns "win" | "loss" | "draw"
     * | null when the player had no side (spectated or two-device game).
     */
    verdict: function (m) {
      if (!m || !m.result || m.result === "*") return null;
      if (m.result === "1/2-1/2") return "draw";
      var winner = m.result === "1-0" ? "w" : "b";
      if (m.mySide == null) return null;
      return winner === m.mySide ? "win" : "loss";
    },
  };

  global.Archive = Archive;
})(typeof globalThis !== "undefined" ? globalThis : this);
