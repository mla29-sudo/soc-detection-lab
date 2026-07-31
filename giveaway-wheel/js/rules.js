/*
 * rules.js - the eligibility engine.
 *
 * Takes parsed comments plus a rule set and returns the entrant pool (with
 * entry weights) and a fully-explained rejection list. Every disqualification
 * carries a human-readable reason so the host can defend the draw publicly.
 */
(function (root, factory) {
  var api = factory(
    typeof module !== 'undefined' && module.exports
      ? require('./parser.js')
      : (typeof self !== 'undefined' ? self : this).GW.parser
  );
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GW = Object.assign(root.GW || {}, { rules: api });
})(typeof self !== 'undefined' ? self : this, function (parser) {
  'use strict';

  var DEFAULTS = {
    // Tagging
    minTags: 2,
    uniqueTags: true,          // "@bob @bob" does not count as two tags
    disallowSelfTag: true,     // tagging yourself does not count

    // Text conditions
    requiredKeywords: [],      // comment must contain at least one of these
    requireAllKeywords: false, // ...or all of them
    bannedKeywords: [],

    // Off-comment conditions (need a pasted list to be checkable)
    requireLike: false,
    requireFollow: false,
    likers: [],
    followers: [],

    // Pool control
    blocklist: [],
    mergePlatforms: true,      // same handle on IG + FB = one person
    requireBothPlatforms: false,

    // Entry weighting
    entryMode: 'per-user',     // 'per-user' | 'per-comment' | 'capped'
    maxEntriesPerUser: 3,
    ignoreDuplicateComments: true,
    requireDistinctTagSets: true, // extra entries must tag different friends

    // Bonus
    bonusForBothPlatforms: 0
  };

  var REASONS = {
    blocked: 'On the exclusion list',
    selfTag: 'Only tagged themselves',
    notEnoughTags: 'Not enough people tagged',
    duplicateTags: 'Tagged the same person more than once',
    missingKeyword: 'Missing the required word/hashtag',
    bannedKeyword: 'Contains a banned word',
    notLiked: 'Not on the likes list',
    notFollowing: 'Not on the followers list',
    duplicateComment: 'Duplicate of an earlier comment',
    repeatTagSet: 'Extra comment tagged the same friends',
    overCap: 'Beyond the per-user entry cap',
    onePlatformOnly: 'Only entered on one platform'
  };

  function toSet(list) {
    var set = Object.create(null);
    (list || []).forEach(function (item) {
      var h = parser.normalizeHandle(item);
      if (h) set[h] = true;
    });
    return set;
  }

  function normalizeKeywords(list) {
    return (list || [])
      .map(function (k) { return String(k).trim().toLowerCase(); })
      .filter(Boolean);
  }

  function normalizeConfig(config) {
    var cfg = Object.assign({}, DEFAULTS, config || {});
    cfg.requiredKeywords = normalizeKeywords(cfg.requiredKeywords);
    cfg.bannedKeywords = normalizeKeywords(cfg.bannedKeywords);
    cfg.minTags = Math.max(0, parseInt(cfg.minTags, 10) || 0);
    cfg.maxEntriesPerUser = Math.max(1, parseInt(cfg.maxEntriesPerUser, 10) || 1);
    cfg.bonusForBothPlatforms = Math.max(0, parseInt(cfg.bonusForBothPlatforms, 10) || 0);
    return cfg;
  }

  /** Comment text with @mentions removed, so a keyword can't hide in a handle. */
  function textWithoutMentions(comment) {
    return String(comment || '').replace(/@[A-Za-z0-9._]{1,30}/g, ' ').toLowerCase();
  }

  /**
   * Check one comment against the rule set.
   * @returns {{ok: boolean, reason: ?string, tags: string[]}}
   */
  function checkComment(row, cfg, sets) {
    if (sets.blocked[row.username]) {
      return { ok: false, reason: REASONS.blocked, tags: [] };
    }

    var tags = row.mentions.slice();
    if (cfg.disallowSelfTag) {
      tags = tags.filter(function (t) { return t !== row.username; });
      if (!tags.length && row.mentions.length) {
        return { ok: false, reason: REASONS.selfTag, tags: tags };
      }
    }

    if (cfg.uniqueTags && row.rawMentionCount > row.mentions.length && tags.length < cfg.minTags) {
      return { ok: false, reason: REASONS.duplicateTags, tags: tags };
    }

    var effectiveTagCount = cfg.uniqueTags ? tags.length : row.rawMentionCount;
    if (effectiveTagCount < cfg.minTags) {
      return { ok: false, reason: REASONS.notEnoughTags, tags: tags };
    }

    var body = textWithoutMentions(row.comment);
    if (cfg.requiredKeywords.length) {
      var hits = cfg.requiredKeywords.filter(function (k) { return body.indexOf(k) !== -1; });
      var satisfied = cfg.requireAllKeywords
        ? hits.length === cfg.requiredKeywords.length
        : hits.length > 0;
      if (!satisfied) return { ok: false, reason: REASONS.missingKeyword, tags: tags };
    }

    if (cfg.bannedKeywords.length) {
      var bad = cfg.bannedKeywords.some(function (k) { return body.indexOf(k) !== -1; });
      if (bad) return { ok: false, reason: REASONS.bannedKeyword, tags: tags };
    }

    if (cfg.requireLike && !sets.likers[row.username]) {
      return { ok: false, reason: REASONS.notLiked, tags: tags };
    }
    if (cfg.requireFollow && !sets.followers[row.username]) {
      return { ok: false, reason: REASONS.notFollowing, tags: tags };
    }

    return { ok: true, reason: null, tags: tags };
  }

  function tagSignature(tags) {
    return tags.slice().sort().join(',');
  }

  /**
   * Run the full evaluation.
   *
   * @param {Array}  rows   parsed comments from parser.parse()
   * @param {Object} config rule overrides
   * @returns {{entrants: Array, rejected: Array, stats: Object, config: Object}}
   */
  function evaluate(rows, config) {
    var cfg = normalizeConfig(config);
    var sets = {
      likers: toSet(cfg.likers),
      followers: toSet(cfg.followers),
      blocked: toSet(cfg.blocklist)
    };

    var byKey = Object.create(null);
    var order = [];
    var rejected = [];

    (rows || []).forEach(function (row, index) {
      if (!row.username) return;

      var verdict = checkComment(row, cfg, sets);
      var key = cfg.mergePlatforms ? row.username : row.platform + ':' + row.username;

      if (!verdict.ok) {
        rejected.push({
          username: row.username,
          display: row.display || row.username,
          platform: row.platform,
          comment: row.comment,
          reason: verdict.reason,
          index: index
        });
        return;
      }

      if (!byKey[key]) {
        byKey[key] = {
          key: key,
          username: row.username,
          display: row.display || row.username,
          platforms: [],
          comments: [],
          tagSets: Object.create(null),
          commentTexts: Object.create(null),
          qualifying: 0,
          entries: 0
        };
        order.push(key);
      }
      var entrant = byKey[key];
      if (entrant.platforms.indexOf(row.platform) === -1) entrant.platforms.push(row.platform);

      var normalizedText = row.comment.trim().toLowerCase();
      if (cfg.ignoreDuplicateComments && entrant.commentTexts[normalizedText]) {
        rejected.push({
          username: row.username,
          display: row.display || row.username,
          platform: row.platform,
          comment: row.comment,
          reason: REASONS.duplicateComment,
          index: index
        });
        return;
      }
      entrant.commentTexts[normalizedText] = true;

      var sig = tagSignature(verdict.tags);
      var repeatedTagSet = !!entrant.tagSets[sig];
      if (cfg.requireDistinctTagSets && repeatedTagSet && cfg.entryMode !== 'per-user') {
        rejected.push({
          username: row.username,
          display: row.display || row.username,
          platform: row.platform,
          comment: row.comment,
          reason: REASONS.repeatTagSet,
          index: index
        });
        return;
      }
      entrant.tagSets[sig] = true;

      entrant.qualifying += 1;
      entrant.comments.push({
        platform: row.platform,
        text: row.comment,
        tags: verdict.tags,
        timestamp: row.timestamp || ''
      });
    });

    var entrants = [];
    order.forEach(function (key) {
      var e = byKey[key];

      if (cfg.requireBothPlatforms && e.platforms.length < 2) {
        e.comments.forEach(function (c) {
          rejected.push({
            username: e.username,
            display: e.display,
            platform: c.platform,
            comment: c.text,
            reason: REASONS.onePlatformOnly,
            index: -1
          });
        });
        return;
      }

      var entries;
      if (cfg.entryMode === 'per-comment') {
        entries = e.qualifying;
      } else if (cfg.entryMode === 'capped') {
        entries = Math.min(e.qualifying, cfg.maxEntriesPerUser);
        if (e.qualifying > cfg.maxEntriesPerUser) {
          e.cappedFrom = e.qualifying;
        }
      } else {
        entries = 1;
      }

      if (cfg.bonusForBothPlatforms && e.platforms.length > 1) {
        entries += cfg.bonusForBothPlatforms;
      }

      e.entries = entries;
      delete e.tagSets;
      delete e.commentTexts;
      entrants.push(e);
    });

    var reasonCounts = Object.create(null);
    rejected.forEach(function (r) {
      reasonCounts[r.reason] = (reasonCounts[r.reason] || 0) + 1;
    });

    var totalEntries = entrants.reduce(function (sum, e) { return sum + e.entries; }, 0);

    return {
      entrants: entrants,
      rejected: rejected,
      config: cfg,
      stats: {
        commentsParsed: (rows || []).length,
        entrants: entrants.length,
        totalEntries: totalEntries,
        rejectedComments: rejected.length,
        reasonCounts: reasonCounts,
        byPlatform: (rows || []).reduce(function (acc, r) {
          acc[r.platform] = (acc[r.platform] || 0) + 1;
          return acc;
        }, {})
      }
    };
  }

  /** Odds of winning a single-winner draw, as a percentage. */
  function oddsFor(entrant, totalEntries) {
    if (!totalEntries) return 0;
    return (entrant.entries / totalEntries) * 100;
  }

  return {
    DEFAULTS: DEFAULTS,
    REASONS: REASONS,
    normalizeConfig: normalizeConfig,
    checkComment: checkComment,
    evaluate: evaluate,
    oddsFor: oddsFor
  };
});
