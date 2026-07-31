const test = require('node:test');
const assert = require('node:assert');
const parser = require('../js/parser.js');

test('parses "handle: comment" lines', () => {
  const result = parser.parse('maria.k: @ana @luis in!\n@jon_doe: @sam @kate done', 'instagram');
  assert.strictEqual(result.format, 'lines');
  assert.strictEqual(result.rows.length, 2);
  assert.strictEqual(result.rows[0].username, 'maria.k');
  assert.deepStrictEqual(result.rows[0].mentions, ['ana', 'luis']);
  assert.strictEqual(result.rows[1].username, 'jon_doe');
});

test('accepts dash, pipe and tab separators', () => {
  const result = parser.parse(
    'a_user — @x @y one\nb_user | @x @y two\nc_user\t@x @y three',
    'instagram'
  );
  assert.strictEqual(result.rows.length, 3);
  assert.deepStrictEqual(result.rows.map((r) => r.username), ['a_user', 'b_user', 'c_user']);
});

test('parses Facebook display names with spaces', () => {
  const result = parser.parse('Anna Berg: @Tom @Lena entering!\nMarco Silva: @Rita @Pedro done', 'facebook');
  assert.strictEqual(result.rows.length, 2);
  assert.strictEqual(result.rows[0].username, 'anna berg');
  assert.strictEqual(result.rows[0].display, 'Anna Berg');
  assert.deepStrictEqual(result.rows[0].mentions, ['tom', 'lena']);
  assert.strictEqual(result.rows[0].platform, 'facebook');
});

test('a clean strict paste is never reinterpreted by the loose reader', () => {
  const result = parser.parse('user_one: hey look: a colon\nuser_two: @a @b in', 'instagram');
  assert.strictEqual(result.format, 'lines');
  assert.strictEqual(result.rows[0].username, 'user_one');
  assert.strictEqual(result.rows[0].comment, 'hey look: a colon');
});

test('parses a raw browser copy/paste block, dropping UI noise', () => {
  const pasted = [
    'maria.k',
    '2 h',
    '@ana @luis this is amazing 🔥',
    'Reply',
    '3 likes',
    'jon_doe',
    '1 d',
    '@sam @kate entered!',
    'Reply',
    'See translation'
  ].join('\n');

  const result = parser.parse(pasted, 'instagram');
  assert.strictEqual(result.format, 'blocks');
  assert.strictEqual(result.rows.length, 2);
  assert.strictEqual(result.rows[0].username, 'maria.k');
  assert.strictEqual(result.rows[0].comment, '@ana @luis this is amazing 🔥');
  assert.strictEqual(result.rows[1].username, 'jon_doe');
});

test('parses CSV with username and comment columns', () => {
  const csv = [
    'username,comment,timestamp',
    'maria.k,"@ana @luis wow, amazing",2026-05-01',
    'jon_doe,@sam @kate done,2026-05-02'
  ].join('\n');

  const result = parser.parse(csv, 'facebook');
  assert.strictEqual(result.format, 'csv');
  assert.strictEqual(result.rows.length, 2);
  assert.strictEqual(result.rows[0].comment, '@ana @luis wow, amazing');
  assert.strictEqual(result.rows[0].timestamp, '2026-05-01');
});

test('parses Graph API style JSON, including nested from.username', () => {
  const json = JSON.stringify({
    data: [
      { from: { username: 'maria.k' }, text: '@ana @luis in' },
      { username: 'jon_doe', message: '@sam @kate done' }
    ]
  });

  const result = parser.parse(json, 'instagram');
  assert.strictEqual(result.format, 'json');
  assert.strictEqual(result.rows.length, 2);
  assert.strictEqual(result.rows[0].username, 'maria.k');
  assert.strictEqual(result.rows[1].comment, '@sam @kate done');
});

test('malformed JSON falls back to text parsing instead of throwing', () => {
  const result = parser.parse('[not really json\nuser_a: @x @y hi', 'instagram');
  assert.notStrictEqual(result.format, 'json');
  assert.ok(result.rows.length >= 1);
});

test('unreadable lines are reported, not silently dropped', () => {
  const result = parser.parse('user_a: @x @y ok\n???!!!\n@@@', 'instagram');
  assert.strictEqual(result.rows.length, 1);
  assert.ok(result.skipped.length >= 1);
});

test('mentions are de-duplicated but raw repeats stay countable', () => {
  const result = parser.parse('spammer: @bob @bob @bob', 'instagram');
  assert.deepStrictEqual(result.rows[0].mentions, ['bob']);
  assert.strictEqual(result.rows[0].rawMentionCount, 3);
});

test('handles are normalized consistently', () => {
  assert.strictEqual(parser.normalizeHandle('@Maria.K'), 'maria.k');
  assert.strictEqual(parser.normalizeHandle('  Anna   Berg '), 'anna berg');
  assert.strictEqual(parser.normalizeHandle('@bob,'), 'bob');
});

test('handle lists accept commas, newlines and @ prefixes', () => {
  const list = parser.parseHandleList('@maria.k, jon_doe\n@MARIA.K\n\nsam.t');
  assert.deepStrictEqual(list, ['maria.k', 'jon_doe', 'sam.t']);
});

test('empty input is not an error', () => {
  const result = parser.parse('   ', 'instagram');
  assert.strictEqual(result.rows.length, 0);
  assert.strictEqual(result.format, 'empty');
});
