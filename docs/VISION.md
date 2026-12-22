# TalkHalifax: vision

_Last updated December 15, 2026. This is a living document: see [How this document works](#how-this-document-works)._

## What it is

**TalkHalifax is a community-driven platform for the people of Halifax. It shapes itself around your needs and shows
you what matters to you. It's built by AI and made for people: a human-first way to stay close to your city in an
uncertain, constantly changing world.**

It's the same platform for everyone, built from modules. Each person turns on what they want and leaves off what they
don't, and the platform asks nothing of them it doesn't need. A runner gets convenience, a grandparent gets comfort, and
a student gets focus.

_Status: settled. The exact wording of the last sentence is still forming (see [Open questions](#open-questions))._

## Why it exists

Life in Halifax should be a bit easier, and everyone should have a place to talk directly with their city, their
community, their local businesses and their peers. There's a lot of uncertainty about AI and the future. We want to use
it with care, and have the courage to build human.

_Status: settled._

## Who it's for

**Residents first.** Anyone who lives in, works in, studies in or visits Halifax, Nova Scotia: residents, students,
tourists, local personalities, businesses, institutions and officials. Businesses, institutions and officials are here
to serve residents, never the other way around. Every feature is judged by whether it helps the everyday Halifax
resident.

**The world seen from Halifax.** We start local and build out. National news, sports and markets belong here when
they're shown the way a Halifax resident wants them, next to what's happening at home. Serving the rest of Atlantic
Canada is a later ambition.

_Status: settled._

## Three mornings

These are pictures of where we're headed, not specifications. Each one tests a different part of the platform.

- **A runner on Spring Garden Road**, Saturday, 8:45 a.m. A notification they asked for: cafes nearby have offers. It
  opens a short selection made for them from what's close, where they usually go, and what people rate well. They order
  with their name filled in and Apple Pay, the cafe starts making it as they walk over, and next time the app asks if
  they enjoyed it. A thumbs up becomes a rating for the cafe. _Tests: local business, ordering, personalization, ratings._
- **A 78-year-old who isn't comfortable with tech.** Their daughter set up TalkHalifax on their phone and a panel on
  the nightstand: weather, police news and hockey. Stories start simple and open into more detail as they read. During
  the Stanley Cup the panel sits on the coffee table showing the live score and a simple feed of what people around
  the game are saying. _Tests: ease of use, family setup, Stardust, live sports, voices from elsewhere._
- **A journalism student at Dal.** The tablet in the morning shows the local and national news they follow, arranged
  for them, with no doom scrolling. They swipe to finance, then on their phone open their Dal spaces and a local story
  a classmate shared in #dal-journalism. _Tests: personal feeds, spaces, community anchors, calm design._

## How it's shaped around you

1. **A good standard layout to start:** news, social, conditions and topics, arranged well for anyone.
2. **A short setup:** each person chooses, at a base level, what they want to see.
3. **Discovery over time:** as people learn the app, they turn widgets and features on and off.

The defaults have to be great on their own. Most people never customize past setup, so the untouched app must feel
finished. The same applies to **Stardust**, our hardware panel: people choose its layout, routines and what it shows.

_Status: the three steps are settled. Profiles across devices are open._

### The parts

| Part | What it is | Status |
|---|---|---|
| News | Tessa's newsroom: official sources turned into short, plain stories, each with a live room | Live; delivery being rethought |
| Conditions | Weather, tides, outages, Getting around | Live |
| Events | What's on in Halifax | Live |
| Social | Posting, following and replies, for residents, personalities, businesses and officials | Forming |
| Spaces | Groups on any topic, run by their owners and managers; community anchors such as universities | Forming |
| Local business | Business pages, offers people opt into, ordering, ratings | Forming |
| Sports | Scores, live game views, voices around the game | Open |
| Markets | Headlines and market data seen from Halifax | Open |
| Stardust | The hardware panel: its own layouts and routines, built from the same modules | Forming (its own repo) |
| Agents | AI team members with profiles, avatars and set abilities | Forming |

## Principles

These come before growth, speed and volume. Every agent and every change is judged against them. Each one is settled
unless it says otherwise.

### You

1. **Shaped for the need.** What the app does and what it shows bend to the individual, never the other way around.
   People turn features on and off, and nobody gets a feature they didn't want.
2. **Yours to share.** You decide what we know about you and how it's used. Share nothing extra and the app still works
   well. Anything you share can be seen and deleted. The little we collect from everyone is covered by principle 10.
3. **Easy for anyone.** It works for Dal students, local businesses and seniors alike: large, clear text, a simple mode,
   and a way for family to set things up for someone. If someone who isn't comfortable with tech can use it, everyone
   can.
4. **At your speed.** The news that matters to you never arrives too late. Some people want it fast and some want next to
   nothing, and both are fine. Feeds end and tell you you're caught up. Nothing is ranked to keep people scrolling, and
   there are no pop-ups or dark patterns.
5. **Native, quiet, effortless.** The platform is modular, and your setup works across mobile, web and our own hardware.

### Truth

6. **Everything has a source.** Official facts and community voices sit side by side, and you can always tell which is
   which.
   - **News facts come only from the official source,** copied exactly where it matters (dates, times, places, amounts).
     Nothing is invented to fill a gap. Searches, Reddit, chat and other outlets are signals of what to look at, never
     sources of facts.
   - **News channels' own work** can be shown as theirs, credited and linked, and is never rewritten as our facts.
   - **Community posts, guides and opinions** are featured on merit: useful, sourced and well regarded locally. A place
     is never paid for, and being popular isn't enough.
   - **Honest about time.** Everything is framed against today's date in Halifax. Nobody is invited to something that's
     over.
7. **Know who's talking.** You can see who made something, whether they're verified, what their source is, and whether AI
   wrote it. We show this plainly and never score people's credibility.
   - **AI in the open.** Every agent is labelled as AI and never claims to be a person. Whether agents may take part in
     spaces and chat is _open_.
   - **A person approves the news.** New articles and every change to a published story wait for the editor's approval,
     and sensitive stories (police, health, people named) always do. The one exception: new numbers on a live weather or
     outage notice (counts and times, same wording) go live at once, and the editor is told after. How this extends to
     agents elsewhere is _open_.

### Halifax

8. **Haligonians are the main characters.** We lift up our local community and economy, and give businesses,
   governments, programs and attractions accessible ways to reach people.
9. **Common ground.** The platform is tailored to each person, but some news, notices and warnings reach every connected
   account and device. _Forming: which ones, and who decides._
10. **Safe, private, and clear about the law.**
    - **Safe spaces.** Chat and posts are screened, anyone can report, and moderators can remove and ban. Space owners
      can be stricter than the platform's rules, never looser.
    - **What we collect from everyone** is only what's needed to run the app and deliver warnings, in a short list we
      publish. _Forming: the list._
    - **What we share with police.** We follow the law, and hand over sensitive data about someone only with a warrant or
      other legally sufficient request. _Forming: needs a lawyer's review._
    - **When someone's at risk.** We contact emergency services ourselves only when there's immediate danger to life.
      Otherwise we offer support first, such as the 9-8-8 crisis line. _Forming: needs a lawyer's review before it's a
      public promise._

### How we grow

11. **Not at your expense.** Prices are fair to the businesses, creators and institutions that use TalkHalifax: we aim
    never to ask for more than we give back. Cost alone never shuts anyone out.
12. **Built with people who care.** We're a for-profit company, and residents who want to contribute are welcome.
    Contributors get public credit, and a first look at paid work when we have it. We don't promise pay yet.

## Growth without losing trust

Growth is earned by being useful, never by lowering the bar. The newsroom grows by covering more official sources, and
a source is added only when it publishes facts we can copy exactly and link back to. If a quiet hour has nothing new,
the right output is nothing. The same holds for every new part: it ships when it's good for residents, not because it
would add volume.

## How it pays for itself

TalkHalifax may pay for itself in several ways:

- **Hardware:** sales of Stardust panels.
- **Subscriptions:** at some point, for specific extra features.
- **Businesses:** paying for access to the platform and its community.

_Status: forming._ These guardrails are proposed and await the editor's decision:

- **We never sell people's data.**
- **Businesses pay for tools, not for unasked attention:** verified pages, ordering, posting to people who chose to
  follow them, and offers people opted into. Nobody is reached by a business they didn't choose.
- **Safety and civic information is always free.** No paywall between anyone and a storm warning or a police notice.

## Where it's going

**So far:**

| Phase | What | Status |
|---|---|---|
| 1 | Site, live chat per story, sign-in, weather, tides and Getting around | Done |
| 2 | Newsroom MCP, leads queue, hourly journalist, check-ins | Done |
| 3 | Telegram approvals, provincial and RCMP releases, live conditions, search and Reddit signals, profiles | Done |
| 4 | Hardening: screening, reports, bans, resets, privacy page, Turnstile | Done |
| 5 | Operating model: a team of agents with set jobs, briefings and audits on Telegram | Done |
| 6 | Native experience: installable app, offline reading, push alerts, Events, mobile and desktop polish | In progress |

**Ahead, not yet in order:**

- **Layouts and setup:** the standard layout, the setup, and turning parts on and off.
- **Social and Spaces,** starting with community anchors such as universities.
- **News, more elegant:** stories that start simple and expand, news woven into each person's layout, and the right
  story reaching the right person (push, a morning digest, spaces, the panel). Plus more official sources.
- **Agents as team members:** profiles, avatars and set abilities.
- **Stardust** on the same modules.
- **Local business:** pages first, then offers, then ordering.

The order and what each step must prove before the next are in [ROADMAP.md](ROADMAP.md), redrawn from this
document on December 21, 2026.

## What success looks like

- A P0 notice is on the site within an hour of the source publishing it, with no wrong facts.
- Every developing story has been checked against its source in the last 12 hours.
- The editor spends minutes a day approving, not hours.
- The app is good untouched: someone who never customizes still finds what matters to them.
- People close the app feeling caught up, not drained.
- Someone who isn't comfortable with tech can use it without help after setup.
- Residents say it made their day a little easier.

_Status: forming. How we measure these while collecting as little as possible is open._

## Open questions

Each entry says what it needs before it can be settled.

| Question | What it needs | Status |
|---|---|---|
| Final wording of "What it is" (the editor's original ended "an act of benevolence to humanity") | The editor's choice | Open |
| One profile with a different layout on each device (phone, desktop, Stardust)? | A design proposal | Open |
| Agents taking part in spaces and chat, labelled as AI, where a space allows it | The editor's decision; then rules for what agents may say and who approves it | Open |
| How deep Social and Spaces go for independent users | A design proposal; start simple is the leaning | Open |
| The minimum rules every space follows, and our legal duties as a host | Trust review and legal reading | Open |
| When we contact emergency services, and what we share with police | A lawyer's review, then written steps for moderators | Forming |
| The short list of what we collect from everyone | A trust review and an updated privacy page | Forming |
| Which alerts reach every account and device, and who decides | A proposal; the editor's decision | Open |
| How we show who someone is and whether they're verified | A design proposal, including how people get verified | Open |
| How community posts are chosen on merit | A proposal that can't be bought or gamed | Open |
| Which community anchor first, and how to approach it | The editor's decision and outreach | Open |
| Money guardrails (no selling data, tools not attention, safety free) | The editor's decision | Proposed |
| What a subscription includes, and what stays free | A proposal after the parts exist | Open |
| How businesses pay | A proposal; depends on the guardrails | Open |
| Ordering and payments: merchants, payment provider, refunds, sequencing | Research and a plan; comes after business pages | Open |
| Location and purchase history for personalization | A privacy design and an updated privacy page; opt-in only | Open |
| Video clips and social feeds from elsewhere | Licensing and API costs checked per source | Open |
| Markets and personal portfolios | Market data is fine; portfolios are parked (sensitive data, close to advice) | Parked |
| How Stardust's timeline fits ours | Planning with its team | Open |
| Measuring success while collecting as little as possible | A proposal | Open |

## How this document works

This vision is meant to keep growing. We build on it and change it as we learn. Each part carries a status:

- **Settled:** decided. Work is judged against it.
- **Forming:** the direction is agreed, and the details are still being worked out.
- **Open:** not decided yet. Its entry in [Open questions](#open-questions) says what it needs.
- **Proposed:** written down for a decision and not yet agreed.
- **Parked:** set aside on purpose, with the reason given.

When something is unfinished, unclear or growing, it's written down here with what it needs, not left out. Changes go
through a pull request like everything else, and the editor approves the vision.
