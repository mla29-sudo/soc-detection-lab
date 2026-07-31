const test = require('node:test');
const assert = require('node:assert');
const parser = require('../js/parser.js');
const rules = require('../js/rules.js');

function rows(text, platform) {
  return parser.parse(text, platform || 'instagram').rows;
}

function reasonsFor(result, handle) {
  return result.rejected.filter((r) => r.username === handle).map((r) => r.reason);
}

test('requires the announced number of tags', () => {
  const result = rules.evaluate(
    rows('good_user: @a @b in!\nshort_user: @a only one'),
    { minTags: 2 }
  );
  assert.strictEqual(result.entrants.length, 1);
  assert.strictEqual(result.entrants[0].username, 'good_user');
  assert.deepStrictEqual(reasonsFor(result, 'short_user'), [rules.REASONS.notEnoughTags]);
});

test('repeated tags do not satisfy the tag count', () => {
  const result = rules.evaluate(rows('spammer: @bob @bob @bob'), { minTags: 2, uniqueTags: true });
  assert.strictEqual(result.entrants.length, 0);
  assert.deepStrictEqual(reasonsFor(result, 'spammer'), [rules.REASONS.duplicateTags]);
});

test('repeated tags are allowed when uniqueTags is off', () => {
  const result = rules.evaluate(rows('spammer: @bob @bob'), { minTags: 2, uniqueTags: false });
  assert.strictEqual(result.entrants.length, 1);
});

test('tagging yourself does not count toward the total', () => {
  const result = rules.evaluate(rows('selfie: @selfie @friend in'), { minTags: 2 });
  assert.strictEqual(result.entrants.length, 0);
  assert.deepStrictEqual(reasonsFor(result, 'selfie'), [rules.REASONS.notEnoughTags]);
});

test('required keyword must appear outside the mentions', () => {
  const config = { minTags: 2, requiredKeywords: ['done'] };
  const ok = rules.evaluate(rows('a_user: @x @y done!'), config);
  assert.strictEqual(ok.entrants.length, 1);

  // "done" only appearing inside a handle must not satisfy the rule.
  const sneaky = rules.evaluate(rows('b_user: @x @y_done'), config);
  assert.strictEqual(sneaky.entrants.length, 0);
  assert.deepStrictEqual(reasonsFor(sneaky, 'b_user'), [rules.REASONS.missingKeyword]);
});

test('requireAllKeywords demands every keyword', () => {
  const input = rows('a_user: @x @y done\nb_user: @x @y done and liked');
  const any = rules.evaluate(input, { minTags: 2, requiredKeywords: ['done', 'liked'] });
  assert.strictEqual(any.entrants.length, 2);

  const all = rules.evaluate(input, {
    minTags: 2, requiredKeywords: ['done', 'liked'], requireAllKeywords: true
  });
  assert.strictEqual(all.entrants.length, 1);
  assert.strictEqual(all.entrants[0].username, 'b_user');
});

test('banned words disqualify a comment', () => {
  const result = rules.evaluate(rows('a_user: @x @y follow4follow'), {
    minTags: 2, bannedKeywords: ['follow4follow']
  });
  assert.strictEqual(result.entrants.length, 0);
  assert.deepStrictEqual(reasonsFor(result, 'a_user'), [rules.REASONS.bannedKeyword]);
});

test('like and follow lists gate entry when required', () => {
  const input = rows('a_user: @x @y in\nb_user: @x @y in');

  const liked = rules.evaluate(input, { minTags: 2, requireLike: true, likers: ['@A_User'] });
  assert.deepStrictEqual(liked.entrants.map((e) => e.username), ['a_user']);
  assert.deepStrictEqual(reasonsFor(liked, 'b_user'), [rules.REASONS.notLiked]);

  const followed = rules.evaluate(input, { minTags: 2, requireFollow: true, followers: ['b_user'] });
  assert.deepStrictEqual(followed.entrants.map((e) => e.username), ['b_user']);
});

test('blocklisted accounts never enter', () => {
  const result = rules.evaluate(rows('the_brand: @x @y good luck all'), {
    minTags: 2, blocklist: ['@the_brand']
  });
  assert.strictEqual(result.entrants.length, 0);
  assert.deepStrictEqual(reasonsFor(result, 'the_brand'), [rules.REASONS.blocked]);
});

test('per-user mode gives one entry no matter how many comments', () => {
  const result = rules.evaluate(
    rows('a_user: @x @y one\na_user: @p @q two\na_user: @m @n three'),
    { minTags: 2, entryMode: 'per-user' }
  );
  assert.strictEqual(result.entrants.length, 1);
  assert.strictEqual(result.entrants[0].entries, 1);
  assert.strictEqual(result.entrants[0].qualifying, 3);
});

