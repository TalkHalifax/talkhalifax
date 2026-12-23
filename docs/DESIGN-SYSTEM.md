# TalkHalifax design system

_The rules the site is built on. The tokens live in `:root` at the top of `public/styles.css`; this file explains them.
Change a token there, not a colour in a rule._

## The idea

**White, frosted and quiet.** Home is a short page with an end, on near-white: the weather and current notices ("Right
now"), the developing stories pinned as glass cards ("Developing"), the next few library events ("Today in Halifax"), a
short feed of settled articles as posts from the journalist's account ("Latest"), then "You're caught up". Each story is a room: the article on
the left, its live chat docked beside it. After dark the same system turns to **Charcoal**. Only the colour tokens change.
Colour is held back: ink on paper, with red and amber kept for warnings, and one "splash" colour still to be chosen.

It should feel native: on a phone like an app (no zoom, safe-area aware, a bottom tab bar, sheets, 44px targets, pull to
refresh when added to the home screen), and on a desktop like a calm reading room with the conversation beside it.

## Colour tokens

| Token | Light | Charcoal | Use |
|---|---|---|---|
| `--surface-page` | `#f5f6f7` | `#1c1d1f` | Page background (also on `html`, so glass blurs the right colour) |
| `--surface-solid` | `#ffffff` | `#26282b` | Fields, solid panels |
| `--surface-sunken` | `#eef0f2` | `#18191b` | Chat bubbles, wells |
| `--surface-glass` | white 62% | `#2c2e32` 58% | Cards, header, chat (with `--glass-blur`) |
| `--surface-glass-hover` | white 82% | `#34373b` 72% | Hovered cards |
| `--edge-glass` | ink 7% | white 8% | Glass borders |
| `--line` | `#e3e5e8` | `#35383c` | Dividers |
| `--ink` | `#121417` | `#edeeef` | Text, primary buttons |
| `--ink-muted` | `#5b6168` | `#a3a8ae` | Secondary text |
| `--ink-faint` | `#7e848b` | `#7a7f86` | Hints, off switches |
| `--on-ink` | `#ffffff` | `#121417` | Text on an ink fill |
| `--signal-warn` | `#b3261e` | `#f2a49e` | Warnings, errors, LIVE |
| `--signal-caution` | `#8a5a00` | `#e8be6a` | Watches, advisories |
| `--signal-ok` | `#1d6a86` | `#8ecbe0` | Confirmations |
| `--banner-warn` | `#fbeceb` | `#3a2422` | Solid band behind a city notice or weather warning |
| `--banner-caution` | `#f7f0e3` | `#332b1b` | Solid band behind a watch or statement |
| `--splash` | = `--ink` | = `--ink` | The accent. Points at ink until a brand colour is chosen |

Older names (`--bg`, `--glass`, `--muted`, `--accent`, `--warn`, …) are aliases of these. New code uses the new names.
One exception, by the orchestrator's ruling (#130): a liked heart (`.like[aria-pressed="true"]`) is `--accent`, which
follows `--splash`, so it takes the brand colour when one is chosen.

Rules:
- Text on any surface meets WCAG AA (4.5:1 body, 3:1 large). Check both themes when adding a colour.
- Signal colours mean something. Never use red or amber for decoration.
- `--signal-warn` is for warnings, errors and LIVE, never "Updated". An updated stamp is `--ink` at 600.
- Alert banners are solid, never glass, so they read at a glance over anything.

## Type

| Role | Font | Use |
|---|---|---|
| Display `--f-display` | Inter Tight 600/700 | Page titles (32px), section titles (28px), the wordmark (21px), card headlines |
| Body `--f-body` | Inter 400–700, 16px / 1.55 | Everything else |
| Reading `--f-read` | Inter | Deks (19px / 1.45) and story body |
| Mono `--f-mono` | JetBrains Mono | Bylines, times, roles, small data. Not a post card's time (`.post-at`), which is body |

Headlines use `letter-spacing: -.025em` and `text-wrap: balance`. Labels (kickers, section heads) are 12px, 600,
uppercase, `.1em` tracking. Reading width stays under about 68ch.

## Shape, depth, motion

- Radii: `--radius-s` 8px (small controls), `--radius-m` 12px (buttons, banners), `--radius-l` 18px (cards, forms);
  pills are fully round.
- Depth comes from glass (`--shadow-glass`, `--glass-blur: blur(20px) saturate(1.2)`), not heavy shadows.
- Motion is short and functional: the chat sliding, an update flashing, pull to refresh. Everything has a
  `prefers-reduced-motion: reduce` fallback.

## Layout and breakpoints

| Width | Layout |
|---|---|
| ≥ 1024px | Home is two columns, 32px apart and top-aligned: Developing, Latest and the end in the main one, Right now and Today in a 320px one on the right. With nothing in the side column, the main one fills the width |
| < 1024px | Home is one column: the alert bar, Right now, Developing, Today, Latest, the end |
| ≥ 960px | Story with the chat docked on the right (`--chatw` 400px), full header nav |
| < 960px | The chat becomes a bottom sheet; its header bar toggles it |
| ≤ 760px | The tab bar at the bottom of the screen takes over from the header's sections and profile button; the header keeps the name and the weather |
| < 760px | On Home, Developing becomes a sideways swipe row |
| < 560px | Phone spacing: tighter gutters, smaller section titles, shallower reply indents |

Home content is at most `--page-max` (1200px) wide, centred. The lead story card spans the full row from 760px up; below 760px it is the first card in the swipe row.

Page gutters are `max(28px, safe-area inset)`. The viewport disables pinch zoom (it's an app-like surface), so
text sizes must already be readable: 16px body minimum on inputs to stop iOS zooming.

## Components

| Component | Class | Notes |
|---|---|---|
| Header | `header`, `.name`, `.hnav`, `.me-btn` | Sticky glass bar under the safe area. Above 760px: the name, the weather, the sections and the profile button, which opens the profile. At 760px and under: the name, and the weather at the right |
| Tab bar | `.tabbar`, `.tab-i`, `.tab-dot`, `.tab-me` | Phone navigation, at 760px and under: a `<nav>` fixed to the bottom with five equal tabs (Home, Notices, Events, Transit, You), each a 24px line icon (1.8 stroke) over a 12px name. Solid `--surface-solid`, never glass, with a `--line` hairline on top, so names and icons keep their contrast over anything beneath. Tabs are `--ink-muted` at 500; the current one (`aria-current="page"`) is `--ink` at 700 with its icon filled. In an icon, `.f` is what fills and `.k` is the detail then cut out of it. Views with no tab (Articles, a story, another reader, Privacy) have no current tab. Tapping the current tab goes to the top. You shows the reader's photo or initial once signed in, ringed in `--ink` when current. Notices has an 8px `--signal-warn` dot while there are urgent notices, with the number in its label ("Notices, 2 urgent"); no other counts. The focus ring is inside the tab, and nothing moves. Its height is `--tabbar-h` (56px) plus the safe area: anything that has to clear the bar uses that token. It's hidden on a story with a live chat, whose bar takes the bottom of the screen (`body.live-chat`, set by `applyChatState`), and on touch phones while a text field has focus. After that it comes back 0.4 s later, so it never lands under a finger tapping the button beside the field. Dialogs cover it |
| Transit map | `.tr-*` (styles in `public/transit.js`) | Map and glass side panel. Under 760px the map fills the screen between the header and the tab bar, with the route bar and a details sheet floating on it as glass (service alerts start folded). Buses are `--ink` markers with a direction pointer, ferries `--signal-ok`. Positron or Dark map style follows the colour scheme |
| Events | `.ev-*` (styles in `public/events.js`) | Filter chips (`.nfilters`) for when and who, an area select, Highlights as story cards (photo only when the library has a real one, not its stock banners), then a day-by-day list: time, title, branch, audience pill, caution-coloured flags (Registration required, Full), Cancelled in warn colour and struck through. A date with no time reads "All day". A row opens in place with details and the library link. Under 760px the chips scroll sideways |
| Alerts | `.al-*` (styles in `public/alerts.js`) | A section of the profile, "Alerts on this device" (signed in or not; `#alerts` links scroll to it): kinds as 44px checkboxes, quiet hours with hour selects, one ink button. `.al-offer` is the glass offer under a notice |
| Offline bar | `.offline-bar` | Sticky caution band under the header while there's no connection |
| Weather line | `.wx` | 24px line icon (`--ink`) and 13px muted text, left of the sections on desktop; the "Feels like" words drop under 960px; at the right of the header on phones. Hidden when the reading is missing or over 3 hours old. A link to Environment Canada, with the full reading in its label |
| Install card | `.install` dialog | Opened by Install the app where the browser has no install prompt (iPhone and iPad always). Numbered steps with the Share or ⋮ icon drawn inline; tap outside or × to close |
| Global footer | `.site-foot` | Anchored to the bottom (the body is a full-height column and `main` grows), on every view (hidden under the full-screen Transit map on phones) on the sunken surface. The brand row (app icon, wordmark, one line) sits beside three columns: Read (every section), Stay in the loop (Get alerts; Install the app, on phones and wherever the browser offers its install prompt, hidden inside the installed app; profile; privacy) and Our sources (official sites, ↗ external). The fine print sits under a hairline and ends with the site version (`v<PR number>` live, `dev` locally) in mono at 12px, `--ink-muted`. Four columns on desktop; two under 860px, with sources full width under 560px. Clears the docked chat, and the tab bar on phones |
| App icon | `public/icons/` | A Halifax skyline (lighthouse, the Macdonald Bridge, City Hall's clock tower, the Dominion Building, a church spire, towers behind) over the harbour, navy on pale blue, no words. Rounded for `any`; full-bleed with the skyline inside the 80% safe zone for `maskable`; square for Apple's touch icon; the 32 px favicon is cropped to the bridge and clock tower |
| Home layout | `.home-grid`, `.home-main`, `.home-rail`, `.home-sec`, `.sec-note` | `.home-grid` (max `--page-max`, centred) holds two columns, `.home-main` and `.home-rail` (`#homeSide`). Each block is a `.home-sec`: `#homeRail` (Right now), `#pinsSec` (Developing), `#todaySec` (Today), `#feedSec` (Latest) and `#endSec` (the end). `BLOCKS` in `public/views/home.js` sets their order and which go in the side column at 1024px and up; `place()` moves them there, so reading and Tab order are what's seen at every width, and neither column leaves a hole for the other. Sections sit 36px apart, counting only the ones showing, and carry `hidden` until Home fills them. Home opens as a whole: it says Loading until stories, alerts, weather and events have each answered or failed, at most 0.8 s after the first stories. Coming from another page it opens at once. Events that come later wait until showing them moves nothing in view; weather or alerts that come later still show at the top. Home's h1 is visually hidden (`.sr`). `.sec-note` is one 14px `--ink-muted` line under a section's head. A redraw leaves unchanged HTML alone, and a focused link or button keeps focus if it's still there. Home has no tabs at any width |
| Developing swipe row | `#pins` under 760px | `#pins` becomes a sideways row with scroll-snap (`x mandatory`, cards snap to their start), each card about 85% wide so the next one peeks in; the lead is the first card. Under `prefers-reduced-motion: reduce` there is no snapping, and smooth scrolling is never set. Only `#pins` scrolls sideways, never the page |
| Right now | `#homeRail`, `.rail-body`, `.wx-row` | At every width, up to three parts in order: Weather (current conditions, linking to Environment Canada; left out when the reading is over 3 hours old), Weather watches and statements (warnings stay in the alert bar), and Notices (the 3 newest current ones, then "All notices"). Current is the Notices page's own test: published, or made current again by a moderator, in the last 7 days (the later of `publishedAt` and `developingSince`; the date shown and the order stay by `publishedAt`), and not retired (stage `archived`), resolved or replaced. Never a notice the alert bar holds, even one folded behind "+N more". Each live condition is told once: only the newest power outage notice, and none of our weather notices once Environment Canada's own list has loaded. With none it says "No current notices.", or "No other current notices." while the bar or a watch shows something. Each part is a 13px Inter 600 `--ink` h3 sub-head over a `.feed`, 24px apart. Rows use the two-line feed layout (type and stamp, headline below), except the weather below 1024px: one row (`.wx-row`), its sub-head for screen readers only |
| Today in Halifax | `#todaySec`, `.event-row` | Up to 3 library events: those still to start today, then those under way ("Until 4 p.m."), then all-day ones ("All day"); never cancelled ones. With none left today the head reads "Coming up" and each row gives its day. "Halifax Public Libraries events only." sits under the head, so it never claims to be everything on in Halifax. A row is a `.feed-row`: when (14px 600), title, then place (`--ink-muted`) and the Events tab's `.ev-flag`s (Full, Registration required, Online); it opens the library's page in a new tab. "All events" opens the Events tab. Hidden with no events or when they can't load. If they come after Latest is on the screen, they show only where nothing in view moves, or the next time Home opens |
| You're caught up | `#endSec`, `.end-links` | The end of Home, once stories have loaded: one line and 44px links to Articles, Notices, Events and Transit. Plain, with no picture |
| Section head | `.sec-head`, `.sec-count` | The label style: 12px Inter 600, uppercase, `.1em` tracking, `--ink-muted`. `.sec-count` beside it in 12px mono, tabular, hidden while empty. A head with `.live-h` shows LIVE (12px, 700, `--signal-warn`) only when its `.home-sec` holds a developing (non-archived) card |
| Post card | `.post`, `.post-head`, `.post-av`, `.post-name`, `.post-ai`, `.post-at`, `.post-text`, `.post-acts`, `.like`, `.post-cmts`, `.post-more` | Latest's feed in `#feed`: one post per settled article, the most recently changed first, at most 8, then a 44px "All articles" link (`.more`). Never a notice: Right now carries those. `postCard(post)` in `public/views/home.js` draws any post (`{ key, author: { id, name, avatar, ai }, at, edited, text, open: { article }, likes, comments }`); `storyPost(story)` makes one from an article, as its author's post: the story's social face, whose heart and comments are the story's. Each `.post` is an `<article>` labelled by its text, under the `.feed` hairline with a 1px `--line` bottom border, 14px padding top and bottom, no box or shadow. Every part has a fixed height, so every card is the same size at a given width whatever the text's length: 175px at 560px and under, 153px from 561px up. **Head** (`.post-head`, 40px): the 40px `avatar()` (photo, or initial on its colour) spanning two 20px lines; on the first, the name (`.post-name`, body 15px 600 `--ink`, ellipsis) and, for an agent, the `AI` label (`.role.post-ai`, 11px on a 16px line); on the second, the time (`.post-at`, a `<time datetime>` in Halifax time, body 13px `--ink-muted`, tabular, ellipsis), worded as the story stamp ("Published Dec 20, 3:15 pm" or "Updated …"). The avatar and the name open the author's profile (`data-user`); the name is the button (44px tap, underline on hover, its own ring), the avatar a pointer shortcut beside it. With no author it reads "TalkHalifax", still labelled AI, with no profile link. **Text** (`.post-text`, 10px below): body 15px / 22px at 400 `--ink`, not display type; clamped to 3 lines in a box always 3 lines tall at 560px and under, 2 from 561px up; breaks anywhere rather than overflow. It's a button that opens the story. **Actions** (`.post-acts`, 20px tall, 10px below, 24px apart): the heart (`.like`, `aria-pressed`, "Like this story. 3 likes"; `--ink-muted`, liked it fills in `--accent`), the comment button (`.cmts.post-cmts`: speech bubble and count, `--ink-muted`, `--ink` on hover, labelled "3 comments. Open the comments"), and Read more (`.post-more`, body 13.5px 600 `--ink`, underline on hover) at the right end. The comment button and Read more carry `aria-describedby` pointing at the post's text, so each is told apart by what it opens. Each looks 20px tall but taps at 44px (12px 8px padding, cancelled by a negative margin) and has its own 2px `--focus` ring (offset 2px, `--radius-s`). The card itself is not a target. The text and Read more open the story at its top; the comment button (`data-part="comments"`) opens it with the Comments heading (`#cmH`) scrolled clear of the header and focused once the comments have rendered, never the text box. Numbers are body 12.5px 600 tabular |
| Page note | `.page-note` | One short message for an action (today the like heart: the sign-in prompt and errors). Created once on the body (`role="status"`, `role="alert"` for an error), solid `--surface-solid` with a `--line` border, `--radius-m`, `--shadow-glass`, 13.5px `--ink` text, centred near the bottom of the screen (16px above the safe area, or above the tab bar on phones; 78px on narrow story pages to clear the chat bar). Errors are `--signal-warn`. If it would cover the control that was tapped it moves under the header (`.top`). It clears after 6 s or on the next message, never takes focus, and fades in only when motion is allowed |
| Feed row | `.feed`, `.feed-row` | Right now's rows, and Today's as `.event-row` (Latest uses post cards). A list under a hairline, one row per story: `.pill` as the type label, headline (`.tt`, display 600 16px, balanced) and `.stamp`. At least 44px tall, underline on hover, its own 2px `--focus` outline. Under 560px the type and stamp share the first line with the headline below; inside Right now (`.rail-body`) that two-line layout applies at every width. An empty `.feed` takes no space |
| Timestamp | `.stamp` | 12.5px mono, tabular, `--ink-muted`, never wraps |
| Story card | `.card` (`.lead` spans the full row from 760px up) | Glass; kicker, headline, dek, pills, live viewer count. On Home the headline is the display face with `text-wrap: balance` (lead 700/28px, others 600/17px). `.upd` (a recent update) is `--ink` at 600, not red. The live viewer icon is `--signal-warn` |
| Card footer group | `.ft-start` | Inside `.ft`, groups the stamp and pill on the left; the viewer count after it is pushed right |
| Pill | `.pill` | Status labels (LIVE, Update, area) |
| Alert banner | `.abar` | Solid band on Home for city notices and weather warnings |
| Notice card | `.ncard`, `.ncards`, `.nfilters`, `#nMore` | The Notices page. Current notices are coloured by severity (`urgent`, `disruption`, `info`) and counted in the type chips. The rest are under Earlier, newest first: those past their 7 days keep their severity colour, and retired, resolved or replaced ones are quiet (`resolved`: `--ink-faint` wash, `--ink-muted` text). `allNotices` in `public/views/notices.js` is the one test for current, used by Home, the alert bar and the Notices tab's mark too. A retired notice keeps its label, "No longer updated", which never says the problem is over. Earlier shows 24, then 24 more per tap of a centred "Show more" (`.btn.ghost`): the page stays where it is, focus goes to the first new card, and choosing a type starts again at 24 |
| Notice no longer updated | `.updated-banner.stopped` | On a retired notice's page when its label is "No longer updated", unless the "There's a newer update" banner shows: "We've stopped updating this notice. Check the original for the latest.", with "the original" linking to its source. It takes the place of "Latest update" |
| Byline | `.byline` | Author, date, read time, then the AI disclosure linking to the source. An "Updated" time only if the story has really changed |
| Byline row | `.by-row`, `.by-acts` | On a published story, the byline with its actions (`.by-acts`) beside it on the right, 12px apart, top-aligned, 20px below (18px under 560px): the like heart (`.like`) on an article, then Share, 16px apart. The actions are at least 80px wide, so "Link copied" never reaches the byline. Notices have no heart: they're facts to act on, with no chat or comments. Drafts have neither |
| Share button | `.share`, `.share-said` | On every published article and notice: the share icon and "Share", styled and sized like the heart (20px to see, 44px to tap), `--ink` on hover. Touch devices get the system share sheet; elsewhere it copies the story's `/s/` link and "Link copied" (`role="status"`, 12.5px 600 `--ink`) shows under it for 4 s without moving anything. If copying fails, the link appears selected in a 16px field under the byline (the `.reset-link` box). Both survive a live update |
| What to do | `.todo` | Solid card under the byline with the reader's actions. Left out when there are none |
| Facts | `.facts` | Compact label/value list, copied facts only: under "What to do" on a notice, as "Key details" (`.key-details`) below the story on an article |
| Story subheading | `.body h2` | From a body string starting `## ` |
| Byline | `.byline`, `.author-card` | Mono; links to the author's profile |
| Chat | `.chat`, `.msgs`, `.grp`, `.bubble`, `.composer`, `.send` | Docked on desktop, sheet on mobile |
| Comments | `.comments-sec`, `.cm`, `.creplies` | Archived articles, threaded one level |
| Button | `.btn`, `.send`, `.danger-btn` | 44px minimum; ink fill for the main action |
| Switch | `.switch` | Settings |
| Forms | `.auth-form`, `.auth-err` (`.ok`), `.ts-box` | Sign-in, sign-up with Turnstile, reset |
| Moderation | `.report`, `.mod-tools`, `.rep-done`, `.reset-link`, `.stage-tools` | Moderators only, except `.reset-link`, a box with a link to copy, which Share uses too. `.stage-tools` is the text button at the end of a published story: "Move to Articles (closes and clears the chat)" or "Move back to Developing" on an article, "Stop updating (moves to Earlier)" or "Make current again" on a notice. A retired notice that says it ended, or was replaced, has no button: it would stay under Earlier |
| Legal | `.legal` | Privacy page reading width |
| Landing page | `public/welcome.html`, `.wl-*` (`public/welcome.css`, `public/welcome.js`) | `/welcome`, for people without an account: its own page on `styles.css`, without the app's scripts. Header with the wordmark and Sign in; the opening (one h1 line and one sentence); Right now in Halifax; then Create an account (to `/#signup`, the profile on its Create account tab), Sign in and a quiet "Or go straight to TalkHalifax", so on a phone the warnings come before the sign-up and from 1024px Right now sits beside both; What you get; How we work; Join; then a short footer with Privacy and the sources. Right now shows the device feed's warnings and urgent notices only, as feed rows (Warning pills in `--signal-warn`, watches and statements in `--signal-caution`), then the weather and "Checked at", with the date when it is not today in Halifax. It says "couldn't be checked" for a part that's `null`, never "none", and links to Environment Canada and hfxALERT when the feed fails or scripts are off. It's a polite live region that's redrawn only when what it says changes, and it asks again every 5 minutes while the page is showing. From 1024px up the opening and Right now sit side by side, Right now in a 400px solid panel. Zoom stays on. No pictures but the icon, no counts |
| Admin site | `public/admin.css` in the admin repo | Its own small stylesheet on the same tokens: a centred sign-in card (`.signin`), side menu with Sign out that stacks on phones, glass cards, wide lists that scroll inside their card. Charts use `--ink` only, one measure per plot with a shared zero baseline; hover shows the exact value and every chart can show as a table |

### Site version

The footer's `v<N>` and the service worker's build name are stamped at deploy:

- The stamp runs in the deploy job only, after checkout and before `wrangler deploy`, never in `check`, and it's never committed.
- The value is `v<N>` (`^v[0-9]+$`). N comes from the merge commit subject "Merge pull request #N" (or a squash subject ending "(#N)").
- It replaces `dev` with `v<N>` inside `<span class="sf-ver" id="sfVer">dev</span>` in `public/index.html` and inside `const BUILD = "dev";` in `public/sw.js`, giving `<span class="sf-ver" id="sfVer">v54</span>` and `const BUILD = "v54";`. Each string must occur exactly once, otherwise the step fails.
- Unstamped is `dev`. Saved stories live in the fixed `th-v7-data` cache, which never follows the version. The `th-vN` base is still bumped by hand when the cache layout changes; it is now `th-v10`.
- The landing page is saved in the shell cache under `/welcome`, never under `/`, so a visit to it leaves the app's saved page alone.
- Saved stories (`/api/stories` and `/api/stories/:id`) always store `likes.mine` as `false`, so a shared device never shows another reader's like offline. The page still gets the live answer as it came; activating the worker rewrites any stories already saved.

## Voice in the interface

Plain Canadian English, short and specific. Say what happened and what to do: "That wasn't posted: phone numbers can't
be shared here, to keep people safe." No exclamation marks, no "Oops", no em dashes. Buttons name the action
("Remove it", "Make a password reset link").

## Accessibility checklist

- Every control 44×44px minimum, a visible `:focus-visible` ring, keyboard-reachable.
- Colour never carries meaning alone (warnings also say "Warning").
- Live regions for chat and updates; `prefers-reduced-motion` respected.
- Both themes checked at 375px and 1440px before shipping a visual change.

## Next for the native experience

- Choose the `--splash` brand colour.
- A small component page (`/#styleguide`, moderators only) that renders every component in both themes, for review.
