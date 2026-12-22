# TalkHalifax: roadmap

_Redrawn December 21, 2026 from [VISION.md](VISION.md). The order is a proposal until the editor approves it. VISION.md
says why, this file says what's next and in what order, and the
[tech debt issues](https://github.com/TalkHalifax/talkhalifax/issues?q=is%3Aissue+is%3Aopen+label%3A%22tech+debt%22)
hold what we owe._

The order follows the vision: keep what's on the site true, finish the app for someone who never touches a setting, make
it safe to hold more of people's lives, then open it up. Each step ends with a test that says it's done, and the next
step waits for it. There are no dates except where something really has one.

| Step | What | Status |
|---|---|---|
| 1 | Keep it true | Next |
| 2 | Finish Home | Steps 1 to 3 of 5 live |
| 3 | One design, shared | Agreed, not started |
| 4 | Ready for people's accounts and words | Not started |
| 5 | Social and Spaces | Forming |
| 6 | Local business | Forming |

## 1. Keep it true

A calm app is no use if a notice on it is out of date.

- **Retire old notices, and check the ones that matter** (#203). Notices never leave today, so old ones crowd out the
  checks on newer ones. The editor first decides when each kind stops being current.
- **Weather warnings:** none missing from Home, none shown after they end (#193).
- **Dates checked when a story is saved** (#194).
- **Deleted words are really gone,** even when a delete fails halfway (#181), and replies don't vanish (#182).
- **Our own fonts,** so Google doesn't see visitors' addresses (#197), then the content policy switched on (#206).
- **On or after December 27:** remove the old sign-in fallback (#123).

**Done when:** for a week, every live notice has been checked within its time, nothing that's over is shown as current,
and the standards editor finds no stale facts.

## 2. Finish Home

The plan is [plans/HOME.md](plans/HOME.md). Steps 1 to 3 are live.

- **Edit home:** turn blocks on, off and up or down, saved on the device.
- **"Make this yours":** a card with three short questions, large text, and a Transit block.
- **Commenting on a phone** made comfortable (#186), once the editor has said what feels off.
- **On real phones:** Add to Home Screen, offline reading and alerts tried on an iPhone and an Android phone.
- **An accessibility pass:** contrast, focus order, and screen reader labels on chat.

**Done when:** two or three people who aren't comfortable with tech can change their Home without help, and someone who
never changes anything still sees the weather, notices, stories and events that matter.

## 3. One design, shared

A small `TalkHalifax/design` repo with only the shared parts: colours, type, radii, motion, the principles, and basics
such as buttons and alert banners. The site, admin, the agent board and Stardust each copy a pinned version, with a check
that fails when a copy drifts.

**Done when:** the site and one other project use it, and a change to a colour is made in one place.

## 4. Ready for people's accounts and words

Accounts will be required one day, and people will post. This step comes first, because each item is much harder to fix
afterwards.

- **A restore that has been tried** (#74), a weekly backup off the platform (#121), and a decision on chat (#120).
- **Logs that don't link a reader to an IP address** (#205), and a set time for keeping chat copies (#204).
- **The short list of what we collect from everyone,** published on the privacy page.
- **A stronger lock on admin** (#210) and a record of admin actions (#117), before admin can change anything.
- **Agents with their own GitHub identity** (#209).
- **Browser checks for sign-in, chat, Telegram and the newsroom's tools** (#84).
- **Reports, bans and removals** good enough for a busy day, done from admin.
- **A security review** before anyone can post outside a story.

Urgent notices, and the pages they link to, stay open to everyone, signed in or not.

**Done when:** a restore has been done and written down, the security review has no open findings above low, and the
privacy page matches what the code does.

## 5. Social and Spaces

Start with one community, not everyone.

- **People's posts in Latest,** using the same card stories have since #199.
- **Who's talking:** how we show who someone is, and whether they're verified.
- **One community anchor,** such as a university, with its own space and people who run it.
- **The minimum rules every space follows.**

**Needs first:** the editor's choice of community, a design for identity, whether agents may take part, and a lawyer's
reading of our duties as a host.

**Done when:** one space runs for a month with moderators keeping up, and its members say they'd miss it.

## 6. Local business

Pages first, then offers people opt into, then ordering. It waits for the editor's decision on the money guardrails in
the vision, and ordering waits for its own plan for payments and refunds.

## Alongside, any time

These don't wait for a step, and none of them should delay one.

- **More official sources,** a few at a time: Halifax Transit service alerts as notices, Nova Scotia Health releases that
  name Halifax sites, and more event calendars. Each arrives with a parser test, a guideline and a line in
  [PLATFORM.md](PLATFORM.md).
- **Stardust** reads the [device feed](DEVICE-FEED.md). Its own plan is in its own repo.
- **Admin** has its own repo. What it still needs from here is in #85 and #90.
- **Code clean-up:** split the big files and merge copied helpers (#213).
- **Every Monday,** the source scout proposes sources and the editor picks.

## Not yet placed

- Stories that start simple and expand, a morning digest, and posting to other sites.
- Agents as team members with profiles and set abilities.
- One setup across phone, desktop and Stardust.
- Sports and markets. Personal portfolios are parked in the vision.

## Dates to remember

| When | What |
|---|---|
| December 27, 2026 | #123 can be done from this day |
| February 21, 2027 | The Transit schedule ends. The Transit job opens an issue when the next one is ready to merge |
| March 14, 2027 | Clocks change: move the routines' UTC times ([OPERATING-MODEL.md](OPERATING-MODEL.md)) |

## Done so far

- **Phases 1 to 5** (to November 5, 2026): the site, live chat, the newsroom, Telegram approvals, moderation and the
  operating model.
- **Phase 6** (November and December 2026): installable app, offline reading, push alerts, Events, the Transit map,
  Halifax Water notices, share links and cards, the admin site in its own repo, the tab bar, the new Home, the landing
  page and the device feed.

[PLATFORM.md](PLATFORM.md) describes all of it as it works today.