test('capped mode limits extra entries', () => {
  const result = rules.evaluate(
    rows('a_user: @x @y one\na_user: @p @q two\na_user: @m @n three\na_user: @r @s four'),
    { minTags: 2, entryMode: 'capped', maxEntriesPerUser: 3 }
  );
  assert.strictEqual(result.entrants[0].entries, 3);
  assert.strictEqual(result.entrants[0].cappedFrom, 4);
});

test('per-comment mode weights entries by qualifying comments', () => {
  const result = rules.evaluate(
    rows('a_user: @x @y one\na_user: @p @q two\nb_user: @m @n one'),
    { minTags: 2, entryMode: 'per-comment' }
  );
  const a = result.entrants.find((e) => e.username === 'a_user');
  assert.strictEqual(a.entries, 2);
  assert.strictEqual(result.stats.totalEntries, 3);
});

test('extra entries must tag different friends', () => {
  const result = rules.evaluate(
    rows('a_user: @x @y first\na_user: @y @x same friends again'),
    { minTags: 2, entryMode: 'capped', requireDistinctTagSets: true }
  );
  assert.strictEqual(result.entrants[0].entries, 1);
  assert.deepStrictEqual(reasonsFor(result, 'a_user'), [rules.REASONS.repeatTagSet]);
});

test('identical repeated comments are ignored', () => {
  const result = rules.evaluate(
    rows('a_user: @x @y in\na_user: @x @y in'),
    { minTags: 2, entryMode: 'per-comment', ignoreDuplicateComments: true, requireDistinctTagSets: false }
  );
  assert.strictEqual(result.entrants[0].entries, 1);
  assert.deepStrictEqual(reasonsFor(result, 'a_user'), [rules.REASONS.duplicateComment]);
});

test('the same handle on both platforms is one entrant when merging', () => {
  const input = rows('lucy: @x @y ig entry', 'instagram')
    .concat(rows('lucy: @p @q fb entry', 'facebook'));

  const merged = rules.evaluate(input, { minTags: 2, mergePlatforms: true, entryMode: 'per-user' });
  assert.strictEqual(merged.entrants.length, 1);
  assert.deepStrictEqual(merged.entrants[0].platforms, ['instagram', 'facebook']);

  const split = rules.evaluate(input, { minTags: 2, mergePlatforms: false, entryMode: 'per-user' });
  assert.strictEqual(split.entrants.length, 2);
});

test('requireBothPlatforms filters single-platform entrants', () => {
  const input = rows('lucy: @x @y ig', 'instagram')
    .concat(rows('lucy: @p @q fb', 'facebook'))
    .concat(rows('solo: @x @y ig only', 'instagram'));

  const result = rules.evaluate(input, {
    minTags: 2, mergePlatforms: true, requireBothPlatforms: true, entryMode: 'per-user'
  });
  assert.deepStrictEqual(result.entrants.map((e) => e.username), ['lucy']);
  assert.deepStrictEqual(reasonsFor(result, 'solo'), [rules.REASONS.onePlatformOnly]);
});

test('cross-platform bonus entries are added', () => {
  const input = rows('lucy: @x @y ig', 'instagram').concat(rows('lucy: @p @q fb', 'facebook'));
  const result = rules.evaluate(input, {
    minTags: 2, entryMode: 'per-user', bonusForBothPlatforms: 2
  });
  assert.strictEqual(result.entrants[0].entries, 3);
});

test('stats summarise the draw', () => {
  const result = rules.evaluate(
    rows('a_user: @x @y in\nb_user: @x nope\nc_user: no tags'),
    { minTags: 2 }
  );
  assert.strictEqual(result.stats.commentsParsed, 3);
  assert.strictEqual(result.stats.entrants, 1);
  assert.strictEqual(result.stats.rejectedComments, 2);
  assert.strictEqual(result.stats.reasonCounts[rules.REASONS.notEnoughTags], 2);
});

test('odds are proportional to entries', () => {
  const result = rules.evaluate(
    rows('a_user: @x @y one\na_user: @p @q two\nb_user: @m @n one'),
    { minTags: 2, entryMode: 'per-comment' }
  );
  const a = result.entrants.find((e) => e.username === 'a_user');
  assert.ok(Math.abs(rules.oddsFor(a, result.stats.totalEntries) - 66.667) < 0.01);
});

test('an empty comment list produces an empty pool, not a crash', () => {
  const result = rules.evaluate([], {});
  assert.deepStrictEqual(result.entrants, []);
  assert.strictEqual(result.stats.totalEntries, 0);
});
