# TalkHalifax: the platform as it is

_A record of everything running. Last updated December 23, 2026. Update it when something changes._

Live at https://talkhalifax.ca (`talkhalifax.com` and `.org` redirect there). The old
`talkhalifax.alexwmmolloy.workers.dev` address redirects browsers and still serves the agents, Telegram and the Events job. Repo: github.com/TalkHalifax/talkhalifax (moved from a personal account to the TalkHalifax organization on Nov. 7, 2026).

## The pieces

```
 Official sources ──► Newsroom agents (Claude Code cloud routines)
 halifax.ca             │  through scripts/newsroom.mjs → POST /mcp (Bearer NEWSROOM_TOKEN)
 halifaxwater.ca        │
 news.novascotia.ca     ▼
 rcmp.ca           Cloudflare Worker  src/index.ts ──► D1 database "talkhalifax"
 weather.gc.ca          │  /api/*, /auth/*, /mcp, /telegram/webhook, 30-minute cron
 NS Power outages       ├──► ArticleRoom Durable Object per story (live chat)
 Signals (never facts): ├──► Workers AI (Llama Guard screens chat and comments)
 Google Trends,         └──► Telegram bot ──► the editor (approve / discard, notes)
 r/halifax              ▼
                   public/index.html + styles.css + app.js modules (single-page site, static assets)

 Halifax Public Libraries ──► GitHub Action (every 6 hours) ──► POST /api/events/ingest
```

