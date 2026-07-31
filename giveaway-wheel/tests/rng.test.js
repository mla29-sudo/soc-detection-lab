const test = require('node:test');
const assert = require('node:assert');
const rng = require('../js/rng.js');

const pool = (n) => Array.from({ length: n }, (_, i) => ({
  key: 'user' + i, display: 'user' + i, entries: 1
}));

test('sha256 matches the published test vectors', () => {
  assert.strictEqual(
    rng.sha256Hex(''),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  );
  assert.strictEqual(
    rng.sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  );
  assert.strictEqual(
    rng.sha256Hex('The quick brown fox jumps over the lazy dog'),
    'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592'
  );
});

test('sha256 handles multi-byte characters', () => {
  assert.strictEqual(rng.sha256Hex('héllo 🎡').length, 64);
  assert.notStrictEqual(rng.sha256Hex('héllo'), rng.sha256Hex('hello'));
});

test('the same seed always produces the same stream', () => {
  const a = rng.createRng('SEED-123');
  const b = rng.createRng('SEED-123');
  for (let i = 0; i < 50; i++) assert.strictEqual(a(), b());
});

test('different seeds diverge', () => {
  const a = rng.createRng('1');
  const b = rng.createRng('2');
  assert.notStrictEqual(a(), b());
});

test('generated values stay in [0, 1)', () => {
  const rand = rng.createRng('range-check');
  for (let i = 0; i < 5000; i++) {
    const v = rand();
    assert.ok(v >= 0 && v < 1, `out of range: ${v}`);
  }
});

test('the entrant fingerprint ignores import order', () => {
  const a = [{ key: 'a', entries: 2 }, { key: 'b', entries: 1 }];
  const b = [{ key: 'b', entries: 1 }, { key: 'a', entries: 2 }];
  assert.strictEqual(rng.entrantsFingerprint(a), rng.entrantsFingerprint(b));
});

test('the fingerprint changes when entry weights change', () => {
  const a = [{ key: 'a', entries: 2 }];
  const b = [{ key: 'a', entries: 3 }];
  assert.notStrictEqual(rng.entrantsFingerprint(a), rng.entrantsFingerprint(b));
});

test('the commitment binds both the seed and the pool', () => {
  const entrants = pool(3);
  const base = rng.commitment('seed-a', entrants);
  assert.strictEqual(base.length, 64);
  assert.notStrictEqual(base, rng.commitment('seed-b', entrants));
  assert.notStrictEqual(base, rng.commitment('seed-a', pool(4)));
});

test('a draw is reproducible from its seed', () => {
  const entrants = pool(40);
  const first = rng.drawWinners(entrants, 'REPLAY-ME', 3).map((w) => w.key);
  const second = rng.drawWinners(entrants, 'REPLAY-ME', 3).map((w) => w.key);
  assert.deepStrictEqual(first, second);
});

test('nobody wins twice', () => {
  const winners = rng.drawWinners(pool(10), 'no-dupes', 10).map((w) => w.key);
  assert.strictEqual(new Set(winners).size, 10);
});

test('asking for more winners than entrants returns everyone once', () => {
  const winners = rng.drawWinners(pool(3), 'too-many', 99);
  assert.strictEqual(winners.length, 3);
});

test('drawing from an empty pool returns nothing', () => {
  assert.deepStrictEqual(rng.drawWinners([], 'empty', 1), []);
});

test('extra entries really do increase the odds', () => {
  const entrants = [
    { key: 'heavy', display: 'heavy', entries: 9 },
    { key: 'light', display: 'light', entries: 1 }
  ];

  let heavyWins = 0;
  const trials = 4000;
  for (let i = 0; i < trials; i++) {
    if (rng.drawWinners(entrants, 'trial-' + i, 1)[0].key === 'heavy') heavyWins++;
  }
  const share = heavyWins / trials;
  assert.ok(share > 0.86 && share < 0.94, `expected ~0.90, got ${share}`);
});

test('equal entries give a roughly uniform distribution', () => {
  const entrants = pool(4);
  const counts = { user0: 0, user1: 0, user2: 0, user3: 0 };
  const trials = 8000;
  for (let i = 0; i < trials; i++) {
    counts[rng.drawWinners(entrants, 'uniform-' + i, 1)[0].key]++;
  }
  Object.keys(counts).forEach((key) => {
    const share = counts[key] / trials;
    assert.ok(share > 0.22 && share < 0.28, `${key} share was ${share}`);
  });
});

test('generated seeds are unique and readable', () => {
  const seeds = new Set();
  for (let i = 0; i < 200; i++) seeds.add(rng.randomSeed());
  assert.strictEqual(seeds.size, 200);
  assert.match(rng.randomSeed(12), /^[A-Z0-9-]+$/);
});
