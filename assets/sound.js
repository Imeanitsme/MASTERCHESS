/* ==========================================================================
 * sound.js — synthesized chess sounds (WebAudio, no audio files)
 *
 * Sounds: move, capture, check, castle, promote, start, end, illegal,
 * notify (chat/draw offer), low-clock tick.
 *
 * Classic <script>; exposes window.Sound.
 * ========================================================================== */
(function (global) {
  "use strict";

  var ctx = null;
  var master = null;
  var enabled = true;
  var volume = 0.6;
  var lastTickAt = 0;

  function ensure() {
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume();
      return ctx;
    }
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
    return ctx;
  }

  function gain(v, when) {
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.connect(master);
    return g;
  }

  /** short percussive "thock": filtered noise burst + body sine */
  function thock(when, opts) {
    opts = opts || {};
    var dur = opts.dur || 0.09;
    var freq = opts.freq || 340;
    var vol = opts.vol == null ? 0.9 : opts.vol;
    var noiseVol = opts.noise == null ? 0.5 : opts.noise;

    // noise transient
    var len = Math.floor(ctx.sampleRate * dur);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2);
    }
    var src = ctx.createBufferSource();
    src.buffer = buf;
    var bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = opts.filter || 1400;
    bp.Q.value = 1.1;
    var ng = gain(0, when);
    ng.gain.setValueAtTime(noiseVol * vol, when);
    src.connect(bp).connect(ng);
    src.start(when);
    src.stop(when + dur + 0.02);

    // body
    var osc = ctx.createOscillator();
    osc.type = opts.wave || "sine";
    osc.frequency.setValueAtTime(freq, when);
    osc.frequency.exponentialRampToValueAtTime(Math.max(60, freq * 0.55), when + dur);
    var og = gain(0, when);
    og.gain.setValueAtTime(vol * 0.55, when);
    og.gain.exponentialRampToValueAtTime(0.001, when + dur + 0.03);
    osc.connect(og);
    osc.start(when);
    osc.stop(when + dur + 0.05);
  }

  /** simple pitched blip */
  function blip(when, freq, dur, vol, type) {
    var osc = ctx.createOscillator();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, when);
    var g = gain(0, when);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(vol, when + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, when + dur);
    osc.connect(g);
    osc.start(when);
    osc.stop(when + dur + 0.03);
  }

  function play(fn) {
    if (!enabled) return;
    if (!ensure()) return;
    try {
      fn(ctx.currentTime + 0.005);
    } catch (e) { /* audio must never break the game */ }
  }

  var Sound = {
    unlock: function () { ensure(); },

    setEnabled: function (v) {
      enabled = !!v;
      if (enabled) ensure();
    },
    isEnabled: function () { return enabled; },

    setVolume: function (v) {
      volume = Math.max(0, Math.min(1, v));
      if (master) master.gain.value = volume;
    },
    getVolume: function () { return volume; },

    move: function () {
      play(function (t) { thock(t, { freq: 320, filter: 1300, vol: 0.75 }); });
    },

    capture: function () {
      play(function (t) { thock(t, { freq: 240, filter: 900, noise: 0.75, vol: 0.95, dur: 0.12 }); });
    },

    check: function () {
      play(function (t) {
        thock(t, { freq: 300, vol: 0.7 });
        blip(t + 0.07, 880, 0.12, 0.28, "triangle");
        blip(t + 0.15, 1174, 0.14, 0.24, "triangle");
      });
    },

    castle: function () {
      play(function (t) {
        thock(t, { freq: 320, vol: 0.7 });
        thock(t + 0.075, { freq: 260, filter: 1000, vol: 0.65 });
      });
    },

    promote: function () {
      play(function (t) {
        blip(t, 523, 0.1, 0.3, "triangle");
        blip(t + 0.09, 659, 0.1, 0.3, "triangle");
        blip(t + 0.18, 784, 0.16, 0.34, "triangle");
      });
    },

    start: function () {
      play(function (t) {
        blip(t, 523, 0.12, 0.26, "triangle");
        blip(t + 0.1, 659, 0.12, 0.26, "triangle");
        blip(t + 0.2, 1047, 0.2, 0.3, "triangle");
      });
    },

    end: function () {
      play(function (t) {
        blip(t, 659, 0.16, 0.3, "triangle");
        blip(t + 0.15, 523, 0.16, 0.3, "triangle");
        blip(t + 0.3, 392, 0.34, 0.32, "triangle");
      });
    },

    win: function () {
      play(function (t) {
        blip(t, 523, 0.13, 0.3, "triangle");
        blip(t + 0.13, 659, 0.13, 0.3, "triangle");
        blip(t + 0.26, 784, 0.13, 0.3, "triangle");
        blip(t + 0.39, 1047, 0.3, 0.34, "triangle");
      });
    },

    illegal: function () {
      play(function (t) {
        blip(t, 160, 0.14, 0.3, "square");
        blip(t + 0.06, 120, 0.16, 0.26, "square");
      });
    },

    notify: function () {
      play(function (t) {
        blip(t, 784, 0.1, 0.26, "sine");
        blip(t + 0.1, 1047, 0.16, 0.26, "sine");
      });
    },

    /** clock tick — throttled, only while time is running low */
    tick: function () {
      var now = Date.now();
      if (now - lastTickAt < 900) return;
      lastTickAt = now;
      play(function (t) { blip(t, 1500, 0.035, 0.1, "square"); });
    },
  };

  global.Sound = Sound;
})(typeof globalThis !== "undefined" ? globalThis : this);
