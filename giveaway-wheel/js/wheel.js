/*
 * wheel.js - the canvas wheel: layout, rendering, spin animation.
 *
 * Each entrant gets an arc proportional to their entry count, so the visual
 * odds match the mathematical odds. The winner is decided up front by the
 * seeded draw in rng.js; the animation is told where to stop. That ordering is
 * deliberate and disclosed in the README - it keeps the result verifiable
 * rather than dependent on frame timing.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GW = Object.assign(root.GW || {}, { wheel: api });
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TAU = Math.PI * 2;
  var POINTER_ANGLE = -Math.PI / 2; // pointer sits at 12 o'clock

  var PALETTE = [
    '#ff5f6d', '#ffc371', '#47cf73', '#2bc0e4', '#7b6cf6',
    '#f45d9c', '#ffa62b', '#00b8a9', '#4d8bf5', '#b06ff2'
  ];

  function easeOutQuart(t) {
    return 1 - Math.pow(1 - t, 4);
  }

  function truncate(text, max) {
    var s = String(text || '');
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }

  function Wheel(canvas, options) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.options = options || {};
    this.segments = [];
    this.rotation = 0;
    this.spinning = false;
    this.idleRotation = 0;
    this.sound = true;
    this.lastTickSegment = -1;
    this.audioCtx = null;
    this._raf = null;
    this.resize();
  }

  Wheel.prototype.resize = function () {
    var dpr = (typeof self !== 'undefined' && self.devicePixelRatio) || 1;
    var rect = this.canvas.getBoundingClientRect();
    var size = Math.max(240, Math.floor(rect.width || this.canvas.clientWidth || 480));
    this.canvas.width = size * dpr;
    this.canvas.height = size * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.size = size;
    this.center = size / 2;
    this.radius = size / 2 - 14;
    this.draw();
  };

  /**
   * @param {Array} entrants objects with { display, entries }
   */
  Wheel.prototype.setEntrants = function (entrants) {
    var list = entrants || [];
    var total = list.reduce(function (sum, e) { return sum + (e.entries || 1); }, 0);
    var angle = 0;
    var self_ = this;

    this.total = total;
    this.segments = list.map(function (e, i) {
      var weight = (e.entries || 1) / (total || 1);
      var span = weight * TAU;
      var seg = {
        label: e.display || e.username || String(i + 1),
        entries: e.entries || 1,
        start: angle,
        end: angle + span,
        mid: angle + span / 2,
        color: PALETTE[i % PALETTE.length],
        data: e
      };
      angle += span;
      return seg;
    });

    // Avoid the first and last slice sharing a colour where they meet.
    if (this.segments.length > 1) {
      var last = this.segments[this.segments.length - 1];
      if (last.color === this.segments[0].color) {
        last.color = PALETTE[(this.segments.length + 1) % PALETTE.length];
      }
    }

    self_.draw();
  };

  Wheel.prototype.draw = function () {
    var ctx = this.ctx;
    var cx = this.center;
    var cy = this.center;
    var r = this.radius;

    ctx.clearRect(0, 0, this.size, this.size);

    if (!this.segments.length) {
      this._drawEmpty();
      return;
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.rotation);

    var showLabels = this.segments.length <= 60;

    for (var i = 0; i < this.segments.length; i++) {
      var seg = this.segments[i];
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r, seg.start, seg.end);
      ctx.closePath();
      ctx.fillStyle = seg.color;
      ctx.fill();

      if (this.segments.length <= 120) {
        ctx.strokeStyle = 'rgba(9, 12, 24, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      var span = seg.end - seg.start;
      if (showLabels && span > 0.055) {
        ctx.save();
        ctx.rotate(seg.mid);
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        var fontSize = Math.max(10, Math.min(18, r * span * 0.5 + 9));
        ctx.font = '600 ' + fontSize + 'px "Segoe UI", system-ui, sans-serif';
        ctx.fillStyle = 'rgba(12, 14, 26, 0.92)';
        var maxChars = Math.max(4, Math.floor(r / (fontSize * 0.55)));
        ctx.fillText(truncate(seg.label, maxChars), r - 14, 0);
        ctx.restore();
      }
    }

    ctx.restore();

    // Rim
    ctx.beginPath();
    ctx.arc(cx, cy, r + 4, 0, TAU);
    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.stroke();

    this._drawHub();
    this._drawPointer();
  };

  Wheel.prototype._drawEmpty = function () {
    var ctx = this.ctx;
    var cx = this.center;
    ctx.beginPath();
    ctx.arc(cx, cx, this.radius, 0, TAU);
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.fill();
    ctx.setLineDash([8, 10]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = '600 15px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Import comments to build the wheel', cx, cx);
  };

  Wheel.prototype._drawHub = function () {
    var ctx = this.ctx;
    var cx = this.center;
    var hubR = Math.max(30, this.radius * 0.16);

    ctx.beginPath();
    ctx.arc(cx, cx, hubR, 0, TAU);
    ctx.fillStyle = '#0d1120';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.stroke();

    ctx.fillStyle = '#f4f6ff';
    ctx.font = '700 ' + Math.round(hubR * 0.42) + 'px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SPIN', cx, cx);
  };

  Wheel.prototype._drawPointer = function () {
    var ctx = this.ctx;
    var cx = this.center;
    var top = cx - this.radius;

    ctx.beginPath();
    ctx.moveTo(cx, top + 26);
    ctx.lineTo(cx - 15, top - 8);
    ctx.lineTo(cx + 15, top - 8);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 8;
    ctx.fill();
    ctx.shadowBlur = 0;
  };

  /** Index of whichever segment is currently under the pointer. */
  Wheel.prototype.segmentAtPointer = function () {
    if (!this.segments.length) return -1;
    var a = POINTER_ANGLE - this.rotation;
    a = ((a % TAU) + TAU) % TAU;
    for (var i = 0; i < this.segments.length; i++) {
      if (a >= this.segments[i].start && a < this.segments[i].end) return i;
    }
    return this.segments.length - 1;
  };

  Wheel.prototype._tick = function () {
    if (!this.sound) return;
    try {
      if (!this.audioCtx) {
        var Ctor = self.AudioContext || self.webkitAudioContext;
        if (!Ctor) return;
        this.audioCtx = new Ctor();
      }
      var ac = this.audioCtx;
      if (ac.state === 'suspended') ac.resume();
      var osc = ac.createOscillator();
      var gain = ac.createGain();
      osc.type = 'square';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.05, ac.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.05);
      osc.connect(gain).connect(ac.destination);
      osc.start();
      osc.stop(ac.currentTime + 0.05);
    } catch (err) {
      this.sound = false; // audio is a nicety, never a blocker
    }
  };

  /**
   * Animate until `index` sits under the pointer.
   * @param {number}   index    segment to land on
   * @param {number}   duration ms
   * @param {Function} done     called with the segment
   */
  Wheel.prototype.spinTo = function (index, duration, done) {
    if (this.spinning || index < 0 || index >= this.segments.length) return;
    var self_ = this;
    var seg = this.segments[index];
    var ms = duration || 6200;

    var start = this.rotation;
    // Fewer full turns on a short spin, or it just looks like a blur.
    var turns = Math.max(3, Math.round(ms / 1200));
    var target = POINTER_ANGLE - seg.mid;
    while (target <= start + TAU * turns) target += TAU;
    // Nudge inside the slice so the pointer never sits on a boundary.
    var jitter = (seg.end - seg.start) * 0.28;
    target += (Math.random() - 0.5) * jitter;

    var delta = target - start;
    var t0 = null;
    this.spinning = true;
    this.lastTickSegment = this.segmentAtPointer();

    function frame(now) {
      if (t0 === null) t0 = now;
      var p = Math.min(1, (now - t0) / ms);
      self_.rotation = start + delta * easeOutQuart(p);
      self_.draw();

      var current = self_.segmentAtPointer();
      if (current !== self_.lastTickSegment) {
        self_.lastTickSegment = current;
        if (p < 0.985) self_._tick();
      }

      if (p < 1) {
        self_._raf = self.requestAnimationFrame(frame);
      } else {
        self_.rotation = ((target % TAU) + TAU) % TAU;
        self_.spinning = false;
        self_.draw();
        if (done) done(seg);
      }
    }
    this._raf = self.requestAnimationFrame(frame);
  };

  Wheel.prototype.stop = function () {
    if (this._raf) self.cancelAnimationFrame(this._raf);
    this.spinning = false;
  };

  /* --------------------------------------------------------------- confetti */

  function confetti(canvas, durationMs) {
    var ctx = canvas.getContext('2d');
    var dpr = (typeof self !== 'undefined' && self.devicePixelRatio) || 1;
    var w = canvas.clientWidth;
    var h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    var pieces = [];
    for (var i = 0; i < 140; i++) {
      pieces.push({
        x: w / 2 + (Math.random() - 0.5) * w * 0.4,
        y: h / 2 + (Math.random() - 0.5) * 40,
        vx: (Math.random() - 0.5) * 9,
        vy: Math.random() * -11 - 3,
        size: Math.random() * 7 + 4,
        color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
        spin: (Math.random() - 0.5) * 0.3,
        angle: Math.random() * TAU
      });
    }

    var end = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + (durationMs || 2600);

    function frame(now) {
      ctx.clearRect(0, 0, w, h);
      pieces.forEach(function (p) {
        p.vy += 0.32;
        p.x += p.vx;
        p.y += p.vy;
        p.angle += p.spin;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx.restore();
      });
      if (now < end) self.requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, w, h);
    }
    self.requestAnimationFrame(frame);
  }

  return { Wheel: Wheel, confetti: confetti, PALETTE: PALETTE };
});
