const test = require('node:test');
const assert = require('node:assert');
const graph = require('../js/graph.js');
const parser = require('../js/parser.js');
const rules = require('../js/rules.js');

/* ------------------------------------------------------------- URL parsing */

test('recognises Instagram post, reel and tv links', () => {
  ['https://www.instagram.com/p/CxYz123_-a/',
   'https://instagram.com/reel/CxYz123_-a',
   'https://www.instagram.com/tv/CxYz123_-a/?utm_source=ig_web'
  ].forEach((url) => {
    const r = graph.parsePostUrl(url);
    assert.strictEqual(r.platform, 'instagram', url);
    assert.strictEqual(r.shortcode, 'CxYz123_-a', url);
    assert.ok(r.resolvable);
  });
});

test('builds a full post id from a Facebook permalink', () => {
  const r = graph.parsePostUrl('https://www.facebook.com/permalink.php?story_fbid=555&id=999');
  assert.strictEqual(r.platform, 'facebook');
  assert.strictEqual(r.postId, '999_555');
  assert.ok(r.resolvable);
});

test('recognises Facebook /posts/ and /videos/ links as partial ids', () => {
  const posts = graph.parsePostUrl('https://www.facebook.com/MyPage/posts/12345');
  assert.strictEqual(posts.platform, 'facebook');
  assert.strictEqual(posts.kind, 'partialPostId');
  assert.strictEqual(posts.postId, '12345');

  const video = graph.parsePostUrl('https://www.facebook.com/MyPage/videos/67890');
  assert.strictEqual(video.postId, '67890');
});

test('flags Facebook /share/ links as unresolvable with an explanation', () => {
  const r = graph.parsePostUrl('https://www.facebook.com/share/p/AbC123/');
  assert.strictEqual(r.platform, 'facebook');
  assert.strictEqual(r.resolvable, false);
  assert.match(r.note, /address bar|pick it/i);
});

test('rejects non-post links with a reason instead of guessing', () => {
  const profile = graph.parsePostUrl('https://www.instagram.com/someuser/');
  assert.strictEqual(profile.resolvable, false);
  assert.ok(profile.note);

  const other = graph.parsePostUrl('https://example.com/p/abc');
  assert.strictEqual(other.platform, null);

  assert.strictEqual(graph.parsePostUrl('').kind, 'empty');
});

/* ------------------------------------------------------- response mapping */

test('flattens Instagram comments and their replies into one list', () => {
  const rows = graph.flattenInstagram([
    { id: '1', username: 'maria.k', text: '@ana @luis in!', timestamp: '2026-07-20T10:00:00+0000',
      replies: { data: [{ id: '2', username: 'ana', text: '@maria.k thanks!', timestamp: '2026-07-20T10:05:00+0000' }] } },
    { id: '3', username: 'jon_doe', text: '@sam @kate done' }
  ]);

  assert.strictEqual(rows.length, 3);
  assert.deepStrictEqual(rows.map((r) => r.username), ['maria.k', 'ana', 'jon_doe']);
  assert.ok(rows.every((r) => r.platform === 'instagram'));
});

test('Facebook comments without an author survive as anonymous rows', () => {
  const rows = graph.flattenFacebook([
    { id: '1', message: '@Tom @Lena in', from: { id: '9', name: 'Anna Berg' } },
    { id: '2', message: '@a @b me too' }
  ]);

  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].username, 'Anna Berg');
  assert.strictEqual(rows[1].username, null);
  assert.strictEqual(graph.countAnonymous(rows), 1);
});

test('fetched rows round-trip through the existing parser and rules', () => {
  const rows = graph.flattenInstagram([
    { username: 'maria.k', text: '@ana @luis in!' },
    { username: 'jon_doe', text: '@sam @kate done' },
    { username: 'quiet_carl', text: 'love this' }
  ]);

  const text = graph.toImportText(rows);
  const parsed = parser.parse(text, 'instagram');
  assert.strictEqual(parsed.rows.length, 3);

  const result = rules.evaluate(parsed.rows, { minTags: 2 });
  assert.deepStrictEqual(result.entrants.map((e) => e.username), ['maria.k', 'jon_doe']);
  assert.strictEqual(result.rejected.length, 1);
});

