/*
 * rng.js - deterministic randomness + hashing for provably-fair draws.
 *
 * Everything here is pure and synchronous so the browser and the Node test
 * suite produce byte-identical results. That is the whole point: a viewer who
 * knows the seed and the entrant list can recompute the winner themselves.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GW = Object.assign(root.GW || {}, { rng: api });
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------------------------------------------------------------- SHA-256 */

  var K = [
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
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function utf8Bytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        var c2 = str.charCodeAt(i + 1);
        var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        i++;
        out.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return out;
  }

  function rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  /** Hex SHA-256 of a string. Pure JS so it works offline and in Node alike. */
  function sha256Hex(message) {
    var bytes = utf8Bytes(String(message));
    var bitLen = bytes.length * 8;

    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    // 64-bit big-endian length; messages here are far below 2^32 bits.
    bytes.push(0, 0, 0, 0);
    bytes.push((bitLen >>> 24) & 0xff, (bitLen >>> 16) & 0xff, (bitLen >>> 8) & 0xff, bitLen & 0xff);

    var h = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];
    var w = new Array(64);

    for (var off = 0; off < bytes.length; off += 64) {
      for (var i = 0; i < 16; i++) {
        w[i] =
          (bytes[off + i * 4] << 24) |
          (bytes[off + i * 4 + 1] << 16) |
          (bytes[off + i * 4 + 2] << 8) |
          bytes[off + i * 4 + 3];
      }
      for (i = 16; i < 64; i++) {
        var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        var s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }

      var a = h[0], b = h[1], c = h[2], d = h[3];
      var e = h[4], f = h[5], g = h[6], hh = h[7];

      for (i = 0; i < 64; i++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;

        hh = g; g = f; f = e;
        e = (d + t1) | 0;
        d = c; c = b; b = a;
        a = (t1 + t2) | 0;
      }

      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0;
      h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0;
      h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
    }

    var out = '';
    for (i = 0; i < 8; i++) out += ('00000000' + (h[i] >>> 0).toString(16)).slice(-8);
    return out;
  }

  /* -------------------------------------------------------------- generator */

  /** mulberry32 - small, fast, good enough for a draw and fully reproducible. */
  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Build a generator from any string. The seed is folded through SHA-256 so
   * that "1" and "2" produce completely unrelated streams.
   */
  function createRng(seedString) {
    var hex = sha256Hex(String(seedString));
    var state = parseInt(hex.slice(0, 8), 16) >>> 0;
    var gen = mulberry32(state);
    // Discard a few values; the first output of a freshly seeded PRNG is the
    // most correlated with the seed.
    for (var i = 0; i < 8; i++) gen();
    return gen;
  }

  var SEED_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

  /** Human-readable random seed (no look-alike characters). */
  function randomSeed(length) {
    var n = length || 12;
    var out = '';
    var bytes;
    if (typeof self !== 'undefined' && self.crypto && self.crypto.getRandomValues) {
      bytes = new Uint8Array(n);
      self.crypto.getRandomValues(bytes);
    } else {
      bytes = [];
      for (var i = 0; i < n; i++) bytes.push(Math.floor(Math.random() * 256));
    }
    for (var j = 0; j < n; j++) {
      out += SEED_ALPHABET[bytes[j] % SEED_ALPHABET.length];
      if (j % 4 === 3 && j !== n - 1) out += '-';
    }
    return out;
  }

  /* ------------------------------------------------------------- draw logic */

  /**
   * Canonical, order-independent fingerprint of the entrant pool. Two hosts
   * with the same entrants get the same hash regardless of import order.
   */
  function entrantsFingerprint(entrants) {
    var lines = entrants
      .map(function (e) { return e.key + ':' + e.entries; })
      .sort();
    return sha256Hex(lines.join('\n'));
  }

  /**
   * Commitment the host publishes *before* the draw. Revealing the seed
   * afterwards lets anyone verify the winner was not cherry-picked.
   */
  function commitment(seed, entrants) {
    return sha256Hex(seed + '|' + entrantsFingerprint(entrants));
  }

  /** Weighted pick: an entrant with 3 entries is 3x as likely as one with 1. */
  function weightedPick(entrants, rand) {
    var total = entrants.reduce(function (sum, e) { return sum + e.entries; }, 0);
    if (total <= 0) return -1;
    var roll = rand() * total;
    var acc = 0;
    for (var i = 0; i < entrants.length; i++) {
      acc += entrants[i].entries;
      if (roll < acc) return i;
    }
    return entrants.length - 1;
  }

  /**
   * Draw `count` distinct winners in order. Each winner is removed from the
   * pool before the next draw, so nobody wins twice.
   */
  function drawWinners(entrants, seed, count) {
    var rand = createRng(seed);
    var pool = entrants.slice();
    var winners = [];
    var n = Math.min(count || 1, pool.length);
    for (var i = 0; i < n; i++) {
      var idx = weightedPick(pool, rand);
      if (idx < 0) break;
      winners.push(pool[idx]);
      pool.splice(idx, 1);
    }
    return winners;
  }

  return {
    sha256Hex: sha256Hex,
    mulberry32: mulberry32,
    createRng: createRng,
    randomSeed: randomSeed,
    entrantsFingerprint: entrantsFingerprint,
    commitment: commitment,
    weightedPick: weightedPick,
    drawWinners: drawWinners
  };
});