| Part | Where | What it does |
|---|---|---|
| Worker | `src/index.ts` | Routing (`/api/*`, `/auth/*`, chat rooms, the newsroom and Telegram), security headers, the 30-minute cron (current weather, weather warnings, a check that library events are arriving, story stages, old notices (#215), a check on the Transit schedule's end date, starting the GitHub jobs, clean-up, and the daily alert address clean-up, `push sweep`, since #58). The cron's jobs are one list, `CRON_JOBS` in `src/routes/cron-jobs.ts`, which the admin data reads too |
| API routes | `src/routes/` | The site's own `/api/*` handlers, one module per area: `me` (your account, your messages, deleting it), `stories`, `users` (public profiles), `reports`, `mod-tools` (bans, reset links), `comments`, `review` (held drafts, moving stories between stages), `page-stats`. `story-rows.ts` holds the shared story query. `src/index.ts` tries them in order, with the hand-offs to weather, alerts, Transit, events, push and the newsroom between `page-stats` and `comments` |
| Auth | `src/auth.ts` | Password and Google sign-in, sessions (HttpOnly cookie; D1 stores only the SHA-256 of the session id, and raw ids from before #122 are rewritten on next use until #123 removes that), Turnstile, reset links, rate limits. Dev sign-in works only on localhost, and only when `.dev.vars` sets `DEV_LOGIN=1` |
| Halifax Water | `src/halifax-water.ts` | Reads its listing pages (it has no feed), sets how soon each is worked (on the site, only a boil-water advisory pins to Home), and strips the site-wide banner from its pages |
| Stories | `src/stories.ts` | Saving stories and versions, Developing → Articles, comments, approvals |
| Old notices | `src/notice-retire.ts`, `src/notice-dates.ts`, `src/notice-words.ts` | The cron job `notices` (#215): retires old notices, and ends or replaces weather and outage notices, by the rules under [Content model](#content-model). `notice-dates.ts` finds when a notice's own words say it ends, and `notice-words.ts` decides whether they say it's over or warn of danger. If a source can't be read, nothing is retired or ended on its word |
| Share links and cards | `src/routes/share.ts`, `src/routes/share-card.ts` (with `share-card-logo.ts` and `share-card-widths.ts`) | `/s/<id>` and `/og/<id>-v<version>.png` (#142), below. Cards are drawn with resvg in WebAssembly and three bundled fonts (licences in `THIRD-PARTY-NOTICES.md`), started on the first card, never at Worker startup |
| Chat rooms | `src/room.ts` | One Durable Object per story: history, presence, typing, screening, bans, removals |
| Screening | `src/screen.ts` | Rules (slurs, phone numbers, emails, new-account links), then Llama Guard with a 3 s limit. Past the limit, or when the model can't be reached, the message posts on the rules alone |
| Moderation | `src/moderation.ts` | Reports, bans, purges, account deletion |
| Newsroom MCP | `src/mcp.ts` | The tools agents use (below) |
| Telegram | `src/telegram.ts` | Drafts and held updates to the editor with buttons; plain notes |
| Weather | `src/weather.ts` | Environment Canada's current conditions for the small line in the header and Home's Right now. Wind chill and humidex are used only when they apply at that temperature, because the feed can carry stale values. Its link is used only if it's an absolute `http://` or `https://` URL; anything else links to Environment Canada's Halifax page (#168) |
| Weather warnings | `src/alerts.ts` | Environment Canada warnings, watches and statements for the banners, Notices and `conditions`. Feed links are untrusted: a warning's link is used only if it's an absolute `http://` or `https://` URL, falling back to the feed's own link, then to weather.gc.ca (#168) |
| Site | `public/index.html`, `public/styles.css`, `public/app.js`, `public/api.js`, `public/chat.js`, `public/views/` | The page and the CSS design system (`styles.css`, see [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md)). `app.js` is an ES module with the shared helpers, state and routing; `api.js` fetches from `/api`, `chat.js` runs the live chat, and `views/` has one module per view (`home`, `articles`, `notices`, `article`, `moderation`, `user`, `reset`, `profile`). No bundler. The service worker caches every one of these files for offline use: add a new module to `SHELL_FILES` in `sw.js` and bump `VERSION` |
| Transit map | `src/transit.ts`, `public/transit.js`, `scripts/build-transit.mjs` | Live buses and ferries and service alerts from Halifax Transit's GTFS-realtime feeds; route lines and names from its GTFS schedule |
| Events | `src/events.ts`, `public/events.js` | The Events tab and Home's Today in Halifax: Halifax Public Libraries' events for the next two weeks, stored in `feeds` ('events') and shown as the library lists them. The feed refuses Cloudflare, so a GitHub Action (`.github/workflows/events.yml`, started every 6 hours by the Worker's cron, `src/github-jobs.ts`) runs `scripts/fetch-events.mjs`, which posts the raw RSS pages to `POST /api/events/ingest` (Bearer `EVENTS_TOKEN`); the Worker parses and stores them. Feed links and pictures are untrusted: only absolute `https://` links are kept (anything else links to the library's events page), and only `https://` pictures with no quote, parenthesis, backslash or space (anything else shows no picture). `public/events.js` checks both again before rendering |
| Device feed | `src/routes/device.ts` | `GET /api/device/v1` (#192): the weather, warnings, up to 8 current notices and the next 8 library events in one answer of 2 to 4 KB, for small home screens. Public, kept for a minute at Cloudflare (15 seconds when a part is missing), and answers 304 when nothing changed. Fields are only ever added. The contract is in [DEVICE-FEED.md](DEVICE-FEED.md) |
| Push alerts | `src/push.ts`, `public/alerts.js` | Readers opt in from the Alerts section of their profile, no account needed (kinds, quiet hours; `/#alerts` links land there). A new live notice offers the editor "Send alert" on Telegram; only that tap sends. Web Push with VAPID and aes128gcm, done with WebCrypto. An address is deleted when the reader turns alerts off, when its push service says it's no longer valid (or refuses it as invalid while that service is working), after five failed alerts with none getting through in between (a failure, or a refusal as invalid, counts only when that push service was working in the send: the same alert reached another address there and at least half its deliveries there got through (`MIN_OK_SHARE`; 404 and 410 answers are left out of that share), so an outage, a degraded service or a blanket refusal there removes no one, #158, #164), or by the daily cron job `push sweep` (`sweepSubscriptions`, at most once a day, gated by the `push-sweep` row in `feeds`) once nothing has reached or changed it in 180 days (`SWEEP_AFTER_DAYS`, #58) |
| App shell | `public/sw.js`, `public/manifest.webmanifest`, `public/icons/` | Installable app; the service worker keeps the shell, stories you've read and the events list for offline reading, and shows push alerts. When the browser replaces a push subscription, its `pushsubscriptionchange` handler carries the old one's kinds and quiet hours over to the new one, if the old one was still subscribed, and removes the old one (#57); it logs nothing |
| Anonymous counts | `src/stats.ts`, `public/stats.js` | Open pages report to one `StatsHub` Durable Object about every 2 minutes (`POST /api/stats`, capped per IP address by the `STATS_LIMIT` rate limiter; reports over the cap are dropped). It writes totals to D1: each story's impressions and clicks per hour, every 10 minutes, and how many pages are open every 5 minutes. A page's random id stays in the hub's memory for at most about 6 minutes and never reaches D1 |
| Admin site | [TalkHalifax/talkhalifax-admin](https://github.com/TalkHalifax/talkhalifax-admin) | A separate Worker (`talkhalifax-admin`) at `admin.talkhalifax.ca`, in its own repo since Nov. 15, deployed from that repo's `main`. No D1 binding: it reads everything through `AdminApi` over the `PLATFORM` service binding. Read-only for now: Home (what needs the editor, four charts over time), Users, Content (every screen, plus sources) and Administration (job health). Behind the editor's username and password (a signed 12-hour cookie; 5 tries a minute per IP address), or Cloudflare Access if its settings are present, in which case it checks Access's signed token itself. It refuses everything until one of them is set up. It has no `workers.dev` address and never returns email addresses, password hashes, personas or Google ids |
| Admin API | `src/routes/admin-api.ts` | `AdminApi`, a named entrypoint on the main Worker (`export { AdminApi }` in `src/index.ts`) that the admin Worker calls over the `PLATFORM` service binding (since #41). Read-only, six methods: `summary`, `overview`, `users`, `content`, `dataSources`, `jobs`. It has no `fetch` and no public route, checks every argument against allowlists (`MAX_OFFSET` 100,000), and returns only "Bad request" or "Something went wrong" on errors; admin turns "Bad request" into a 400 by its exact text. Those checks, messages and return types are a contract with the admin repo, whose CI type-checks against this file and runs its browser check against this repo's `main`: changes only add, here first, then the admin repo, and an old shape goes only once admin stops using it. `test/unit/admin-api.test.ts` checks it against fixed values and every argument admin sends; the browser check confirms no public path reaches it (404). Never roll the main Worker back past `f05802c` |
| Guidelines | `newsroom/guidelines.md` | How stories are written; bundled into the Worker and served by `get_guidelines` |
| Schema | `migrations/0001`–`0015` | D1 tables (below) |
| Seed stories | `scripts/articles/*.json`, `scripts/build-seed.mjs` | `npm run db:seed:local` builds `scripts/seed.sql` (ignored by git) from the article files and loads it into the local database. Safe to re-run: stories are upserted by id |
| Tests | `test/unit/`, `test/e2e/routes.mjs`, `test/hooks/` | `npm test`: the rules on the Workers runtime (screening, timing, approvals, bans, rate limits, events). `npm run test:e2e`: every page and story kind in a browser, and every `/api` route by direct request (happy path, signed out, not a moderator, wrong origin, unknown id, wrong method; checks labelled "today:" pin current behaviour that a later change may alter on purpose), with throwaway data and fake local users and sessions. `npm run test:hooks`: the agent guard against sample policies in `test/hooks/fixtures/`, and both promote scripts |
| Agent guard | `.claude/hooks/agent-guard.mjs`, `.claude/settings.json`, `.claude/agents/policy/` | Holds each agent that has a policy file to that policy (below) |
| Deploy | `.github/workflows/deploy.yml` | Every push to `main` (which now arrives only by a merged pull request): type check, unit tests, agent guard tests, a check that no protected drafts are left unpromoted, and a browser check (any failure stops the deploy; pull requests run these as the `check` job), D1 migrations, `wrangler deploy`, a smoke test, and a rollback if it fails. Before deploying, it stamps the site version, `v<N>` from the merge commit "Merge pull request #N", into the footer (`#sfVer` in `public/index.html`) and `BUILD` in `public/sw.js`, failing if either placeholder is missing or doubled; the smoke test checks the live footer shows it (#54). It doesn't deploy the admin Worker: the admin repo does (since #47; never bring those steps back, or both repos deploy it) |

## Content model

A **story** has a `kind`:
- `article`: a civic story people can act on or discuss. "What to do" (`actions`, when there is something), body with optional subheadings, key details, live chat, then comments. Older articles keep their `means` points at the bottom.
- `notice`: urgent or safety facts only, no interpretation, no comments. Can be `supersededBy` a newer notice.
- `skip`: a release we decided not to cover (with a reason), so it isn't picked up again.

And a **stage**:
- `draft`: waiting for the editor (every new article when Telegram is on, and anything sent with `review: true`).
- `developing`: on Home with a live chat. Articles move to Articles once quiet: no newsroom update for 12 hours and
  no chat for 3 hours, or after a week.
- `archived`: an article is under Articles, chat closed, comments open. A notice is retired: under Earlier on the Notices
  page, out of check-ins and never current. A significant follow-up can reopen either.

**When a notice retires** (#215). The `notices` cron job checks every 30 minutes. A retired notice reads "No longer
updated", unless its own label already says how it ended. That says only that we stopped updating it, never that anything
was fixed.

| Notice | Retires |
|---|---|
| Over by its own words, or replaced | A day after its last update |
| Missing people, police notices included | Never by age |
| Other police and RCMP notices, even about a fire or an evacuation | 14 days after its last update |
| Boil-water, water-quality, fire, evacuation and other emergencies, from anyone but police. Any mention of a water advisory, an evacuation or sheltering in place counts, unless the whole sentence says there is none | Never by age |
| Halifax Water repairs | After 3 days with nothing new from us or them, even with no end date given. A listed date still ahead holds it until that day has passed, or until 3 days after it for a start date |
| Road work, closures, events and other notices that give an end | The day after it: `endsAt` if set, or else the last date in the text, or a start plus a firm length ("for two weeks") |
| The same, open-ended | Never by age: only a start, "until further notice", no end date or estimate, a loose length ("about two weeks"), "until" anything that isn't a date or time ("until the culvert is replaced"), unless the notice also gives a clear end date, or a sudden closure (a washout, a crash) dated only by when it happened |
| The same, with no date, or only dates already past at its last update | After 14 days with no update |
| Weather and outages | By their source, below |

"Over by its own words" means a label that is a known plain phrase from end to end (`src/notice-words.ts`), such as
"Lifted", "Road reopened" or "Final update". "One lane reopened" doesn't count. An emergency needs its order or advisory
lifted, cancelled, resolved, ended or over, or "Final update". A missing-person notice needs "Located", "Found", "Resolved"
or "Final update", or a headline that plainly says the person was located. One about more than one person needs "Both
located", "All located", "Resolved" or "Final update".

An update waiting for the editor for less than 7 days keeps its notice up. Weather and outage notices close without
approval, with one Telegram note per run:
- **Weather:** the label becomes "Ended" once Environment Canada hasn't listed it on two reads in a row, at least 20
  minutes apart.
- **Replaced:** an older weather or outage notice is marked `supersededBy` the newest of the same kind that isn't
  dated ahead of today.
- **Outages:** the newest notice is retired once fewer than 500 customers are out across the province on two reads in a
  row. Nothing says power was restored.
- An update to one of these still waiting on Telegram is marked `expired` and can't be approved. The Telegram note
  says how many.

A notice can carry the start and end its source schedules (`starts_at`, `ends_at`; `startsAt` and `endsAt` in the API and tools, null when the source gives none, #179). The label readers see follows the clock: "Upcoming", then "Scheduled", then "Scheduled time over". `get_story` still shows the stored label.

Every change is a new row in `story_versions`. Changes to published stories wait in `pending_updates` (ids like `u12`)
until the editor approves.

**Leads** are the queue of possible stories: `open` → `claimed` (2-hour claim) → `done` or `dropped`. Each has a
category that sets priority: P0 `right-now`, P1 `talk-of-the-town` (200+ searches), P2 `money-and-homes`,
P3 `decisions`, P4 `community`.

## Sources

| Source | Used for | How |
|---|---|---|
| halifax.ca news releases | Articles and notices | `scan_sources`, `read_release` |
| halifaxwater.ca notices, alerts and news | Water notices (boil-water advisories, shut-offs, main repairs, traffic advisories) | same; `scan_sources` lists it under `unavailable` if the site can't be read, and marks `sourceChanged` on a page edited since we last handled it. Urgent notices get hourly check-ins |
| news.novascotia.ca | Provincial stories that touch Halifax | same |
| rcmp.ca (Halifax-area detachments) | Police notices, always reviewed | same |
| Environment Canada | Weather warnings (notices and banners), current conditions (header and Home) | `conditions`, cron |
| Nova Scotia Power outage map | Outage notices (2,000+ customers) | `conditions` |
| Halifax Transit GTFS-realtime (gtfs.halifax.ca) | Transit map: vehicle positions and service alerts | `/api/transit/*`, fetched at most every 12 s (alerts 2 min) per Worker isolate |
| Halifax Transit GTFS schedule | Transit map: routes, lines, headsigns, stop names | `.github/workflows/transit.yml`, started daily by the Worker's cron. Up to 3 days before a new schedule starts, it rebuilds with `scripts/build-transit.mjs`, tests, pushes a `transit/schedule-<version>` branch and opens a "New Transit schedule" issue saying when to merge. The pull request is opened and merged by hand, which deploys it. The cron warns the editor from the schedule's last day |
| Halifax Public Libraries events (BiblioCommons RSS) | Events tab and Home, listed as posted | Fetched by the Events GitHub Action every 6 hours (about 16 requests) and posted to the Worker; the cron warns the editor when it's over 26 hours old |
| Google Trends (Nova Scotia) | Signal: raises lead priority | `trending` |
| r/halifax | Signal: something may be happening | `trending` |

## Newsroom tools (MCP at `/mcp`)

`get_guidelines`, `my_profile`, `set_profile`, `scan_sources`, `trending`, `conditions`, `read_release`,
`list_stories`, `get_story`, `publish_story`, `update_story`, `list_leads`, `file_lead`, `prioritize_lead`,
`claim_lead`, `complete_lead`, `room_activity`, `checkin_queue`, `record_checkin`, `await_review`,
`desk_status` (the newsroom at a glance), `notify_editor` (a plain note to the editor on Telegram, 24 a day).

`checkin_queue` gives the check-ins due, in the order to do them: missing-person notices unchecked for 24 hours
(`missingPerson: true`), then live notices, due hourly (`live: true`: weather, outages and urgent Halifax Water ones),
then other stories unchecked for 12 hours. At most 3 of every 5 are live while others are due. Ended notices aren't live,
and replaced or retired ones aren't listed. `desk_status` counts every overdue check-in.

From a terminal or a cloud routine: `node scripts/newsroom.mjs tool <name> [json | @file.json]`.

## Site features

- **Getting around**: the sections run along the header above 760px. At 760px and under (#185) a tab bar stays at the
  bottom of the screen: Home, Notices (with a mark while any are urgent), Events, Transit and You, the profile. Articles
  has no tab: Home's Latest ends with "All articles", and the footer lists every section. A live chat's bar takes the tab
  bar's place, and the tab bar is hidden while someone types on a touch phone.
- **Weather**: icon and "Feels like" in the header (the temperature alone on narrow screens), linking to Environment Canada. Hidden if the reading is over 3 hours old.
- **Home** (#191): blocks in one order for everyone, from `BLOCKS` in `public/views/home.js`. On a phone, top to bottom:
  - **The alert bar** under the header holds weather warnings, then urgent notices that are current (below), each
    newest first. Any beyond the first fold behind "+N more".
  - **Right now**: the weather (left out when the reading is over 3 hours old), weather watches and statements, then up
    to 3 current notices, the most recent first, and All notices. Current means the Notices page's own test: published
    by its source, posted here or made current again in the last 7 days, and not resolved, replaced or retired. Right now
    never repeats a notice the bar holds. Only the newest power outage notice shows, and none of our weather notices, because Environment Canada's own warnings and watches are already there.
  - **Developing**: every developing story as a pinned card with its live people count, the most recently updated first.
    Below 760px it's a sideways swipe row, and the next card peeks in.
  - **Today in Halifax**: the next three library events: those still to start, then those under way, then all-day ones.
    With none left today it's "Coming up", with each event's day. It says the events are the libraries' only, and it's
    hidden when there are none to show.
  - **Latest** (#199): up to 8 settled articles, the most recently changed first (the latest of published, developing
    since and last update), then All articles. Each shows as a post from its author's account (Tessa's, labelled AI):
    avatar, name and time, the headline in body text, then the heart, the comment count and Read more. The post is the
    story's social face, so its likes and comments are the story's own; there is no posts table. Every card is the same
    height. The headline and Read more open the story; the comment button opens it at its comments; the name or avatar
    opens the author's profile. Cards are drawn from a general post shape, ready for people's own posts later. Notices
    aren't in it.
  - **You're caught up**: the end, with links to the other sections.
  - **At 1024px and up**, Right now and Today in Halifax sit in a side column.
  - Home opens as a whole, waiting at most 0.8 seconds after the stories for the weather, alerts and events.
- **Transit** (`#transit`, or `#transit-<route>`): a live map of every bus and ferry (MapLibre, OpenFreeMap tiles),
  updated every 15 seconds. Pick a route to see only it and its line; tap a vehicle for its headsign, next stop, speed,
  seats and the route's service alerts.
- **Articles** and **Notices**: archived articles, and current notices with the rest under Earlier, 24 at a time.
- **Events** (`#events`): what's on at the libraries over the next two weeks, filtered by when, who it's for and area,
  with Highlights from the library's featured events, special events and performances.
- **Alerts**, a section of the profile (old `#alerts` links scroll to it; no account needed): turn push alerts on for urgent notices, pick kinds (weather, outages, roads and transit,
  police and emergencies, other) and quiet hours. Offered under a notice, never on a first visit.
- **Installable and offline**: Add to Home Screen on phones, install on desktop. The footer's Install the app opens the
  browser's own prompt, or on iPhone and Android a card with the steps. Without a connection the app opens,
  shows an offline bar, and stories you've opened and the events list stay readable; chat waits for the connection.
- **Story**: the article or notice, its facts, version notes, the docked live chat (or comments once archived). Articles
  have a heart beside the byline. Notices don't. Both have Share.
- **Share links** (#142): Share on a story gives `https://talkhalifax.ca/s/<id>`, by the share sheet on phones and copied
  elsewhere. That address is the app page with the story's title, description and card for link previews, and the app
  opens the story at `/#article-<id>`. The card, `/og/<id>-v<version>.png`, is 1200x630: logo, section, headline, source
  and date. Only published articles and notices have either. A draft, held, discarded or unknown id answers the same way
  (`/s/` goes to Home, `/og/` is a 404). Another version's card redirects to the current one, so a correction gets a new
  card address. Cards are kept an hour by browsers and a day in the Worker's cache, keyed by id, version and design. A
  story fixed by hand in D1 must have its `version` raised, or the old card stays up to a day. Notices' share pages are
  `noindex`. The old workers.dev address redirects `/s/` and `/og/` to talkhalifax.ca. The service worker never saves
  either, and offline a share link opens the saved app. Other sites keep the previews they saved, whatever we change.
- **Likes** (#130): signed-in readers like an article from its post in Latest or its page, once per account, and can take
  it back. Counts are public. Who liked what is never shown. Signed out, a tap shows "Sign in or create an account to
  like stories." in the page note. `GET /api/stories` and `GET /api/stories/:id` give every story `likes: {count,
  mine}`. `PUT` and `DELETE /api/stories/:id/like` like and unlike (origin checked, signed in, not banned, 120 an hour,
  only articles in Developing or Articles). Offline copies in the service worker store `mine` as false. Deleting an
  account, or a ban with purge, deletes that reader's likes. A plain ban keeps them, as with comments.
- **Chat**: live messages, typing, presence, report (⚑), screening with the text handed back if turned away.
- **Profiles**: your own (messages, password change, delete account, moderator reports) and public ones (the journalist's
  byline links to hers).
- **Moderators**: approve drafts in the browser or on Telegram, remove reported items, ban or ban-and-purge, make reset
  links. Moderators are listed in `ADMIN_USERNAMES` in `wrangler.jsonc`, and for Google sign-in in the `ADMIN_EMAILS` secret.
  - **Moving stories:** a button at the end of a story moves an article between Developing and Articles. On a notice it's
    "Stop updating (moves to Earlier)" or "Make current again" (#215). A retired notice that says it ended, or was
    replaced, has no button.
  - **Reports:** signed-in readers flag a chat message (⚑) or a comment (Report). Moderators see open reports on their
    profile and remove the item or dismiss the report. The editor gets a Telegram note on each item's first report.
  - **Bans:** a ban from posting applies to the person's next message, even in an open chat. Ban and purge also removes
    everything they posted. Moderators and the journalist can't be banned.
  - **Password reset:** password accounts have no email, so a moderator makes a one-time reset link from the person's
    profile (valid 1 hour) and sends it to them. Anyone signed in can change their password or delete their account
    from their profile.
- **Privacy** page at `/#privacy`, linked from the footer and sign-up. The cron deletes rate-limit counters (some
  keyed by IP address) after a day, and expired sessions and reset links. Workers Logs keep each request for up to 7
  days (see Request logs under Web security settings). Change the notice if either changes.

## Data (D1 tables)

Backing up and restoring this data: [RECOVERY.md](RECOVERY.md). D1 Time Travel covers every table below, the whole database at once; chat rooms' Durable Object storage isn't covered.

`users`, `sessions`, `auth_throttle` (rate limits, cleared after a day), `stories`, `story_versions`, `room_stats`,
`message_index` (a copy of every chat message), `comments`, `story_likes` (one row per reader per liked story; accounts
are never hard-deleted, so `src/moderation.ts` removes likes itself rather than relying on the foreign-key cascade), `feeds` (cached weather, weather warnings and library events, plus the cron's failure counts, when the alert clean-up last ran, `push-sweep`, and which weather and outage notices were off their source's list at the last read, `notice-watch`), `leads`,
`pending_updates`, `reports`, `password_resets`, `push_subs` (one row per browser with alerts on: its push address,
keys, kinds and quiet hours; not tied to an account), `story_traffic` (each story's impressions and clicks per hour, kept 400 days), `online_samples` (pages open, every 5 minutes, kept 90 days). `stories.push_sent_at` and `push_count` record a sent alert. Live chat history itself lives in each room's Durable Object storage.

## Secrets and settings

On the Worker (`npx wrangler secret put <NAME>`): `NEWSROOM_TOKEN` (a copy in the git-ignored `.newsroom-token` lets `scripts/newsroom.mjs` use it from a terminal), `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`,
`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` and `ADMIN_EMAILS` (optional, for Google sign-in, none set), `TURNSTILE_SECRET` (set Nov. 6),
`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (push alerts; `node scripts/vapid-keys.mjs`, set Nov. 5), `EVENTS_TOKEN` (library events from GitHub; `node scripts/events-token.mjs` sets it here and on GitHub), `GITHUB_ACTIONS_TOKEN` (fine-grained GitHub token for this repo with Actions read and write, so the cron can start the Events and Transit jobs; a refusal reaches the editor on Telegram).
In `wrangler.jsonc` vars: `ADMIN_USERNAMES`, and `TURNSTILE_SITE_KEY` (public).
On the admin Worker (`--name talkhalifax-admin`): `ADMIN_USER` and `ADMIN_PASSWORD` (16 characters or more), or later `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` for Cloudflare Access, which then replaces the password. It refuses everything until one pair is set, and password sign-in also needs the `LOGIN_LIMIT` rate limit in the admin repo's `wrangler.jsonc`: without it, sign-in is refused (503). Its deploy token is the admin repo's `production` environment secret (Workers Scripts Edit only). To set the password: `npx wrangler secret put ADMIN_USER --name talkhalifax-admin`, then the same for `ADMIN_PASSWORD`. The address is public, so use a passphrase of four or more unrelated words, or one a password manager makes, unrelated to TalkHalifax or Halifax and not reused from another site. Changing it signs everyone out, and **Sign out** ends the 12-hour sign-in on that browser. For Access, first create a self-hosted Access application for `admin.talkhalifax.ca` that allows only the editor's login. The custom domain is set in **Workers & Pages › talkhalifax-admin › Settings › Domains & Routes**.
GitHub secrets: `CLOUDFLARE_API_TOKEN` in the `production` environment, which only `main` can deploy from (Workers Scripts Edit, D1 Edit; it also covers the Workers AI binding), and the repository secret `EVENTS_TOKEN` (the Events workflow).
Cloud routines: environment variable `TALKHALIFAX_TOKEN` (the newsroom token) and network access to `talkhalifax.alexwmmolloy.workers.dev`, the default address in `scripts/newsroom.mjs` (`TALKHALIFAX_URL` overrides it).

## The repo, `main` and the agent guard

**`main` is protected** by a GitHub ruleset (set Nov. 7, 2026, in the repo's settings rather than in files): every change needs a pull request, the `check` job must pass, nobody can bypass it, and force pushes and deleting `main` are refused.

**`.github/CODEOWNERS`** names the editor as owner of every file. The ruleset doesn't require code-owner review yet, because agents act under the editor's GitHub account (#209).

**The agent guard** (`.claude/hooks/agent-guard.mjs`) is a `PreToolUse` hook, registered in `.claude/settings.json`, that runs before every tool call in Claude Code. It runs outside the model, so an agent can't talk past it. It only acts on a subagent with a policy file, `.claude/agents/policy/<name>.json`; the editor's own session and the build agents (no policy file) are unaffected. Policies are always read from the main checkout (`CLAUDE_PROJECT_DIR`). Paths are judged against the session's linked worktree when it runs in one at `.claude/worktrees/<name>/` (as Claude Code desktop does), so the main checkout and other worktrees count as outside the repo. For an agent that has a policy, it checks:

- the tool is in the policy's list (PowerShell is always refused);
- edits stay inside the policy's allowed paths, and reads stay inside the repo;
- each Bash command is one plain command that matches an allowed pattern, token for token;
- WebFetch goes over https to an allowed domain;
- `Task`/`Agent` start only agents the policy names that have a policy of their own.

Whatever a policy says, it refuses:
- edits to anything under `.claude/`, `.github/`, `CLAUDE.md`, `migrations/`, `package.json`, `scripts/`, the test and build config, and the code that allowed commands run in plain Node;
- reading secret files (`.dev.vars`, `.env`, `.newsroom-token`, `.wrangler/` and similar);
- git subcommands outside a short allowlist (status, diff, log, show, add, commit, branch, push and a few more);
- pushes to `main`, force pushes and deletes, and merging pull requests;
- wrangler beyond `dev` (with a short list of flags), `types` and local `d1`, so no deploys, secrets or live database.

**Agents are changed through drafts.** Agent Operations drafts definitions and policies in `agent-drafts/`, which nothing loads. The Security & Infrastructure Reviewer (`trust-reviewer`) checks them, and the orchestrator commits them and opens a pull request. The editor reviews it; `npm run agents:promote` runs on the branch (the editor's, or the orchestrator's when the editor says so), then the branch is pushed and merged.

The promote script (`scripts/promote-agent-drafts.mjs`) needs a clean working tree and moves nothing unless every draft passes. It checks:
- every policy, with the guard's own validator;
- that each definition has a matching policy;
- each definition's front matter: only `name`, `description`, `tools`, `model`, `color`, `effort` and `maxTurns`, with one `name:` equal to the file name, a `tools:` line, no duplicate keys, and no nested lines beyond a list of tools. `hooks`, `mcpServers`, `permissionMode`, `skills` and every other key are refused;
- that every tool the definition lists is in its policy's `tools`.

It then moves the drafts into `.claude/agents/` with `git mv`. No policy agent can run the promote script, or draft its own files, the orchestrator's or Agent Operations' (`agent-ops-*`). A policy file that is broken or has an unknown key refuses every tool. The policy format and the full list are in [`.claude/agents/policy/README.md`](../.claude/agents/policy/README.md). Tests: `npm run test:hooks`, run by CI in the `check` job.

**Protected files are changed through drafts too.** The guard refuses `migrations/`, `package.json`, `test/e2e/`, the wrangler configs, `.github/` and `scripts/` to every agent. A team that owns one writes its change under `protected-drafts/` at the same path (`protected-drafts/test/e2e/routes.mjs` becomes `test/e2e/routes.mjs`), as far as its policy's `edit.allow` grants draft paths. Nothing loads that folder. Once the editor approves the pull request, the orchestrator or the editor runs `npm run drafts:promote` (`scripts/promote-protected-drafts.mjs`) on its branch. It moves each draft into place with `git mv`, only to an allowlisted target (`test/e2e/`, new `migrations/NNNN_name.sql`, `package.json`, the wrangler configs, `.github/workflows/*.yml`, `scripts/*.mjs`), and refuses `.claude/`, `CLAUDE.md`, secrets, the promote scripts, the scripts that set secrets, and any existing migration. CI fails if `main` holds any draft besides the README. `tsconfig*.json` and `vitest.config.*` can't be drafted; the orchestrator changes them on the editor's approval. Details in [`protected-drafts/README.md`](../protected-drafts/README.md).

## Web security settings

**Set on the three Cloudflare zones** (`talkhalifax.ca`, `.com`, `.org`), in the dashboard rather than this repo: Always Use HTTPS, minimum TLS 1.2, HSTS (6 months, no subdomains, no preload), DMARC `p=reject` on all three, SPF `-all` on `.com` and `.org`, and DNSSEC turned on. Bot Fight Mode is deliberately off.

**Set by the Worker** on every response except a chat's WebSocket upgrade (`secured()` in `src/index.ts`): `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin` and `Permissions-Policy` (geolocation for the site itself, for the Transit map's locate button; no camera or microphone). HSTS isn't set here because the zone sends it.

The Content Security Policy is **report-only for now**: it blocks nothing, and browsers only note what it would have blocked. Turn it on as a separate change once the editor has seen a few days with no real violations. It allows unpkg (MapLibre), OpenFreeMap (map styles and tiles), Turnstile, Google Fonts, Google profile photos and library event photos. Inline `style=` attributes are allowed because `public/app.js` uses many.

**Request logs:** Workers Logs (`observability` in `wrangler.jsonc`) records each request's URL, IP address, browser details and approximate location, and for a signed-in reader joining a chat, their account ID (**D6**). The privacy notice describes this, so change it if the logging changes.

## Agents running now

| Agent | Schedule | Routine |
|---|---|---|
| Journalist (Tessa Aldridge, `cloud-routine`) | Hourly at :05 | "TalkHalifax journalist", `trig_01J1HVC3hTLdfBQyN2xhjK5m`, Sonnet 5.5 |
| Desk editor | 11:00 and 23:00 UTC | `trig_01U7Fg6qdLgme9bFHgoV7FSq` |
| Standards editor | 09:15 UTC | `trig_01YRzmnQRAgXf13gagHcVpJH` |
| Site reliability | Every 6 hours at :35 | `trig_01YAnGEpxGBvPPpoBGvJhym1` |
| Source scout | Mondays 14:00 UTC | `trig_01UdfbS7HxRGRS5xxVxLBAJt` |

The agents are Claude Code cloud routines on the Claude plan, with no Anthropic API key. Routines can't attach a custom
MCP server, so each one clones this repo and calls the newsroom through `node scripts/newsroom.mjs`: `list`,
`publish <file.json> [id]`, `wait-review <id>`, and `tool <name> [json | @file.json]` for any MCP tool (`tool list`
names them). Each one's prompt is in `newsroom/routines/`. Routines are managed at claude.ai/code/routines.

See [OPERATING-MODEL.md](OPERATING-MODEL.md) for what each one does. Debt and gaps are tracked in
[GitHub issues](TECH-DEBT.md), and the plan in [ROADMAP.md](ROADMAP.md).

## Known issues and gaps

- **The r/halifax feed refuses the Worker** (HTTP 429 for weeks, 404 on Dec. 21, 2026), so the Reddit signal is missing.
  The journalist reports it and carries on (#211).
- **The library's events feed refuses requests from Cloudflare** (HTTP 403), so GitHub Actions fetches it.
  If that workflow stops, the Events tab and Home keep their last list and the cron warns after 26 hours.
- **A new Transit schedule needs a merge.** The job builds it on a branch and opens an issue, but someone has to open the pull request and merge it on or after the start date. Until then buses show without names or lines once the old schedule ends.
- Cron expressions are in UTC, so routines run an hour later in Halifax local time from November to March.
