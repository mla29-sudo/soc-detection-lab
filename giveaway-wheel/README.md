# 🎡 Giveaway Wheel

A spinning wheel for picking giveaway winners from **Instagram** and **Facebook**
comments — with the entry rules you actually announced ("tag 2 friends", "like the
video", "follow the page") enforced automatically, and a draw anyone can verify.

Open `index.html` in a browser. That's it. No install, no build step, no server,
no account. Everything runs locally and nothing you paste ever leaves your machine.

---

## Read this first: how comments get in

**You can auto-fetch comments from your own posts. You cannot from anyone else's.**

The Meta Graph API exposes comments only on media owned by an Instagram
Business/Creator account or a Facebook Page that your access token administers.
For posts you don't own there is no API at any price — sites that claim otherwise
are scraping, which breaks Meta's terms and breaks constantly.

So there are two paths:

- **Your own post** → paste the link, hit *Fetch comments*. See
  [Auto-fetching](#auto-fetching-from-your-own-posts) below for the one-time setup.
- **Anyone else's post** → paste the comments in by hand, four supported formats:

| Source | How |
|---|---|
| **Copy/paste** | Select the comment thread in your browser and paste it in. The parser strips "Reply", "3 likes", timestamps and other interface noise. |
| **One per line** | `username: comment text` — also works with `—`, `\|` or a tab as the separator. |
| **CSV** | Any file with a `username`-ish and a `comment`-ish column header. This is what comment-export tools produce. |
| **JSON** | A Graph API export (`{"data":[{"from":{"username":…},"text":…}]}`) or a plain array. |

Sample files for each format are in [`sample-data/`](sample-data/), or click
**Load sample data** in the app.

## Auto-fetching from your own posts

Open **Fetch comments from a post link** in step 1, paste an access token and the
post URL, and the comments land in the box above — replies included, paginated all
the way through.

### One-time setup

1. Convert the Instagram account to **Business** or **Creator** (free, in the
   Instagram app under *Settings → Account type*), and link it to a Facebook Page.
2. Create an app at [developers.facebook.com](https://developers.facebook.com/apps/)
   — type **Business**.
3. Open [Graph API Explorer](https://developers.facebook.com/tools/explorer/),
   select your app, and add these permissions:
   `pages_show_list`, `pages_read_engagement`, `instagram_basic`,
   `instagram_manage_comments`.
4. **Generate Access Token**, copy it, paste it into the app, and hit **Check token** —
   it lists the Pages and Instagram accounts the token can reach.

While your app is in Development mode this works for accounts you administer, which
is all a personal giveaway needs. Publishing the app to other people's accounts is
what requires App Review and Business Verification.

Explorer tokens expire in about an hour. For a token that lasts ~60 days, exchange it
via the [Access Token Tool](https://developers.facebook.com/tools/accesstoken/) or the
`oauth/access_token` endpoint.

### What the token does and where it goes

The token stays in your browser and is sent only to `graph.facebook.com`. It is
**not** stored unless you tick *Remember on this device*, and *Forget token* clears
it. It is never committed to the repo or sent to any server of mine — there is no
server. Treat it like a password: anyone holding it can read and post as your Page.

### Limits worth knowing before you rely on this

| | Works? |
|---|---|
| Comments + replies on your own IG post | ✅ |
| Comments on your own FB Page post | ✅ *(see below)* |
| Any post you don't own | ❌ no API exists |
| **Who liked** a post | ❌ Instagram exposes only a *count*, never the list |
| Follower check | ❌ not available for this purpose |

Two that bite in practice:

- **Facebook hides commenter names.** Since 2018, a comment's `from` field is only
  populated for people who have authorised your app — for a public giveaway that's
  usually nobody. Those comments arrive with no author and are reported as dropped
  rather than silently discarded. Facebook entrants often still have to be added by
  hand. Instagram does not have this problem; usernames come through fine.
- **Facebook `/share/p/…` links** carry no post id and cannot be resolved. Open the
  post on facebook.com and copy the URL from the address bar instead.

Because the like-list is not obtainable by anyone, the *must like the video* rule
still needs the likers pasted in by hand:

### Likes and follows

A comment cannot prove somebody liked your video or follows you — that information
simply isn't in the comment. To enforce those rules, paste the handles from your
post's likes list (or a followers export) into **Likes & follows**. Anyone not on
the list gets disqualified with a reason you can show.

---

## What it does

### Entry rules

- **Tag N people** — default 2, any number you like
- **Tags must be different people** — blocks `@bob @bob @bob`
- **Tagging yourself doesn't count**
- **Required word or hashtag** — matched against the comment *excluding* @mentions,
  so someone can't satisfy "must say done" by tagging `@x_done`
- **Banned words**
- **Must be on the likes list / followers list**
- **Exclusion list** — your own brand accounts, past winners, staff

### Extra entries

- One entry per person, one per qualifying comment, or one per comment up to a cap
- **Extra entries must tag different friends** — stops one person farming entries by
  reposting the same tags
- Identical repeated comments are ignored
- Optional bonus entries for entering on both platforms

### Both platforms at once

Instagram and Facebook comments go into separate tabs and are merged into one pool.
The same handle on both counts as one person (toggleable), and you can require
entry on both platforms or hand out bonus entries for it.

### The draw

The wheel gives each entrant an arc proportional to their entry count, so what you
see matches the actual odds. Winners are removed from the wheel as they're drawn, so
nobody wins twice.

It's built to be quick:

- **The wheel rebuilds itself.** Paste comments or flip a rule and the entrant list,
  odds and commitment update on their own — no "Build the wheel" click needed. (The
  button is still there if you want an explicit rebuild.)
- **Spin length** is a dropdown: `Fast · 2.5s` (default), `Normal · 4s`, `Dramatic · 7s`.
- **Auto-spin all winners** (on by default) rolls straight through a multi-winner draw
  from a single click — three winners takes about 9 seconds total. Turn it off to
  spin one at a time for a live audience.
- **Space bar** spins.

Your speed, sound and auto-spin choices are remembered.

### Exports

- **Copy announcement** — winners, entrant count, seed and commitment, plus the Meta
  disclaimer, ready to paste into a post
- **Entrants CSV** — every entrant with their entries and odds
- **Audit file** — JSON containing the seed, commitment, rule set, full entrant list
  with weights, winners, and every disqualification with its reason

---

## Proving the draw was fair

Winners are picked by a seeded generator, not by where the animation happens to
stop. The wheel is told where to land. That is deliberate: it means the result
depends only on the seed and the entrant list, so it can be recomputed and checked
by anybody — which a frame-timing-dependent spin can never be.

To run a draw nobody can accuse you of rigging:

1. Build the wheel and copy the **commitment** — `SHA-256(seed + "|" + entrant list)`.
2. **Post the commitment publicly before you close entries.**
3. Spin, then publish the **seed** with the winners (the announcement text does this
   for you).
4. Anyone can now re-enter the same comments and seed, get the same commitment hash
   — proving the entrant list wasn't edited afterwards — and the same winners.

The commitment covers the entrant list *and* the entry weights, so adding a friend,
dropping someone, or quietly bumping somebody's entry count after publishing the
hash will not match.

Verify a published draw from the audit file without the UI:

```js
const rng = require('./js/rng.js');
const audit = require('./giveaway-audit-2026-07-31-12-00-00.json');

// audit.entrants carries the key + entries the fingerprint is built from
rng.commitment(audit.seed, audit.entrants) === audit.commitment;   // list untampered

rng.drawWinners(audit.entrants, audit.seed, audit.winners.length)  // same winners
   .map((w) => w.handle);
```

---

## Layout

```
giveaway-wheel/
├── index.html          three-step UI: import → rules → spin (auto-rebuilds)
├── css/styles.css
├── js/
│   ├── graph.js        Meta Graph API: post lookup + comment fetching
│   ├── rng.js          SHA-256, seeded PRNG, weighted draw, commitments
│   ├── parser.js       paste/CSV/JSON/block-paste → comment rows
│   ├── rules.js        eligibility engine + entry weighting
│   ├── wheel.js        canvas wheel, spin animation, confetti
│   └── app.js          DOM wiring
├── tests/              65 Node tests, no dependencies
└── sample-data/        one file per supported import format
```

`rng.js`, `parser.js` and `rules.js` have no DOM dependencies and run unchanged in
Node, which is what the test suite exercises.

```bash
npm test          # or: node --test "tests/*.test.js"
```

---

## Opening it on your phone

The app is designed for phone use — you'll be pasting comments and spinning on the
same device you run the giveaway from. Deploying once gives you a URL to bookmark:

```
https://<user>.github.io/<repo>/
```

[`.github/workflows/deploy-giveaway-wheel.yml`](../.github/workflows/deploy-giveaway-wheel.yml)
runs the test suite and publishes this folder as the Pages site on every push that
touches it. It deploys straight from a feature branch — no merge to `main` needed —
and Pages is free on public repos.

**One-time setup:** a repo admin has to flip *Settings → Pages → Source* to
**GitHub Actions** before the first deploy works. Creating a Pages site is an
admin-scoped API call and a workflow's `GITHUB_TOKEN` doesn't have it, so the
`configure-pages` step fails with *"Resource not accessible by integration"* until
the site exists. After that it's a no-op and deploys are fully automatic.

**Add it to your home screen** so it opens full-screen with its own icon, no browser
chrome: *Share → Add to Home Screen* on iOS Safari, or *⋮ → Add to Home screen* on
Android Chrome. The web manifest and icons are already wired up.

Phone details that are handled: no horizontal scrolling, thumb-sized controls, inputs
at 16px so iOS doesn't zoom when you focus a field, and safe-area padding so nothing
hides under the notch or home indicator.

### Other ways to host

It's static — any host works, no build:

```bash
# local, or over your wifi from a laptop to your phone
python3 -m http.server 8000     # http://<laptop-ip>:8000/giveaway-wheel/
```

Netlify or Vercel work by dropping the folder in. Opening `index.html` straight from
disk works too on a desktop.

---

## Running a giveaway that doesn't get taken down

Meta's [promotion guidelines](https://www.facebook.com/policies_center/pages_groups_events)
apply to you, not to this tool. In short:

- You must state that your promotion is **not sponsored, endorsed or administered by,
  or associated with, Instagram or Facebook**. The announcement export includes this line.
- You are responsible for the official rules, the eligibility terms, and compliance
  with any applicable laws and lottery/prize regulations.
- **Don't ask people to tag themselves in content they aren't actually in.**
- Requiring shares to a personal timeline is not permitted as an entry mechanism —
  tagging in comments is.

Also worth doing: announce the exact rules *before* the giveaway, post the
commitment hash before entries close, and publish the disqualification list with
the result. Most "the giveaway was rigged" accusations die instantly when the
reasons are public.

---

## Limitations, stated plainly

- Comments are imported, not fetched live — see the section at the top.
- Likes and follows can only be checked against a list you supply.
- Facebook names with spaces are matched by display name, so two people with the
  same name are treated as one entrant. Prefer a CSV with profile IDs if that's a
  risk for your audience size.
- `@Tom Lind`-style Facebook mentions of full names count the first word only, which
  is still one tag per person tagged — the count stays correct.
- Everything lives in browser `localStorage`; clearing site data clears your setup.