test('newlines inside a comment are flattened so one comment stays one line', () => {
  const text = graph.toImportText([{ username: 'multi', comment: '@a @b\nsecond line\n\nthird' }]);
  assert.strictEqual(text.split('\n').length, 1);
  assert.strictEqual(text, 'multi: @a @b second line third');
});

test('anonymous rows are excluded from the import text', () => {
  const text = graph.toImportText([
    { username: 'named', comment: '@a @b' },
    { username: null, comment: '@c @d' }
  ]);
  assert.strictEqual(text, 'named: @a @b');
});

/* -------------------------------------------------------------- requests */

test('buildUrl versions the path and encodes params', () => {
  const url = graph.buildUrl('123/comments', { access_token: 'a b&c', limit: 50, empty: '' });
  assert.ok(url.startsWith('https://graph.facebook.com/' + graph.VERSION + '/123/comments?'));
  assert.ok(url.includes('access_token=a%20b%26c'));
  assert.ok(url.includes('limit=50'));
  assert.ok(!url.includes('empty='), 'blank params should be dropped');
});

function fakeFetch(pages) {
  let i = 0;
  return () => {
    const body = pages[i++];
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  };
}

test('requestAll follows paging.next until it runs out', async () => {
  const impl = fakeFetch([
    { data: [{ id: '1' }, { id: '2' }], paging: { next: 'https://graph.facebook.com/next1' } },
    { data: [{ id: '3' }], paging: { next: 'https://graph.facebook.com/next2' } },
    { data: [{ id: '4' }] }
  ]);

  const seen = [];
  const all = await graph.requestAll('https://graph.facebook.com/start', impl, (n) => seen.push(n));
  assert.deepStrictEqual(all.map((d) => d.id), ['1', '2', '3', '4']);
  assert.deepStrictEqual(seen, [2, 3, 4]);
});

test('requestAll stops at the page cap instead of looping forever', async () => {
  const impl = () => Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve({ data: [{ id: 'x' }], paging: { next: 'https://graph.facebook.com/again' } })
  });
  const all = await graph.requestAll('https://graph.facebook.com/start', impl, null, 5);
  assert.strictEqual(all.length, 5);
});

test('a Graph error payload becomes a readable exception', async () => {
  const impl = () => Promise.resolve({
    ok: false,
    status: 400,
    json: () => Promise.resolve({
      error: { message: 'Invalid OAuth access token.', type: 'OAuthException', code: 190 }
    })
  });

  await assert.rejects(
    () => graph.request('https://graph.facebook.com/me', impl),
    (err) => {
      assert.strictEqual(err.name, 'GraphError');
      assert.strictEqual(err.message, 'Invalid OAuth access token.');
      assert.strictEqual(err.detail.code, 190);
      return true;
    }
  );
});

test('listAccounts surfaces the linked Instagram account', async () => {
  const impl = fakeFetch([{
    data: [
      { id: 'p1', name: 'My Page', access_token: 'pagetok',
        instagram_business_account: { id: 'ig1', username: 'mybrand' } },
      { id: 'p2', name: 'Other Page', access_token: 'tok2' }
    ]
  }]);

  const accounts = await graph.listAccounts('usertok', impl);
  assert.strictEqual(accounts.length, 2);
  assert.strictEqual(accounts[0].instagram.username, 'mybrand');
  assert.strictEqual(accounts[0].pageToken, 'pagetok');
  assert.strictEqual(accounts[1].instagram, null);
});

test('findInstagramMedia matches the pasted shortcode against permalinks', async () => {
  const impl = fakeFetch([{
    data: [
      { id: 'm1', permalink: 'https://www.instagram.com/p/AAAA111/', caption: 'older' },
      { id: 'm2', permalink: 'https://www.instagram.com/p/BBBB222/', caption: 'the giveaway' }
    ]
  }]);

  const found = await graph.findInstagramMedia('ig1', 'BBBB222', 'tok', impl);
  assert.strictEqual(found.match.id, 'm2');
  assert.strictEqual(found.candidates.length, 2);
});

test('findInstagramMedia reports no match rather than a wrong one', async () => {
  const impl = fakeFetch([{ data: [{ id: 'm1', permalink: 'https://www.instagram.com/p/AAAA111/' }] }]);
  const found = await graph.findInstagramMedia('ig1', 'ZZZZ999', 'tok', impl);
  assert.strictEqual(found.match, null);
});
