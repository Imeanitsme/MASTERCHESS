/* ==========================================================================
 * net.js — online play over PeerJS
 *
 * Model: the host is authoritative.
 *   - host creates a room with a readable code (peer id "oc-chess-<code>")
 *   - first friend to join plays, extra visitors watch
 *   - players send move/offer/chat messages to the host
 *   - host validates, applies, and broadcasts full state to everyone
 *
 * Messages (type field):
 *   guest -> host : hello, move, chat, resign, draw-offer, draw-answer,
 *                   tb-request, tb-answer
 *   host  -> guest: welcome, state, clock, chat, draw-offer, draw-answer,
 *                   tb-request, tb-answer, system
 *
 * Classic <script>; exposes window.Net.
 * ========================================================================== */
(function (global) {
  "use strict";

  var CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I/O/0/1
  var PEER_PREFIX = "oc-chess-";

  var peer = null;
  var isHost = false;
  var roomCode = null;
  var myName = "";
  var myRatings = null;         // ratings map shared in hello/welcome (Elo rules)
  var hostConn = null;          // guest: the connection to the host
  var conns = [];               // host: all open connections
  var sideByName = {};          // host: name -> "w" | "b" | "spec" (session)
  var stateProvider = null;     // host: fn() -> state payload for welcome/state
  var handlers = {};
  var wantRejoin = false;

  function on(type, fn) {
    (handlers[type] = handlers[type] || []).push(fn);
  }

  function emit(type, data) {
    var list = handlers[type];
    if (!list) return;
    for (var i = 0; i < list.length; i++) {
      try { list[i](data); } catch (e) {
        if (global.console) console.error("net handler error", e);
      }
    }
  }

  function makeCode() {
    var s = "";
    for (var i = 0; i < 6; i++) {
      s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    return s;
  }

  function havePeer() {
    return typeof global.Peer !== "undefined";
  }

  function send(conn, obj) {
    try {
      if (conn && conn.open) conn.send(obj);
    } catch (e) { /* connection died mid-send */ }
  }

  function broadcast(obj) {
    for (var i = 0; i < conns.length; i++) send(conns[i], obj);
  }

  function closeAll() {
    for (var i = 0; i < conns.length; i++) {
      try { conns[i].close(); } catch (e) {}
    }
    conns = [];
    if (hostConn) { try { hostConn.close(); } catch (e) {} hostConn = null; }
    if (peer) { try { peer.destroy(); } catch (e) {} peer = null; }
    isHost = false;
    roomCode = null;
    sideByName = {};
  }

  // ------------------------------------------------------------- host ----

  function wireHostConn(conn) {
    conn.on("data", function (msg) {
      if (!msg || typeof msg.type !== "string") return;

      if (msg.type === "hello") {
        var name = String(msg.name || "Player").slice(0, 24);
        conn.name = name;

        // reclaim a reserved side on reconnect, otherwise fill the free
        // colour, otherwise watch
        var side;
        if (sideByName[name]) {
          side = sideByName[name];
        } else {
          var taken = {};
          for (var k in sideByName) if (sideByName[k] === "w" || sideByName[k] === "b") taken[sideByName[k]] = true;
          for (var c = 0; c < conns.length; c++) {
            if (conns[c] !== conn && (conns[c].side === "w" || conns[c].side === "b")) taken[conns[c].side] = true;
          }
          var free = !taken.w ? "w" : !taken.b ? "b" : "spec";
          side = free;
        }
        sideByName[name] = side;
        conn.side = side;

        send(conn, {
          type: "welcome",
          side: side,
          you: name,
          hostName: myName,
          rating: myRatings,
          state: stateProvider ? stateProvider() : null,
        });

        emit("joined", { name: name, side: side, conn: conn, rating: msg.rating });
        return;
      }

      // everything below only counts from actual players
      emit("msg", { msg: msg, from: conn.name, side: conn.side, conn: conn });
    });

    conn.on("close", function () {
      var idx = conns.indexOf(conn);
      if (idx >= 0) conns.splice(idx, 1);
      // free the seat: a returning player — even under a freshly generated
      // name — must get a colour instead of being parked as a spectator
      // (a silent dead-end where the room waits forever)
      if (conn.name && conn.name !== myName && sideByName[conn.name]) {
        var stillHere = false;
        for (var i = 0; i < conns.length; i++) {
          if (conns[i].name === conn.name) { stillHere = true; break; }
        }
        if (!stillHere) delete sideByName[conn.name];
      }
      emit("left", { name: conn.name, side: conn.side });
    });

    conn.on("error", function () { /* handled via close */ });
  }

  function createRoom(name, cb) {
    if (!havePeer()) { cb(new Error("offline")); return; }
    closeAll();
    isHost = true;
    myName = String(name || "Host").slice(0, 24);

    var attempts = 0;
    function tryCreate(code) {
      var p;
      try {
        p = new global.Peer(PEER_PREFIX + code.toLowerCase(), { debug: 0 });
      } catch (e) { cb(e); return; }
      peer = p;

      p.on("open", function (id) {
        roomCode = code;
        cb(null, code);
      });

      p.on("connection", function (conn) {
        wireHostConn(conn);
        conns.push(conn);
      });

      p.on("error", function (err) {
        var type = err && err.type;
        if (type === "unavailable-id" && attempts < 6) {
          attempts++;
          try { p.destroy(); } catch (e) {}
          tryCreate(makeCode());
          return;
        }
        if (roomCode) {
          emit("error", type || "unknown");
          return; // room already announced; surface but keep it
        }
        cb(new Error(type || "peer"));
      });
    }

    tryCreate(makeCode());
  }

  // ------------------------------------------------------------ guest ----

  function joinRoom(code, name, cb) {
    if (!havePeer()) { cb(new Error("offline")); return; }
    closeAll();
    isHost = false;
    myName = String(name || "Player").slice(0, 24);
    roomCode = String(code || "").trim().toUpperCase();
    if (!roomCode) { cb(new Error("nocode")); return; }

    var p;
    try {
      p = new global.Peer({ debug: 0 });
    } catch (e) { cb(e); return; }
    peer = p;

    var done = false;
    function fail(type) {
      if (done) return;
      done = true;
      cb(new Error(type || "connect"));
    }

    p.on("open", function () {
      var conn = p.connect(PEER_PREFIX + roomCode.toLowerCase(), {
        reliable: true,
        serialization: "json",
      });
      hostConn = conn;

      conn.on("open", function () {
        conn.send({ type: "hello", name: myName, rating: myRatings });
      });
      conn.on("data", function (msg) {
        if (!msg || typeof msg.type !== "string") return;
        emit("msg", { msg: msg, from: "host" });
      });
      conn.on("close", function () {
        emit("disconnected", {});
        if (wantRejoin && roomCode) {
          // PeerJS: try once to come back through the same peer
          wantRejoin = false;
          setTimeout(function () {
            try { if (peer && !peer.destroyed) peer.reconnect(); } catch (e) {}
          }, 1500);
        }
      });
      conn.on("error", function () { fail("conn"); });
    });

    p.on("reconnect", function () {
      // signaling is back; re-open the data connection
      try {
        var conn = p.connect(PEER_PREFIX + roomCode.toLowerCase(), { reliable: true, serialization: "json" });
        hostConn = conn;
        conn.on("open", function () {
          conn.send({ type: "hello", name: myName, rating: myRatings });
        });
        conn.on("data", function (msg) {
          if (msg && typeof msg.type === "string") emit("msg", { msg: msg, from: "host" });
        });
        conn.on("close", function () { emit("disconnected", {}); });
      } catch (e) {}
    });

    p.on("error", function (err) {
      var type = err && err.type;
      if (type === "peer-unavailable") fail("notfound");
      else if (!done && type) fail(type);
    });

    // the app tells us when the welcome arrived
    on("msg", function (data) {
      if (data.msg.type === "welcome" && !done) {
        done = true;
        wantRejoin = true;
        cb(null, data.msg);
      }
    });
  }

  // ------------------------------------------------------------ public ---

  var Net = {
    on: on,

    createRoom: createRoom,
    joinRoom: joinRoom,

    /** host: register the state snapshot provider used for welcome/state */
    setStateProvider: function (fn) { stateProvider = fn; },

    /** ratings map included in hello/welcome so both sides can rate the game */
    setRatings: function (r) {
      myRatings = r && typeof r === "object" ? r : null;
    },

    /** guest -> host */
    send: function (obj) {
      if (isHost) emit("msg", { msg: obj, from: myName, side: "host" });
      else send(hostConn, obj);
    },

    /** host -> everyone */
    broadcast: function (obj) {
      if (isHost) broadcast(obj);
    },

    isHost: function () { return isHost; },
    code: function () { return roomCode; },
    myName: function () { return myName; },

    /**
     * Tell the host's own colour to the room BEFORE anyone connects, so the
     * first guest is seated on the opposite colour and later visitors watch.
     */
    setHostSide: function (color) {
      if (isHost && myName) sideByName[myName] = color;
    },

    /** Re-seat a named player (used when colours swap for a rematch). */
    setSide: function (name, color) {
      if (!name || !color) return;
      sideByName[name] = color;
      for (var i = 0; i < conns.length; i++) {
        if (conns[i].name === name) conns[i].side = color;
      }
    },

    connected: function () { return !!(isHost || (hostConn && hostConn.open)); },
    playerCount: function () {
      if (!isHost) return hostConn && hostConn.open ? 2 : 1;
      var n = 1; // host
      for (var i = 0; i < conns.length; i++) {
        if (conns[i].side === "w" || conns[i].side === "b") n++;
      }
      return n;
    },
    spectatorCount: function () {
      if (!isHost) return 0;
      var n = 0;
      for (var i = 0; i < conns.length; i++) if (conns[i].side === "spec") n++;
      return n;
    },

    leave: function () {
      wantRejoin = false;
      if (isHost && roomCode) broadcast({ type: "system", text: "Host left the room" });
      closeAll();
    },
  };

  global.Net = Net;
})(typeof globalThis !== "undefined" ? globalThis : this);
