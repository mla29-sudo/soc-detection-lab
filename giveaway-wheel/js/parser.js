/*
 * parser.js - turns whatever the host pasted into structured comments.
 *
 * Supported shapes, auto-detected:
 *   1. JSON   - array of objects with username/comment-ish keys
 *   2. CSV    - header row containing a username-ish and comment-ish column
 *   3. Lines  - "user: text", "user - text", "user | text", "user<TAB>text"
 *   4. Blocks - raw copy/paste from the IG or FB web UI, where the handle and
 *               the comment sit on separate lines with UI noise in between
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GW = Object.assign(root.GW || {}, { parser: api });
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var HANDLE_RE = /^@?[A-Za-z0-9](?:[A-Za-z0-9._-]{0,28}[A-Za-z0-9_])?$/;
  var MENTION_RE = /@([A-Za-z0-9._]{1,30})/g;

  // Chrome/Firefox copy of an IG or FB comment thread drags along interface
  // chrome. These lines are never a comment and never a handle.
  var NOISE_RE = new RegExp(
    [
      '^reply$',
      '^replies?$',
      '^view\\s+(all\\s+)?\\d*\\s*(more\\s+)?repl(y|ies)$',
      '^hide\\s+replies$',
      '^\\d+\\s*(likes?|reactions?)$',
      '^like$',
      '^liked$',
      '^love$',
      '^see\\s+translation$',
      '^translate$',
      '^edited$',
      '^author$',
      '^verified$',
      '^follow$',
      '^following$',
      '^\\d+\\s*[smhdw]$',
      '^\\d+\\s*(second|minute|hour|day|week|month|year)s?(\\s+ago)?$',
      '^just\\s+now$',
      '^\\d{1,2}\\s+\\w+(\\s+at\\s+.+)?$'
    ].join('|'),
    'i'
  );

  var USER_KEYS = ['username', 'user', 'user_name', 'handle', 'author', 'from', 'name', 'account', 'profile'];
  var TEXT_KEYS = ['comment', 'text', 'message', 'body', 'content', 'caption'];
  var TIME_KEYS = ['timestamp', 'time', 'date', 'created_at', 'created_time'];

  // Facebook shows real names ("Anna Berg"), Instagram shows handles. Both have
  // to survive the trip through the parser.
  var DISPLAY_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}'’._-]*(?: [\p{L}\p{N}][\p{L}\p{N}'’._-]*){0,2}$/u;
  var TITLE_CASE_NAME_RE = /^\p{Lu}[\p{L}'’.-]+(?: \p{Lu}?[\p{L}'’.-]+){0,2}$/u;

  /** Strip the @, lowercase, collapse spacing, drop trailing punctuation. */
  function normalizeHandle(name) {
    if (!name) return '';
    return String(name)
      .trim()
      .replace(/^@+/, '')
      .replace(/[.,;:!?)\]]+$/, '')
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  function isHandle(token) {
    var t = String(token || '').trim();
    if (!t || t.length > 31) return false;
    return HANDLE_RE.test(t);
  }

  /** A handle, or a Facebook-style name of up to three words. */
  function isDisplayName(token) {
    var t = String(token || '').trim().replace(/^@+/, '');
    if (!t || t.length > 40) return false;
    return DISPLAY_NAME_RE.test(t);
  }

  function isNoise(line) {
    return NOISE_RE.test(String(line).trim());
  }

  /** Every @mention in a comment, normalized and de-duplicated in order. */
  function extractMentions(text) {
    var out = [];
    var seen = Object.create(null);
    var m;
    MENTION_RE.lastIndex = 0;
    while ((m = MENTION_RE.exec(String(text || '')))) {
      var handle = normalizeHandle(m[1]);
      if (!handle) continue;
      if (!seen[handle]) {
        seen[handle] = true;
        out.push(handle);
      }
    }
    return out;
  }

  /** Mentions including repeats - needed to detect "@bob @bob" padding. */
  function countRawMentions(text) {
    var m;
    var n = 0;
    MENTION_RE.lastIndex = 0;
    while ((m = MENTION_RE.exec(String(text || '')))) {
      if (normalizeHandle(m[1])) n++;
    }
    return n;
  }

  function makeRow(username, comment, platform, extra) {
    var text = String(comment == null ? '' : comment).trim();
    var row = {
      username: normalizeHandle(username),
      display: String(username || '').trim().replace(/^@+/, ''),
      comment: text,
      platform: platform || 'instagram',
      mentions: extractMentions(text),
      rawMentionCount: countRawMentions(text),
      timestamp: (extra && extra.timestamp) || ''
    };
    return row;
  }

  /* -------------------------------------------------------------------- CSV */

  /** Minimal RFC 4180 reader: quoted fields, escaped quotes, CRLF tolerant. */
  function parseCsv(text) {
    var rows = [];
    var row = [];
    var field = '';
    var inQuotes = false;

    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else {
          field += ch;
        }
        continue;
      }
      if (ch === '"') { inQuotes = true; continue; }
      if (ch === ',' || ch === ';' || ch === '\t') { row.push(field); field = ''; continue; }
      if (ch === '\r') continue;
      if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
      field += ch;
    }
    row.push(field);
    rows.push(row);

    return rows.filter(function (r) {
      return r.some(function (c) { return String(c).trim() !== ''; });
    });
  }

  function findColumn(header, candidates) {
    for (var i = 0; i < header.length; i++) {
      var h = String(header[i]).trim().toLowerCase().replace(/[\s-]+/g, '_');
      if (candidates.indexOf(h) !== -1) return i;
    }
    return -1;
  }

  function looksLikeCsv(text) {
    var first = text.split(/\r?\n/)[0] || '';
    if (!/[,;\t]/.test(first)) return false;
    var header = parseCsv(first)[0] || [];
    return findColumn(header, USER_KEYS) !== -1 && findColumn(header, TEXT_KEYS) !== -1;
  }

  function fromCsv(text, platform) {
    var rows = parseCsv(text);
    if (!rows.length) return { rows: [], skipped: [] };
    var header = rows[0];
    var uCol = findColumn(header, USER_KEYS);
    var cCol = findColumn(header, TEXT_KEYS);
    var tCol = findColumn(header, TIME_KEYS);
    var out = [];
    var skipped = [];

    for (var i = 1; i < rows.length; i++) {
      var r = rows[i];
      var user = uCol >= 0 ? r[uCol] : '';
      var comment = cCol >= 0 ? r[cCol] : '';
      if (!normalizeHandle(user)) { skipped.push(r.join(',')); continue; }
      out.push(makeRow(user, comment, platform, { timestamp: tCol >= 0 ? r[tCol] : '' }));
    }
    return { rows: out, skipped: skipped };
  }

  /* ------------------------------------------------------------------- JSON */

  function pick(obj, keys) {
    for (var i = 0; i < keys.length; i++) {
      if (obj[keys[i]] != null && obj[keys[i]] !== '') return obj[keys[i]];
    }
    return '';
  }

  function fromJson(text, platform) {
    var data = JSON.parse(text);
    // Meta's Graph API wraps the payload in { data: [...] }.
    if (data && !Array.isArray(data) && Array.isArray(data.data)) data = data.data;
    if (!Array.isArray(data)) throw new Error('JSON must be an array of comments');

    var out = [];
    var skipped = [];
    data.forEach(function (item) {
      if (typeof item === 'string') { skipped.push(item); return; }
      var rawUser = pick(item, USER_KEYS);
      // Graph API nests the commenter: { from: { username: "..." } }
      if (rawUser && typeof rawUser === 'object') rawUser = pick(rawUser, USER_KEYS);
      var comment = pick(item, TEXT_KEYS);
      if (!normalizeHandle(rawUser)) { skipped.push(JSON.stringify(item)); return; }
      out.push(makeRow(rawUser, comment, item.platform || platform, { timestamp: pick(item, TIME_KEYS) }));
    });
    return { rows: out, skipped: skipped };
  }

  /* ------------------------------------------------------------ plain lines */

  var SEPARATORS = [
    /^\s*@?([A-Za-z0-9._-]{1,30})\s*[:：]\s+(.*)$/,
    /^\s*@?([A-Za-z0-9._-]{1,30})\s*\t+(.*)$/,
    /^\s*@?([A-Za-z0-9._-]{1,30})\s+[|]\s+(.*)$/,
    /^\s*@?([A-Za-z0-9._-]{1,30})\s+[–—-]\s+(.*)$/
  ];

  // Same separators, but the name side is anything short enough to be a
  // Facebook display name. Only used when strict parsing came up short.
  var LOOSE_SEPARATORS = [
    /^\s*@?([^:：|\t]{1,40}?)\s*[:：]\s+(.*)$/,
    /^\s*@?([^:：|\t]{1,40}?)\s*\t+(.*)$/,
    /^\s*@?([^:：|\t]{1,40}?)\s+[|]\s+(.*)$/,
    /^\s*@?([^:：|\t]{1,40}?)\s+[–—]\s+(.*)$/
  ];

  function parseSingleLine(line, loose) {
    var cleaned = line.replace(/^[\s>*•‣◦\-]+/, '');
    var i, m;

    for (i = 0; i < SEPARATORS.length; i++) {
      m = SEPARATORS[i].exec(cleaned);
      if (m && isHandle(m[1]) && m[2].trim()) {
        return { username: m[1], comment: m[2] };
      }
    }

    if (loose) {
      for (i = 0; i < LOOSE_SEPARATORS.length; i++) {
        m = LOOSE_SEPARATORS[i].exec(cleaned);
        if (m && isDisplayName(m[1]) && m[2].trim()) {
          return { username: m[1].trim(), comment: m[2] };
        }
      }
    }

    // "@handle rest of the comment" with no punctuation at all.
    var bare = /^\s*@([A-Za-z0-9._]{1,30})\s+(.+)$/.exec(cleaned);
    if (bare && bare[2].trim()) {
      return { username: bare[1], comment: bare[2] };
    }
    return null;
  }

  function fromLines(text, platform, loose) {
    var lines = text.split(/\r?\n/);
    var out = [];
    var skipped = [];
    lines.forEach(function (line) {
      if (!line.trim()) return;
      if (isNoise(line)) return;
      var parsed = parseSingleLine(line, loose);
      if (parsed) out.push(makeRow(parsed.username, parsed.comment, platform));
      else skipped.push(line.trim());
    });
    return { rows: out, skipped: skipped };
  }

  /**
   * Block mode - the shape you get from selecting a comment thread in the
   * browser and hitting copy:
   *
   *   maria.k
   *   2 h
   *   @ana @luis done! 🔥
   *   Reply
   *   3 likes
   */
  function fromBlocks(text, platform, allowNames) {
    var lines = text.split(/\r?\n/).map(function (l) { return l.trim(); });
    var out = [];
    var skipped = [];
    var current = null;

    function flush() {
      if (!current) return;
      var body = current.parts.join(' ').trim();
      if (body) out.push(makeRow(current.username, body, platform));
      else skipped.push(current.username);
      current = null;
    }

    lines.forEach(function (line) {
      if (!line) return;
      if (isNoise(line)) return;

      var bare = line.replace(/^@/, '');
      // A line that is nothing but a handle starts a new comment block.
      var startsBlock = isHandle(bare) && !/\s/.test(line);
      // Facebook threads put the commenter's real name on its own line; a
      // short Title Case line with no @mention is almost always that name.
      if (!startsBlock && allowNames && line.indexOf('@') === -1 &&
          TITLE_CASE_NAME_RE.test(line) && line.length <= 40) {
        startsBlock = true;
        bare = line;
      }
      if (startsBlock) {
        flush();
        current = { username: bare, parts: [] };
        return;
      }
      if (current) current.parts.push(line);
      else skipped.push(line);
    });
    flush();

    return { rows: out, skipped: skipped };
  }

  /* ------------------------------------------------------------------ entry */

  /**
   * Parse pasted text into comment rows.
   * @param {string} text     raw paste / file contents
   * @param {string} platform 'instagram' | 'facebook'
   * @returns {{rows: Array, skipped: Array, format: string}}
   */
  function parse(text, platform) {
    var src = String(text || '').trim();
    if (!src) return { rows: [], skipped: [], format: 'empty' };

    if (src[0] === '[' || src[0] === '{') {
      try {
        var json = fromJson(src, platform);
        return { rows: json.rows, skipped: json.skipped, format: 'json' };
      } catch (err) {
        // Not valid JSON after all - fall through to the text heuristics.
      }
    }

    if (looksLikeCsv(src)) {
      var csv = fromCsv(src, platform);
      return { rows: csv.rows, skipped: csv.skipped, format: 'csv' };
    }

    // Strictest reading first. A looser candidate only wins if it recovers
    // more comments - or the same number while leaving fewer lines unexplained
    // - so a clean "user: comment" paste is never reinterpreted.
    function better(candidate, best) {
      if (candidate.rows.length !== best.rows.length) {
        return candidate.rows.length > best.rows.length;
      }
      return candidate.skipped.length < best.skipped.length;
    }

    function explained(candidate) {
      var total = candidate.rows.length + candidate.skipped.length;
      return total ? candidate.rows.length / total : 0;
    }

    var best = fromLines(src, platform, false);
    best.format = 'lines';

    if (explained(best) < 0.9) {
      var loose = fromLines(src, platform, true);
      loose.format = 'lines-names';
      if (better(loose, best)) best = loose;

      // Still leaving a lot on the floor? The paste is probably a multi-line
      // UI dump, where handle and comment sit on separate lines.
      if (explained(best) < 0.9) {
        var blocks = fromBlocks(src, platform, false);
        blocks.format = 'blocks';
        if (better(blocks, best)) best = blocks;

        var namedBlocks = fromBlocks(src, platform, true);
        namedBlocks.format = 'blocks-names';
        if (better(namedBlocks, best)) best = namedBlocks;
      }
    }

    return { rows: best.rows, skipped: best.skipped, format: best.format };
  }

  /**
   * Parse a bare list of handles (likers, followers, blocklist). Accepts one
   * per line or comma separated, with or without the @.
   */
  function parseHandleList(text) {
    return String(text || '')
      .split(/[\s,;\n]+/)
      .map(normalizeHandle)
      .filter(function (h, i, arr) { return h && arr.indexOf(h) === i; });
  }

  return {
    parse: parse,
    parseCsv: parseCsv,
    parseHandleList: parseHandleList,
    extractMentions: extractMentions,
    countRawMentions: countRawMentions,
    normalizeHandle: normalizeHandle,
    isHandle: isHandle,
    isDisplayName: isDisplayName,
    isNoise: isNoise
  };
});
