/**
 * bundle.js — Network bundle synchronisation for custom pieces (spec §6).
 *
 * Five-phase handshake between host and guest:
 *   1. MSG_BUNDLE_MANIFEST      — ids, counts, author, SHA-256 of the dataset
 *   2. MSG_REQUEST_BUNDLE_DATA  — "I do not have this cached"
 *      MSG_BUNDLE_PAYLOAD       — full identity + timeline + Base64 icons
 *   3. MSG_VALIDATION_FAILURE   — local 3-pass check rejected the payload
 *   4. user acceptance prompt    — Accept & Download / Decline
 *   5. MSG_LOBBY_READY           — both sides registered => drafting unlocks
 *
 * Classic <script>; needs pieces.js. Works as a browser global (`Bundle`)
 * and as CommonJS for the test runner.
 */
(function (global) {
  "use strict";

  var MSG = {
    MANIFEST: "bundle-manifest",
    REQUEST: "bundle-request",
    PAYLOAD: "bundle-payload",
    FAILURE: "bundle-failure",
    READY: "lobby-ready",
  };

  var CACHE_KEY = "chess.importedBundles";
  var MAX_ICON_BYTES = 256 * 256; // spec §6.3c — sprite budget in decoded px

  /* ------------------------------------------------------------ hash --- */

  /** Canonical JSON so both peers hash the same bytes. */
  function canonical(pieces) {
    return JSON.stringify((pieces || []).map(function (p) {
      return {
        id: p.id,
        name: p.name,
        royalty: !!p.royalty,
        icon: p.icon || "",
        timeline: (p.timeline || []).map(function (b) {
          var o = { type: b.type, params: b.params || {} };
          if (b.when) o.when = b.when;
          return o;
        }),
        conditions: (p.conditions || []).map(function (c) {
          return { type: c.type, params: c.params || {} };
        }),
        triggers: canonicalTriggers(p.triggers),
        value: p.value != null ? p.value : null,
      };
    }).sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; }));
  }

  /** Stable trigger rendering: fixed key order, priced blocks only. */
  function canonicalTriggers(triggers) {
    var out = {};
    var t = triggers && typeof triggers === "object" ? triggers : {};
    var keys = ["on_move_execute", "on_capture", "on_turn_start", "on_turn_end", "on_destroyed"];
    for (var i = 0; i < keys.length; i++) {
      if (!Array.isArray(t[keys[i]]) || !t[keys[i]].length) continue;
      out[keys[i]] = t[keys[i]].map(function (b) {
        return { type: b.type, params: b.params || {} };
      });
    }
    return out;
  }

  /* --- synchronous SHA-256 (FIPS 180-4) --------------------------------
   * The validation pass is synchronous, so the digest must be too; one
   * implementation everywhere means the manifest hash and the tamper check
   * can never disagree. */

  var K256 = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];

  function sha256Sync(bytes) {
    var len = bytes.length;
    var bitLenHi = Math.floor(len / 0x20000000);
    var bitLenLo = (len << 3) >>> 0;
    var withPad = len + 1 + 8;
    var total = Math.ceil(withPad / 64) * 64;
    var msg = new Uint8Array(total);
    msg.set(bytes);
    msg[len] = 0x80;
    var view = new DataView(msg.buffer);
    view.setUint32(total - 8, bitLenHi, false);
    view.setUint32(total - 4, bitLenLo, false);

    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
             0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = new Int32Array(64);

    for (var off = 0; off < total; off += 64) {
      for (var i = 0; i < 16; i++) w[i] = view.getInt32(off + i * 4, false);
      for (i = 16; i < 64; i++) {
        var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        var s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3];
      var e = H[4], f = H[5], g = H[6], h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K256[i] + w[i]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0;
      H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0;
      H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }

    var out = "";
    for (var j = 0; j < 8; j++) out += ("00000000" + (H[j] >>> 0).toString(16)).slice(-8);
    return out;
  }

  function rotr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }

  /**
   * SHA-256 of the dataset (spec §6 phase 1). Synchronous so the manifest
   * and the tamper check always compute the same value.
   * @param {Array} pieces
   * @returns {string} 64 hex chars
   */
  function hash(pieces) {
    var bytes;
    try {
      bytes = new TextEncoder().encode(canonical(pieces));
    } catch (e) {
      bytes = [];
    }
    return sha256Sync(bytes);
  }

  /* --------------------------------------------------------- messages -- */

  /** Phase 1 — announce what I have. */
  function manifest(pieces, author) {
    var list = pieces || [];
    return {
      type: MSG.MANIFEST,
      bundleId: bundleId(list),
      count: list.length,
      author: String(author || "player").slice(0, 40),
      hash: "", // filled by buildManifest (async)
      pieces: list,
    };
  }

  /** Stable id for a set: hash of ids only (cheap, no icons). */
  function bundleId(pieces) {
    var ids = (pieces || []).map(function (p) { return p.id; }).sort().join("|");
    var h = 0x811c9dc5;
    for (var i = 0; i < ids.length; i++) h = Math.imul(h ^ ids.charCodeAt(i), 0x01000193);
    return "b_" + (h >>> 0).toString(36);
  }

  /** Phase 1, fully populated (hash is synchronous). */
  function buildManifest(pieces, author) {
    var m = manifest(pieces, author);
    m.hash = hash(pieces);
    return m;
  }

  /** Phase 2 — the full payload, icons included as Base64 data URLs. */
  function payload(pieces, author) {
    return {
      type: MSG.PAYLOAD,
      bundleId: bundleId(pieces),
      author: String(author || "player").slice(0, 40),
      pieces: pieces || [],
      hash: "",
    };
  }

  function buildPayload(pieces, author) {
    var p = payload(pieces, author);
    p.hash = hash(pieces);
    return p;
  }

  function failure(reason, detail) {
    return { type: MSG.FAILURE, reason: reason, detail: detail || "" };
  }

  function ready() {
    return { type: MSG.READY };
  }

  /* ------------------------------------------------------- validation -- */

  /**
   * Phase 3 — the local 3-pass security check (spec §6.3):
   *   (a) bounds check      — movement vectors within −7..+7
   *   (b) point recalculation — re-run the valuation engine, reject mismatch
   *   (c) asset sanitisation — max 256×256, no executable markup
   *
   * @param {Object} msg the received MSG_BUNDLE_PAYLOAD
   * @returns {{ok:boolean, reason:string, pieces:Array}}
   */
  function validate(msg) {
    var P = global.Pieces;
    if (!msg || msg.type !== MSG.PAYLOAD) {
      return { ok: false, reason: "malformed", pieces: [] };
    }
    if (!Array.isArray(msg.pieces) || !msg.pieces.length) {
      return { ok: false, reason: "empty", pieces: [] };
    }

    var out = [];
    for (var i = 0; i < msg.pieces.length; i++) {
      var raw = msg.pieces[i];
      if (!raw || typeof raw !== "object") {
        return { ok: false, reason: "malformed piece #" + i, pieces: [] };
      }

      // (a) + (b) + (c) — pieces.js owns the same three checks locally
      var res = P.validate(raw, { skipAsset: false });
      if (!res.ok) {
        return {
          ok: false,
          reason: res.errors[0] || ("piece #" + i + " failed validation"),
          pieces: [],
        };
      }

      // (c) extra: decoded sprite budget
      var size = iconBytes(res.piece.icon);
      if (size > MAX_ICON_BYTES) {
        return {
          ok: false,
          reason: "sprite too large (" + size + " > " + MAX_ICON_BYTES + " px)",
          pieces: [],
        };
      }

      out.push(res.piece);
    }

    // tamper check on the dataset as a whole (spec §6.3b)
    if (msg.hash && hash(msg.pieces) !== msg.hash) {
      return { ok: false, reason: "hash mismatch (tampered payload)", pieces: [] };
    }

    return { ok: true, reason: "", pieces: out };
  }

  /** Decoded pixel area of a data-URL sprite (0 when not an image). */
  function iconBytes(icon) {
    if (!icon || typeof icon !== "string") return 0;
    // PNG IHDR carries width/height at fixed offsets after the signature
    if (icon.indexOf("data:image/png") === 0) {
      try {
        var bin = atob(icon.slice(icon.indexOf(",") + 1));
        if (bin.length < 24) return 0;
        var w = ((bin.charCodeAt(16) << 24) | (bin.charCodeAt(17) << 16) |
                 (bin.charCodeAt(18) << 8) | bin.charCodeAt(19)) >>> 0;
        var h = ((bin.charCodeAt(20) << 24) | (bin.charCodeAt(21) << 16) |
                 (bin.charCodeAt(22) << 8) | bin.charCodeAt(23)) >>> 0;
        return w * h;
      } catch (e) {
        return 0;
      }
    }
    // SVG / other: fall back to the payload length as a size proxy
    return Math.min(icon.length, MAX_ICON_BYTES);
  }

  /* ------------------------------------------------------ local cache -- */

  function readCache() {
    try {
      var raw = global.localStorage.getItem(CACHE_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function writeCache(list) {
    try {
      global.localStorage.setItem(CACHE_KEY, JSON.stringify(list.slice(0, 40)));
      return true;
    } catch (e) {
      return false;
    }
  }

  /** Do I already hold a bundle with this hash? (spec §6 phase 1) */
  function isCached(hashStr) {
    if (!hashStr) return false;
    var list = readCache();
    for (var i = 0; i < list.length; i++) {
      if (list[i].hash === hashStr) return true;
    }
    return false;
  }

  /**
   * Phase 5 — write to /CustomPieces/Imported/ with the [Imported] tag.
   * @returns {{ok:boolean, reason:string}}
   */
  function importBundle(msg, result) {
    var P = global.Pieces;
    if (!result || !result.ok) return { ok: false, reason: "validation failed" };

    var pieces = result.pieces;
    for (var i = 0; i < pieces.length; i++) {
      var p = P.normalize(pieces[i]);
      p.imported = true; // the [Imported] tag, with full local rights
      if (!p.author) p.author = String(msg.author || "opponent").slice(0, 40);
      if (!P.save(p)) return { ok: false, reason: "local storage full" };
    }

    var cache = readCache();
    cache.push({
      hash: msg.hash || "",
      bundleId: msg.bundleId || "",
      author: msg.author || "",
      at: Date.now(),
      count: pieces.length,
      ids: pieces.map(function (p) { return p.id; }), // to rebuild the list later
    });
    writeCache(cache);
    return { ok: true, reason: "" };
  }

  /**
   * Rebuild a cached bundle's pieces (same order the host assigned, so the
   * board letters line up). Returns null when the cache entry predates the
   * id list or storage no longer holds every piece — the caller should then
   * request the payload instead.
   */
  function cachedPieces(hashStr) {
    if (!hashStr) return null;
    var P = global.Pieces;
    if (!P) return null;
    var list = readCache();
    var entry = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].hash !== hashStr) continue;
      // prefer an entry written with the id list (older entries lack it)
      if (Array.isArray(list[i].ids) && list[i].ids.length) { entry = list[i]; break; }
      if (!entry) entry = list[i];
    }
    if (!entry || !Array.isArray(entry.ids) || !entry.ids.length) return null;
    var all = P.list();
    var byId = {};
    for (var a = 0; a < all.length; a++) byId[all[a].id] = all[a];
    var out = [];
    for (var j = 0; j < entry.ids.length; j++) {
      var p = byId[entry.ids[j]];
      if (!p) return null; // pruned from storage — better to re-download
      out.push(p);
    }
    return out;
  }

  function clearCache() {
    try { global.localStorage.removeItem(CACHE_KEY); } catch (e) {}
  }

  var Bundle = {
    MSG: MSG,
    hash: hash,
    bundleId: bundleId,
    buildManifest: buildManifest,
    buildPayload: buildPayload,
    failure: failure,
    ready: ready,
    validate: validate,
    importBundle: importBundle,
    isCached: isCached,
    cachedPieces: cachedPieces,
    clearCache: clearCache,
    canonical: canonical,
    MAX_ICON_PX: MAX_ICON_BYTES,
  };

  global.Bundle = Bundle;
  if (typeof module !== "undefined" && module.exports) module.exports = Bundle;
})(typeof globalThis !== "undefined" ? globalThis : this);
