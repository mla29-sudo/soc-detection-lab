/*
 * app.js - wiring: DOM <-> parser <-> rules <-> wheel.
 *
 * No framework, no bundler, no network calls. Open index.html and it works.
 */
(function () {
  'use strict';

  var parser = window.GW.parser;
  var rules = window.GW.rules;
  var rng = window.GW.rng;
  var WheelCtor = window.GW.wheel.Wheel;
  var confetti = window.GW.wheel.confetti;

  var STORAGE_KEY = 'giveaway-wheel:v1';

  var SAMPLE = {
    instagram: [
      'maria.k: @ana_lopez @luis.p omg I need this 🔥 #giveaway',
      'jon_doe — @sam.t @kate_w done! entered ✨',
      'the_brand_account: good luck everyone!',
      'lucy.m: @nina.b @omar_k @priya.s entering, love the video',
      'lucy.m: @dave_r @ellie.h second entry, different friends!',
      'tagspammer | @me @me @me @me',
      'quiet_carl: love this',
      'nina.b: @lucy.m @omar_k count me in 🙌',
      'omar_k: @nina.b @priya.s done ✅',
      'priya.s: @omar_k @nina.b @lucy.m entered!',
      'sam.t: @jon_doe @kate_w yes please',
      'kate_w: @sam.t @jon_doe 🤞',
      'ana_lopez: @maria.k @luis.p done',
      'luis.p: @ana_lopez @maria.k in!'
    ].join('\n'),
    facebook: [
      'Anna Berg: @Tom Lind @Lena Ohls entering, liked the video!',
      'Marco Silva: @Rita Silva @Pedro Nunes done',
      'lucy.m: @nina.b @omar_k also entering here',
      'Single Tagger: @Only One friend'
    ].join('\n'),
    likers: [
      'maria.k', 'jon_doe', 'lucy.m', 'nina.b', 'omar_k', 'priya.s',
      'sam.t', 'kate_w', 'ana_lopez', 'luis.p', 'anna', 'marco'
    ].join('\n')
  };

  var $ = function (id) { return document.getElementById(id); };

  var el = {
    inputInstagram: $('input-instagram'),
    inputFacebook: $('input-facebook'),
    fileInput: $('file-input'),
    importStatus: $('import-status'),

    minTags: $('min-tags'),
    uniqueTags: $('unique-tags'),
    noSelfTag: $('no-self-tag'),
    requiredKeywords: $('required-keywords'),
    requireAllKeywords: $('require-all-keywords'),
    bannedKeywords: $('banned-keywords'),
    requireLike: $('require-like'),
    likers: $('likers'),
    requireFollow: $('require-follow'),
    followers: $('followers'),
    blocklist: $('blocklist'),
    entryMode: $('entry-mode'),
    maxEntries: $('max-entries'),
    capRow: $('cap-row'),
    distinctTagSets: $('distinct-tag-sets'),
    ignoreDuplicates: $('ignore-duplicates'),
    mergePlatforms: $('merge-platforms'),
    requireBoth: $('require-both'),
    bonusBoth: $('bonus-both'),

    seed: $('seed'),
    commitment: $('commitment'),

    resultsCard: $('results-card'),
    resultSearch: $('result-search'),
    resultHead: $('result-head'),
    resultBody: $('result-body'),
    countEntrants: $('count-entrants'),
    countRejected: $('count-rejected'),
    reasonSummary: $('reason-summary'),

    statComments: $('stat-comments'),
    statEntrants: $('stat-entrants'),
    statEntries: $('stat-entries'),

    wheelCanvas: $('wheel'),
    confettiCanvas: $('confetti'),
    btnSpin: $('btn-spin'),
    winnerCount: $('winner-count'),
    spinSpeed: $('spin-speed'),
    autoSpin: $('auto-spin'),
    soundToggle: $('sound-toggle'),
    winners: $('winners'),
    winnerList: $('winner-list')
  };

  var graph = window.GW.graph;
  var TOKEN_KEY = 'giveaway-wheel:token';

  var gel = {
    token: $('graph-token'),
    remember: $('remember-token'),
    postUrl: $('post-url'),
    status: $('fetch-status')
  };

  var wheel = new WheelCtor(el.wheelCanvas);

  var state = {
    result: null,      // last rules.evaluate() output
    activeTab: 'entrants',
    draw: null,        // { pool, planned, revealed }
    autoTimer: null    // pending auto-spin, cancelled on reset/rebuild
  };

  /* --------------------------------------------------------------- helpers */

  function splitList(value) {
    return String(value || '')
      .split(',')
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  }

  function toast(message) {
    var node = document.createElement('div');
    node.className = 'toast';
    node.textContent = message;
    document.body.appendChild(node);
    setTimeout(function () { node.remove(); }, 2400);
  }

  function copyText(text, label) {
    var done = function () { toast(label + ' copied'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text, done); });
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (err) { toast('Copy failed'); }
    ta.remove();
  }

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function csvCell(value) {
    var s = String(value == null ? '' : value);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function stamp() {
    return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  }

  /* ---------------------------------------------------------------- config */

  function readConfig() {
    return {
      minTags: el.minTags.value,
      uniqueTags: el.uniqueTags.checked,
      disallowSelfTag: el.noSelfTag.checked,
      requiredKeywords: splitList(el.requiredKeywords.value),
      requireAllKeywords: el.requireAllKeywords.checked,
      bannedKeywords: splitList(el.bannedKeywords.value),
      requireLike: el.requireLike.checked,
      requireFollow: el.requireFollow.checked,
      likers: parser.parseHandleList(el.likers.value),
      followers: parser.parseHandleList(el.followers.value),
      blocklist: parser.parseHandleList(el.blocklist.value),
      mergePlatforms: el.mergePlatforms.checked,
      requireBothPlatforms: el.requireBoth.checked,
      entryMode: el.entryMode.value,
      maxEntriesPerUser: el.maxEntries.value,
      ignoreDuplicateComments: el.ignoreDuplicates.checked,
      requireDistinctTagSets: el.distinctTagSets.checked,
      bonusForBothPlatforms: el.bonusBoth.value
    };
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        instagram: el.inputInstagram.value,
        facebook: el.inputFacebook.value,
        likersText: el.likers.value,
        followersText: el.followers.value,
        seed: el.seed.value,
        winnerCount: el.winnerCount.value,
        spinSpeed: el.spinSpeed.value,
        autoSpin: el.autoSpin.checked,
        sound: el.soundToggle.checked,
        config: readConfig()
      }));
    } catch (err) {
      /* private mode / quota - not worth interrupting the host over */
    }
  }

  function restore() {
    var saved;
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (err) { saved = null; }
    if (!saved) return false;

    el.inputInstagram.value = saved.instagram || '';
    el.inputFacebook.value = saved.facebook || '';
    el.likers.value = saved.likersText || '';
    el.followers.value = saved.followersText || '';
    if (saved.seed) el.seed.value = saved.seed;
    if (saved.winnerCount) el.winnerCount.value = saved.winnerCount;
    if (saved.spinSpeed) el.spinSpeed.value = saved.spinSpeed;
    if (saved.autoSpin != null) el.autoSpin.checked = saved.autoSpin;
    if (saved.sound != null) el.soundToggle.checked = saved.sound;

    var c = saved.config || {};
    if (c.minTags != null) el.minTags.value = c.minTags;
    if (c.uniqueTags != null) el.uniqueTags.checked = c.uniqueTags;
    if (c.disallowSelfTag != null) el.noSelfTag.checked = c.disallowSelfTag;
    if (c.requiredKeywords) el.requiredKeywords.value = c.requiredKeywords.join(', ');
    if (c.requireAllKeywords != null) el.requireAllKeywords.checked = c.requireAllKeywords;
    if (c.bannedKeywords) el.bannedKeywords.value = c.bannedKeywords.join(', ');
    if (c.blocklist) el.blocklist.value = c.blocklist.join(', ');
    if (c.requireLike != null) el.requireLike.checked = c.requireLike;
    if (c.requireFollow != null) el.requireFollow.checked = c.requireFollow;
    if (c.mergePlatforms != null) el.mergePlatforms.checked = c.mergePlatforms;
    if (c.requireBothPlatforms != null) el.requireBoth.checked = c.requireBothPlatforms;
    if (c.entryMode) el.entryMode.value = c.entryMode;
    if (c.maxEntriesPerUser != null) el.maxEntries.value = c.maxEntriesPerUser;
    if (c.ignoreDuplicateComments != null) el.ignoreDuplicates.checked = c.ignoreDuplicateComments;
    if (c.requireDistinctTagSets != null) el.distinctTagSets.checked = c.requireDistinctTagSets;
    if (c.bonusForBothPlatforms != null) el.bonusBoth.value = c.bonusForBothPlatforms;
    return true;
  }

  /* ----------------------------------------------------------------- build */

  function parseAll() {
    var ig = parser.parse(el.inputInstagram.value, 'instagram');
    var fb = parser.parse(el.inputFacebook.value, 'facebook');
    return {
      rows: ig.rows.concat(fb.rows),
      skipped: ig.skipped.concat(fb.skipped),
      formats: [ig.format, fb.format]
    };
  }

  function showImportStatus(parsed) {
    var box = el.importStatus;
    box.hidden = false;
    box.className = 'status ' + (parsed.rows.length ? (parsed.skipped.length ? 'warn' : 'ok') : 'bad');

    if (!parsed.rows.length) {
      box.innerHTML = '<strong>No comments recognised.</strong> Try one comment per line as ' +
        '<code>username: comment</code>, or upload a CSV with <code>username</code> and ' +
        '<code>comment</code> columns.';
      return;
    }

    var html = '<strong>' + parsed.rows.length + ' comment' +
      (parsed.rows.length === 1 ? '' : 's') + ' read.</strong>';

    if (parsed.skipped.length) {
      var preview = parsed.skipped.slice(0, 4).map(function (line) {
        return '<li>' + escapeHtml(line.slice(0, 90)) + '</li>';
      }).join('');
      html += ' ' + parsed.skipped.length + ' line' + (parsed.skipped.length === 1 ? '' : 's') +
        ' could not be read:<ul>' + preview +
        (parsed.skipped.length > 4 ? '<li>…</li>' : '') + '</ul>';
    }
    box.innerHTML = html;
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function build() {
    var parsed = parseAll();
    showImportStatus(parsed);

    var result = rules.evaluate(parsed.rows, readConfig());
    clearTimeout(state.autoTimer);
    state.result = result;
    state.draw = null;

    el.statComments.textContent = result.stats.commentsParsed;
    el.statEntrants.textContent = result.stats.entrants;
    el.statEntries.textContent = result.stats.totalEntries;
    el.countEntrants.textContent = result.stats.entrants;
    el.countRejected.textContent = result.stats.rejectedComments;

    el.resultsCard.hidden = false;
    renderTable();
    renderReasons();

    wheel.setEntrants(result.entrants);
    el.btnSpin.disabled = result.entrants.length === 0;
    el.btnSpin.textContent = 'Spin';
    el.winners.hidden = true;
    el.winnerList.innerHTML = '';

    updateCommitment();
    persist();

    if (!result.entrants.length && result.stats.commentsParsed) {
      toast('Every comment failed a rule — check step 2');
    }
  }

  // Typing, pasting or flipping a rule rebuilds the wheel on its own - the
  // Build button stays for an explicit rebuild but is never required.
  var buildTimer = null;
  function scheduleBuild(delay) {
    clearTimeout(buildTimer);
    buildTimer = setTimeout(function () {
      if (wheel.spinning) { scheduleBuild(500); return; }
      if (!el.inputInstagram.value.trim() && !el.inputFacebook.value.trim()) return;
      build();
    }, delay == null ? 400 : delay);
  }

  function updateCommitment() {
    var entrants = state.result ? state.result.entrants : [];
    el.commitment.textContent = entrants.length
      ? rng.commitment(el.seed.value, entrants)
      : '—';
  }

  /* --------------------------------------------------------------- results */

  function renderTable() {
    if (!state.result) return;
    var query = (el.resultSearch.value || '').trim().toLowerCase();

    if (state.activeTab === 'entrants') {
      el.resultHead.innerHTML =
        '<tr><th>Handle</th><th>Comments</th><th>Entries</th><th>Odds</th></tr>';
      var total = state.result.stats.totalEntries;
      var list = state.result.entrants.filter(function (e) {
        return !query || e.username.indexOf(query) !== -1;
      });
      if (!list.length) { emptyRow(4, query ? 'No match' : 'No eligible entrants yet'); return; }

      el.resultBody.innerHTML = list.map(function (e) {
        var platforms = e.platforms.map(function (p) {
          return '<span class="badge">' + (p === 'facebook' ? 'FB' : 'IG') + '</span>';
        }).join('');
        return '<tr><td class="handle">@' + escapeHtml(e.display) + platforms + '</td>' +
          '<td class="num">' + e.qualifying + (e.cappedFrom ? ' <span class="badge">capped</span>' : '') + '</td>' +
          '<td class="num">' + e.entries + '</td>' +
          '<td class="num">' + rules.oddsFor(e, total).toFixed(1) + '%</td></tr>';
      }).join('');
    } else {
      el.resultHead.innerHTML =
        '<tr><th>Handle</th><th>Comment</th><th>Reason</th></tr>';
      var rejected = state.result.rejected.filter(function (r) {
        return !query || r.username.indexOf(query) !== -1;
      });
      if (!rejected.length) { emptyRow(3, query ? 'No match' : 'Nobody was disqualified'); return; }

      el.resultBody.innerHTML = rejected.map(function (r) {
        return '<tr><td class="handle">@' + escapeHtml(r.display) + '</td>' +
          '<td class="snippet">' + escapeHtml(r.comment.slice(0, 110) || '—') + '</td>' +
          '<td class="tag-reason">' + escapeHtml(r.reason) + '</td></tr>';
      }).join('');
    }
  }

  function emptyRow(colspan, message) {
    el.resultBody.innerHTML = '<tr><td class="empty-row" colspan="' + colspan + '">' +
      escapeHtml(message) + '</td></tr>';
  }

  function renderReasons() {
    var counts = state.result.stats.reasonCounts;
    var keys = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
    el.reasonSummary.innerHTML = keys.map(function (k) {
      return '<span>' + escapeHtml(k) + ' · ' + counts[k] + '</span>';
    }).join('');
  }

  /* ------------------------------------------------------------------ draw */

  function spin() {
    if (!state.result || !state.result.entrants.length || wheel.spinning) return;

    if (!state.draw) {
      var count = Math.max(1, Math.min(20, parseInt(el.winnerCount.value, 10) || 1));
      state.draw = {
        pool: state.result.entrants.slice(),
        planned: rng.drawWinners(state.result.entrants, el.seed.value, count),
        revealed: []
      };
    }

    var next = state.draw.planned[state.draw.revealed.length];
    if (!next) { toast('All winners drawn'); return; }

    var index = state.draw.pool.indexOf(next);
    if (index < 0) { toast('Draw is out of sync — rebuild the wheel'); return; }

    el.btnSpin.disabled = true;
    wheel.sound = el.soundToggle.checked;

    var duration = parseInt(el.spinSpeed.value, 10) || 2500;

    wheel.spinTo(index, duration, function () {
      state.draw.revealed.push(next);
      state.draw.pool.splice(index, 1);
      wheel.setEntrants(state.draw.pool);
      renderWinners();
      confetti(el.confettiCanvas, Math.max(1400, duration * 0.6));

      var remaining = state.draw.planned.length - state.draw.revealed.length;
      var canContinue = remaining > 0 && state.draw.pool.length > 0;

      // Multi-winner draws roll straight through instead of waiting on a click.
      if (canContinue && el.autoSpin.checked) {
        el.btnSpin.textContent = 'Drawing winner ' + (state.draw.revealed.length + 1) + '…';
        state.autoTimer = setTimeout(spin, Math.min(1000, duration * 0.35));
        return;
      }

      el.btnSpin.disabled = !canContinue;
      el.btnSpin.textContent = canContinue
        ? 'Spin for winner ' + (state.draw.revealed.length + 1)
        : 'Spin';
    });
  }

  function renderWinners() {
    var total = state.result.stats.totalEntries;
    el.winners.hidden = false;
    el.winnerList.innerHTML = state.draw.revealed.map(function (w) {
      return '<li><strong>@' + escapeHtml(w.display) + '</strong>' +
        '<span class="odds">' + w.entries + ' entr' + (w.entries === 1 ? 'y' : 'ies') +
        ' · ' + rules.oddsFor(w, total).toFixed(1) + '% odds</span></li>';
    }).join('');
  }

  function resetDraw() {
    if (!state.result) return;
    clearTimeout(state.autoTimer);
    wheel.stop();
    state.draw = null;
    wheel.setEntrants(state.result.entrants);
    el.winners.hidden = true;
    el.winnerList.innerHTML = '';
    el.btnSpin.disabled = state.result.entrants.length === 0;
    el.btnSpin.textContent = 'Spin';
  }

  /* --------------------------------------------------------------- exports */

  function announcement() {
    if (!state.draw || !state.draw.revealed.length) return '';
    var lines = ['🎉 Giveaway results'];
    state.draw.revealed.forEach(function (w, i) {
      lines.push((state.draw.revealed.length > 1 ? (i + 1) + '. ' : 'Winner: ') + '@' + w.display);
    });
    lines.push('');
    lines.push(state.result.stats.entrants + ' eligible entrants · ' +
      state.result.stats.totalEntries + ' entries');
    lines.push('Draw seed: ' + el.seed.value);
    lines.push('Commitment: ' + el.commitment.textContent);
    lines.push('');
    lines.push('This giveaway is not sponsored, endorsed or administered by, or associated with, Instagram or Facebook.');
    return lines.join('\n');
  }

  function exportCsv() {
    if (!state.result) return;
    var rows = [['handle', 'platforms', 'qualifying_comments', 'entries', 'odds_percent']];
    var total = state.result.stats.totalEntries;
    state.result.entrants.forEach(function (e) {
      rows.push([e.display, e.platforms.join('+'), e.qualifying, e.entries,
        rules.oddsFor(e, total).toFixed(3)]);
    });
    download('entrants-' + stamp() + '.csv',
      rows.map(function (r) { return r.map(csvCell).join(','); }).join('\n'),
      'text/csv;charset=utf-8');
  }

  function exportAudit() {
    if (!state.result) return;
    var cfg = Object.assign({}, state.result.config);
    // The raw lists are the host's data, not part of the public audit trail;
    // sizes are enough to show the rules that were in force.
    cfg.likers = cfg.likers.length;
    cfg.followers = cfg.followers.length;

    var audit = {
      generatedAt: new Date().toISOString(),
      seed: el.seed.value,
      commitment: el.commitment.textContent,
      entrantsFingerprint: rng.entrantsFingerprint(state.result.entrants),
      rules: cfg,
      stats: state.result.stats,
      // `key` is what the fingerprint is built from - without it the audit
      // file cannot be used to recompute the commitment.
      entrants: state.result.entrants.map(function (e) {
        return { key: e.key, handle: e.display, platforms: e.platforms, entries: e.entries };
      }),
      winners: state.draw ? state.draw.revealed.map(function (w) {
        return { handle: w.display, entries: w.entries };
      }) : [],
      disqualified: state.result.rejected.map(function (r) {
        return { handle: r.display, platform: r.platform, reason: r.reason };
      }),
      verify: 'Recompute with the same seed and entrant list: winners = drawWinners(entrants, seed, n)'
    };
    download('giveaway-audit-' + stamp() + '.json', JSON.stringify(audit, null, 2),
      'application/json');
  }

  /* ----------------------------------------------------- Graph API fetching */

  function fetchStatus(kind, html) {
    gel.status.hidden = false;
    gel.status.className = 'status ' + kind;
    gel.status.innerHTML = html;
  }

  function candidateList(items, labelKey, urlKey) {
    if (!items || !items.length) return '';
    var rows = items.slice(0, 8).map(function (it) {
      var label = escapeHtml(String(it[labelKey] || '(no caption)').slice(0, 60));
      return '<li>' + label + ' — <code>' + escapeHtml(it[urlKey] || it.id) + '</code></li>';
    }).join('');
    return '<p>Recent posts on that account:</p><ul>' + rows + '</ul>';
  }

  function currentToken() {
    return gel.token.value.trim();
  }

  function saveToken() {
    try {
      if (gel.remember.checked && currentToken()) {
        localStorage.setItem(TOKEN_KEY, currentToken());
      } else {
        localStorage.removeItem(TOKEN_KEY);
      }
    } catch (err) { /* private mode */ }
  }

  function checkToken() {
    var token = currentToken();
    if (!token) { fetchStatus('bad', 'Paste an access token first.'); return; }

    fetchStatus('warn', 'Checking token…');
    graph.listAccounts(token).then(function (accounts) {
      if (!accounts.length) {
        fetchStatus('bad',
          '<strong>Token works, but it administers no Pages.</strong> The account must be a ' +
          'Facebook Page (and, for Instagram, a Business/Creator account linked to that Page).');
        return;
      }
      var rows = accounts.map(function (a) {
        return '<li>' + escapeHtml(a.pageName) + (a.instagram
          ? ' — Instagram <strong>@' + escapeHtml(a.instagram.username) + '</strong>'
          : ' — <em>no Instagram account linked</em>') + '</li>';
      }).join('');
      fetchStatus('ok', '<strong>Token works.</strong><ul>' + rows + '</ul>');
      saveToken();
    }).catch(function (err) {
      fetchStatus('bad', '<strong>Token rejected.</strong> ' + escapeHtml(err.message));
    });
  }

  function fetchComments() {
    var token = currentToken();
    var url = gel.postUrl.value.trim();

    if (!token) { fetchStatus('bad', 'Paste an access token first.'); return; }
    if (!url) { fetchStatus('bad', 'Paste the link to your post.'); return; }

    var parsed = graph.parsePostUrl(url);
    if (!parsed.platform) {
      fetchStatus('bad', escapeHtml(parsed.note || 'Not an Instagram or Facebook link.'));
      return;
    }
    if (!parsed.resolvable) {
      fetchStatus('bad', escapeHtml(parsed.note || 'That link cannot be resolved to a post.'));
      return;
    }

    fetchStatus('warn', 'Finding the post…');
    saveToken();

    graph.listAccounts(token).then(function (accounts) {
      if (!accounts.length) throw new Error('This token administers no Pages.');

      if (parsed.platform === 'instagram') {
        var withIg = accounts.filter(function (a) { return a.instagram; });
        if (!withIg.length) {
          throw new Error('No Instagram Business/Creator account is linked to this token’s Pages.');
        }
        return findAcrossInstagram(withIg, parsed, token);
      }
      return findAcrossFacebook(accounts, parsed);
    }).then(function (result) {
      if (!result.rows) return; // a status was already shown
      applyFetched(result);
    }).catch(function (err) {
      fetchStatus('bad', '<strong>Fetch failed.</strong> ' + escapeHtml(err.message));
    });
  }

  function findAcrossInstagram(accounts, parsed, token) {
    var searched = [];

    function tryAccount(i) {
      if (i >= accounts.length) {
        fetchStatus('bad',
          '<strong>That post isn’t on any account this token controls.</strong> ' +
          'Comments can only be read from your own posts.' +
          candidateList(searched, 'caption', 'permalink'));
        return { rows: null };
      }
      var acct = accounts[i];
      return graph.findInstagramMedia(acct.instagram.id, parsed.shortcode, token, null,
        function (n) { fetchStatus('warn', 'Searching @' + escapeHtml(acct.instagram.username) + '… ' + n + ' posts checked'); }
      ).then(function (found) {
        searched = searched.concat(found.candidates);
        if (!found.match) return tryAccount(i + 1);

        fetchStatus('warn', 'Post found. Downloading comments…');
        return graph.fetchInstagramComments(found.match.id, token, null, function (n) {
          fetchStatus('warn', 'Downloading comments… ' + n + ' so far');
        }).then(function (rows) {
          return { rows: rows, platform: 'instagram', media: found.match };
        });
      });
    }
    return tryAccount(0);
  }

  function findAcrossFacebook(accounts, parsed) {
    var searched = [];

    function tryPage(i) {
      if (i >= accounts.length) {
        fetchStatus('bad',
          '<strong>That post isn’t on any Page this token controls.</strong>' +
          candidateList(searched, 'message', 'permalink_url'));
        return { rows: null };
      }
      var acct = accounts[i];
      return graph.findFacebookPost(acct.pageId, parsed, acct.pageToken).then(function (found) {
        searched = searched.concat(found.candidates);
        if (!found.match) return tryPage(i + 1);

        fetchStatus('warn', 'Post found. Downloading comments…');
        return graph.fetchFacebookComments(found.match.id, acct.pageToken, null, function (n) {
          fetchStatus('warn', 'Downloading comments… ' + n + ' so far');
        }).then(function (rows) {
          return { rows: rows, platform: 'facebook', media: found.match };
        });
      });
    }
    return tryPage(0);
  }

  function applyFetched(result) {
    var named = result.rows.filter(function (r) { return r.username; });
    var anonymous = graph.countAnonymous(result.rows);
    var text = graph.toImportText(result.rows);

    if (result.platform === 'facebook') el.inputFacebook.value = text;
    else el.inputInstagram.value = text;

    var msg = '<strong>' + named.length + ' comment' + (named.length === 1 ? '' : 's') +
      ' imported from ' + (result.platform === 'facebook' ? 'Facebook' : 'Instagram') + '.</strong>';

    if (anonymous) {
      msg += ' ' + anonymous + ' comment' + (anonymous === 1 ? '' : 's') +
        ' had no author attached and were dropped — Facebook only reveals a commenter’s ' +
        'name to apps they have authorised, so public entrants often come back blank. ' +
        'Those entrants must be added by hand.';
    }

    fetchStatus(anonymous ? 'warn' : 'ok', msg);
    build();
  }

  /* ---------------------------------------------------------------- events */

  document.querySelectorAll('.tab[data-platform]').forEach(function (tab) {
    tab.addEventListener('click', function () {
      document.querySelectorAll('.tab[data-platform]').forEach(function (t) {
        t.classList.toggle('is-active', t === tab);
      });
      document.querySelectorAll('[data-panel]').forEach(function (panel) {
        panel.hidden = panel.dataset.panel !== tab.dataset.platform;
      });
    });
  });

  document.querySelectorAll('.tab[data-result]').forEach(function (tab) {
    tab.addEventListener('click', function () {
      document.querySelectorAll('.tab[data-result]').forEach(function (t) {
        t.classList.toggle('is-active', t === tab);
      });
      state.activeTab = tab.dataset.result;
      renderTable();
    });
  });

  $('btn-help').addEventListener('click', function () {
    var help = $('help');
    help.hidden = !help.hidden;
  });
  document.querySelector('[data-close-help]').addEventListener('click', function () {
    $('help').hidden = true;
  });

  $('btn-sample').addEventListener('click', function () {
    el.inputInstagram.value = SAMPLE.instagram;
    el.inputFacebook.value = SAMPLE.facebook;
    el.likers.value = SAMPLE.likers;
    build();
    toast('Sample data loaded');
  });

  $('btn-clear-input').addEventListener('click', function () {
    el.inputInstagram.value = '';
    el.inputFacebook.value = '';
    el.importStatus.hidden = true;
    persist();
  });

  el.fileInput.addEventListener('change', function (event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var activeTab = document.querySelector('.tab[data-platform].is-active');
      var target = activeTab && activeTab.dataset.platform === 'facebook'
        ? el.inputFacebook : el.inputInstagram;
      target.value = String(reader.result || '');
      build();
      toast(file.name + ' loaded');
    };
    reader.readAsText(file);
    el.fileInput.value = '';
  });

  el.entryMode.addEventListener('change', function () {
    el.capRow.hidden = el.entryMode.value !== 'capped';
  });

  $('btn-load-accounts').addEventListener('click', checkToken);
  $('btn-fetch-comments').addEventListener('click', fetchComments);
  gel.remember.addEventListener('change', saveToken);
  $('btn-forget-token').addEventListener('click', function () {
    gel.token.value = '';
    gel.remember.checked = false;
    try { localStorage.removeItem(TOKEN_KEY); } catch (err) { /* private mode */ }
    gel.status.hidden = true;
    toast('Token forgotten');
  });

  $('btn-build').addEventListener('click', build);
  el.btnSpin.addEventListener('click', spin);
  $('btn-reset-draw').addEventListener('click', resetDraw);

  $('btn-new-seed').addEventListener('click', function () {
    el.seed.value = rng.randomSeed();
    updateCommitment();
    resetDraw();
    persist();
  });

  el.seed.addEventListener('input', function () {
    updateCommitment();
    resetDraw();
    persist();
  });

  $('btn-copy-commit').addEventListener('click', function () {
    if (el.commitment.textContent === '—') { toast('Build the wheel first'); return; }
    copyText(el.commitment.textContent, 'Commitment');
  });

  $('btn-copy-announcement').addEventListener('click', function () {
    var text = announcement();
    if (!text) { toast('Spin first'); return; }
    copyText(text, 'Announcement');
  });

  $('btn-export-csv').addEventListener('click', exportCsv);
  $('btn-export-audit').addEventListener('click', exportAudit);

  el.resultSearch.addEventListener('input', renderTable);
  el.soundToggle.addEventListener('change', function () {
    wheel.sound = el.soundToggle.checked;
    persist();
  });

  // Any comment or rule change rebuilds the wheel automatically.
  document.querySelectorAll('.setup input, .setup select, .setup textarea').forEach(function (node) {
    if (node === el.seed || node === el.resultSearch || node === el.fileInput) return;
    // Graph credentials/links feed the fetcher, not the rules engine.
    if (node === gel.token || node === gel.postUrl || node === gel.remember) return;
    var typed = node.tagName === 'TEXTAREA' || node.type === 'text' || node.type === 'number';
    node.addEventListener(typed ? 'input' : 'change', function () {
      persist();
      scheduleBuild(typed ? 400 : 0);
    });
  });

  [el.spinSpeed, el.autoSpin].forEach(function (node) {
    node.addEventListener('change', persist);
  });

  var resizeTimer;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { wheel.resize(); }, 120);
  });

  window.addEventListener('keydown', function (event) {
    if (event.code === 'Space' && document.activeElement === document.body) {
      event.preventDefault();
      if (!el.btnSpin.disabled) spin();
    }
  });

  /* ------------------------------------------------------------------ init */

  var hadSaved = restore();
  try {
    var savedToken = localStorage.getItem(TOKEN_KEY);
    if (savedToken) {
      gel.token.value = savedToken;
      gel.remember.checked = true;
    }
  } catch (err) { /* private mode */ }
  if (!el.seed.value) el.seed.value = rng.randomSeed();
  el.capRow.hidden = el.entryMode.value !== 'capped';
  wheel.resize();
  if (hadSaved && (el.inputInstagram.value.trim() || el.inputFacebook.value.trim())) build();
})();
