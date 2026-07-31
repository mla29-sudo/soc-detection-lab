/*
 * graph.js - pull comments straight from a post via Meta's Graph API.
 *
 * SCOPE, because it is not obvious and gets people stuck:
 *
 *   - Works ONLY on posts owned by an Instagram Business/Creator account or a
 *     Facebook Page that your access token administers. There is no API for
 *     reading comments on someone else's post.
 *   - Instagram exposes a like COUNT but never the list of accounts who liked.
 *     A "must like the video" rule cannot be verified through this API by
 *     anyone, ever. Paste the likers list by hand for that rule.
 *
 * Everything runs in the browser. The token lives in the page (and optionally
 * localStorage) and is never sent anywhere except graph.facebook.com.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GW = Object.assign(root.GW || {}, { graph: api });
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Bump when Meta retires a version; errors below surface the deprecation
  // message verbatim so it is obvious when that day comes.
  var VERSION = 'v21.0';
  var BASE = 'https://graph.facebook.com/';

  /* ------------------------------------------------------------ URL parsing */

  var IG_URL = /instagram\.com\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i;
  var FB_POSTS = /facebook\.com\/[^/]+\/posts\/([A-Za-z0-9._-]+)/i;
  var FB_PERMALINK = /facebook\.com\/permalink\.php\?story_fbid=([0-9]+)&id=([0-9]+)/i;
  var FB_VIDEOS = /facebook\.com\/[^/]+\/videos\/([0-9]+)/i;
  var FB_SHARE = /facebook\.com\/share\/[pvr]\/([A-Za-z0-9_-]+)/i;

  /**
   * Work out which platform a pasted link belongs to and pull out whatever
   * identifier it carries.
   *
   * @returns {{platform: string, kind: string, shortcode?: string, postId?: string, resolvable: boolean, note?: string}}
   */
  function parsePostUrl(url) {
    var raw = String(url || '').trim();
    if (!raw) return { platform: null, kind: 'empty', resolvable: false };

    var m = IG_URL.exec(raw);
    if (m) {
      return { platform: 'instagram', kind: 'shortcode', shortcode: m[1], resolvable: true };
    }

    m = FB_PERMALINK.exec(raw);
    if (m) {
      return { platform: 'facebook', kind: 'postId', postId: m[2] + '_' + m[1], resolvable: true };
    }

    m = FB_POSTS.exec(raw) || FB_VIDEOS.exec(raw);
    if (m) {
      // Bare numeric id needs the page id prefixed before it can be queried.
      return { platform: 'facebook', kind: 'partialPostId', postId: m[1], resolvable: true };
    }

    m = FB_SHARE.exec(raw);
    if (m) {
      return {
        platform: 'facebook',
        kind: 'share',
        shortcode: m[1],
        resolvable: false,
        note: 'Facebook /share/ links carry no post id. Open the post on facebook.com and copy the URL from the address bar, or pick it from the list below.'
      };
    }

    if (/instagram\.com/i.test(raw)) {
      return {
        platform: 'instagram',
        kind: 'unknown',
        resolvable: false,
        note: 'That looks like an Instagram link but not a post link. Use the URL of a specific post or reel.'
      };
    }
    if (/facebook\.com/i.test(raw)) {
      return { platform: 'facebook', kind: 'unknown', resolvable: false, note: 'Not a recognised Facebook post URL.' };
    }
    return { platform: null, kind: 'unknown', resolvable: false, note: 'Not an Instagram or Facebook link.' };
  }

  /* --------------------------------------------------------------- requests */

  function buildUrl(path, params) {
    var qs = Object.keys(params || {})
      .filter(function (k) { return params[k] != null && params[k] !== ''; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); })
      .join('&');
    var clean = String(path).replace(/^\//, '');
    return BASE + VERSION + '/' + clean + (qs ? '?' + qs : '');
  }

  function GraphError(message, detail) {
    var err = new Error(message);
    err.name = 'GraphError';
    err.detail = detail || null;
    return err;
  }

  /**
   * One Graph call. `fetchImpl` is injectable so the transforms can be tested
   * without a network.
   */
  function request(url, fetchImpl) {
    var f = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    if (!f) return Promise.reject(GraphError('No fetch available in this environment'));

    return f(url).then(function (res) {
      return res.json().catch(function () {
        throw GraphError('Graph API returned a non-JSON response (HTTP ' + res.status + ')');
      }).then(function (body) {
        if (body && body.error) {
          var e = body.error;
          throw GraphError(e.message || 'Graph API error', e);
        }
        if (!res.ok) throw GraphError('Graph API error (HTTP ' + res.status + ')');
        return body;
      });
    });
  }

  /**
   * Walk `paging.next` until the data runs out. Giveaway posts routinely have
   * thousands of comments, so this is not optional.
   */
  function requestAll(url, fetchImpl, onProgress, maxPages) {
    var out = [];
    var pages = 0;
    var cap = maxPages || 200;

    function step(next) {
      return request(next, fetchImpl).then(function (body) {
        var batch = (body && body.data) || [];
        out = out.concat(batch);
        pages++;
        if (onProgress) onProgress(out.length, pages);
        var more = body && body.paging && body.paging.next;
        if (more && pages < cap) return step(more);
        return out;
      });
    }
    return step(url);
  }

  /* ------------------------------------------------------------- discovery */

  /** Pages this token administers, plus any linked IG Business account. */
  function listAccounts(token, fetchImpl) {
    var url = buildUrl('me/accounts', {
      fields: 'id,name,access_token,instagram_business_account{id,username,name}',
      limit: 50,
      access_token: token
    });
    return requestAll(url, fetchImpl).then(function (pages) {
      return pages.map(function (p) {
        return {
          pageId: p.id,
          pageName: p.name,
          pageToken: p.access_token || token,
          instagram: p.instagram_business_account
            ? { id: p.instagram_business_account.id, username: p.instagram_business_account.username }
            : null
        };
      });
    });
  }

  /**
   * Instagram gives no lookup-by-shortcode endpoint, so match the pasted link
   * against the account's own media permalinks.
   */
  function findInstagramMedia(igUserId, shortcode, token, fetchImpl, onProgress) {
    var url = buildUrl(igUserId + '/media', {
      fields: 'id,permalink,caption,timestamp,media_type,comments_count,like_count',
      limit: 50,
      access_token: token
    });
    return requestAll(url, fetchImpl, onProgress, 20).then(function (media) {
      var hit = media.find(function (m) {
        return m.permalink && m.permalink.indexOf('/' + shortcode) !== -1;
      });
      return { match: hit || null, candidates: media.slice(0, 25) };
    });
  }

  function findFacebookPost(pageId, parsed, pageToken, fetchImpl) {
    var wanted = parsed.kind === 'postId'
      ? parsed.postId
      : pageId + '_' + parsed.postId;

    var url = buildUrl(pageId + '/posts', {
      fields: 'id,permalink_url,message,created_time,comments.summary(true).limit(0)',
      limit: 50,
      access_token: pageToken
    });
    return requestAll(url, fetchImpl, null, 10).then(function (posts) {
      var hit = posts.find(function (p) {
        if (p.id === wanted) return true;
        // Match on the trailing numeric id too - URL forms vary a lot.
        var tail = String(p.id).split('_').pop();
        return parsed.postId && tail === String(parsed.postId).split('_').pop();
      });
      return { match: hit || null, candidates: posts.slice(0, 25) };
    });
  }

  /* -------------------------------------------------------------- comments */

  /**
   * Instagram comments on your own media, replies included.
   * `username` is available here; on Facebook it often is not (see below).
   */
  function fetchInstagramComments(mediaId, token, fetchImpl, onProgress) {
    var url = buildUrl(mediaId + '/comments', {
      fields: 'id,text,timestamp,username,like_count,replies{id,text,timestamp,username}',
      limit: 50,
      access_token: token
    });
    return requestAll(url, fetchImpl, onProgress).then(function (items) {
      return flattenInstagram(items);
    });
  }

  function flattenInstagram(items) {
    var rows = [];
    (items || []).forEach(function (c) {
      if (c.username) {
        rows.push({ username: c.username, comment: c.text || '', timestamp: c.timestamp || '', platform: 'instagram' });
      }
      var replies = (c.replies && c.replies.data) || [];
      replies.forEach(function (r) {
        if (r.username) {
          rows.push({ username: r.username, comment: r.text || '', timestamp: r.timestamp || '', platform: 'instagram' });
        }
      });
    });
    return rows;
  }

  /**
   * Facebook comments on a Page post.
   *
   * `from` is only populated for commenters who have authorised the app, which
   * for a public giveaway is almost nobody - Meta locked this down in 2018.
   * Comments without it are returned with `username: null` so the caller can
   * report honestly rather than silently dropping entrants.
   */
  function fetchFacebookComments(postId, pageToken, fetchImpl, onProgress) {
    var url = buildUrl(postId + '/comments', {
      fields: 'id,message,created_time,from{id,name}',
      filter: 'stream',
      limit: 100,
      access_token: pageToken
    });
    return requestAll(url, fetchImpl, onProgress).then(function (items) {
      return flattenFacebook(items);
    });
  }

  function flattenFacebook(items) {
    return (items || []).map(function (c) {
      return {
        username: (c.from && c.from.name) || null,
        userId: (c.from && c.from.id) || null,
        comment: c.message || '',
        timestamp: c.created_time || '',
        platform: 'facebook'
      };
    });
  }

  /** Rows -> the "user: comment" text the existing importer already parses. */
  function toImportText(rows) {
    return (rows || [])
      .filter(function (r) { return r.username; })
      .map(function (r) {
        return r.username + ': ' + String(r.comment || '').replace(/\s*\n\s*/g, ' ').trim();
      })
      .join('\n');
  }

  function countAnonymous(rows) {
    return (rows || []).filter(function (r) { return !r.username; }).length;
  }

  return {
    VERSION: VERSION,
    buildUrl: buildUrl,
    parsePostUrl: parsePostUrl,
    request: request,
    requestAll: requestAll,
    listAccounts: listAccounts,
    findInstagramMedia: findInstagramMedia,
    findFacebookPost: findFacebookPost,
    fetchInstagramComments: fetchInstagramComments,
    fetchFacebookComments: fetchFacebookComments,
    flattenInstagram: flattenInstagram,
    flattenFacebook: flattenFacebook,
    toImportText: toImportText,
    countAnonymous: countAnonymous
  };
});
