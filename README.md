# TalkHalifax

Halifax news, rewritten as short articles with a live chat in each one. Runs on Cloudflare Workers.

**New here?** Start with [getting started](docs/GETTING-STARTED.md): tools for macOS or Windows, cloning, running the site and how we work.

**Docs:** [vision](docs/VISION.md) · [the platform today](docs/PLATFORM.md) · [operating model and agents](docs/OPERATING-MODEL.md) · [design system](docs/DESIGN-SYSTEM.md) · [roadmap](docs/ROADMAP.md) · [tech debt](docs/TECH-DEBT.md) · [working rules for agents](CLAUDE.md)

- `public/`: the page, served as static assets with no build step: `index.html`, `styles.css` (the design tokens and all the CSS), and `app.js`, an ES module that loads `api.js`, `chat.js` and one module per view in `views/`
- `src/index.ts`: the Worker: routing for `/api/*`, `/auth/*` and `/rooms/<story>/ws`, security headers, and a 30-minute cron for weather and weather warnings, story stages and clean-up
- `src/routes/`: the site's own `/api/*` handlers, one module per area (`me`, `stories`, `users`, `reports`, `mod-tools`, `comments`, `review`, `page-stats`), called in order by `src/index.ts`
- `src/alerts.ts`: Environment Canada weather warnings for the banners and Notices, shown as posted with links (not rewritten)
- `src/transit.ts` and `public/transit.js`: the live Transit map (Halifax Transit's real-time feeds). A GitHub Action (`.github/workflows/transit.yml`) builds the map's data for Halifax Transit's next schedule on a branch and opens an issue; merging its pull request deploys it
- `src/events.ts` and `public/events.js`: the Events tab, from Halifax Public Libraries' events feed (the next two weeks). The feed refuses Cloudflare, so [.github/workflows/events.yml](.github/workflows/events.yml) runs `scripts/fetch-events.mjs` every 6 hours, started by the Worker's cron, and posts it to the site
- `src/push.ts`, `public/alerts.js` and `public/sw.js`: push alerts for urgent notices (sent only when the editor taps "Send alert" on Telegram), and the service worker that also keeps the app readable offline. `public/manifest.webmanifest` and `public/icons/` make it installable
- `src/room.ts`: `ArticleRoom`, one Durable Object per story, holding its chat history, presence and typing
- `src/auth.ts`: sessions (HttpOnly cookie), Google sign-in, and a localhost-only dev sign-in
- `src/stats.ts` and `public/stats.js`: anonymous counts of who has the site open and which stories are shown and opened, for the admin site's charts
- `src/routes/admin-api.ts`: `AdminApi`, the private entrypoint the admin site reads through. The admin site itself lives in its own repo, [TalkHalifax/talkhalifax-admin](https://github.com/TalkHalifax/talkhalifax-admin) (see below)
- `migrations/`: the D1 schema. `scripts/articles/` plus `scripts/build-seed.mjs` load the current stories.

## Run locally

```bash
npm install
npx wrangler d1 migrations apply talkhalifax --local
npm run db:seed:local
npm run dev
```

Open http://localhost:8787, then the profile icon, then **Dev sign-in** (it's enabled by `.dev.vars` and only works on localhost).

> On Windows, if the project sits in a very deep folder, local D1 can fail with `SQLITE_CANTOPEN` because the path passes 260 characters. Either move the project somewhere shorter, or add `--persist-to C:/some/short/path` to the three local commands.

## Tests

```bash
npm test           # the rules, on the Workers runtime (test/unit/)
npm run test:e2e   # the real site in Chrome or Edge: every page and every kind of story (test/e2e/)
npm run test:hooks # the agent guard against sample policies (test/hooks/)
```

None of them needs a Cloudflare account or touches the live site. CI runs all three on every pull request and before every deploy, and a failure stops the deploy.

## Deploy

Live at https://talkhalifax.ca, on the Cloudflare account pinned in `wrangler.jsonc`. `talkhalifax.com`, `talkhalifax.org` and the `www` names are custom domains on the same Worker and redirect there (set in the dashboard, under the Worker's Domains & Routes). The old `talkhalifax.alexwmmolloy.workers.dev` address redirects browsers, and stays on for the newsroom agents, the Telegram webhook and the Events job.

**Automatically:** every push to `main` runs [.github/workflows/deploy.yml](.github/workflows/deploy.yml): type check, unit tests, browser check, apply any new D1 migrations, `wrangler deploy`. Pull requests get the checks and tests only. Changes only to this README don't deploy. You can also run it by hand from the repo's **Actions** tab.
It needs one secret in the GitHub `production` environment (limited to `main`), `CLOUDFLARE_API_TOKEN`: a Cloudflare API token with **Account › Workers Scripts › Edit** and **Account › D1 › Edit**.

**By hand:** `npm run db:migrate:remote`, then `npm run deploy`.

**Rolling back** past #142 breaks share links already sent out (`/s/<id>` and `/og/` cards answer 404) until the code
returns. Nothing else is lost: #142 has no migration, binding or secret.

Secrets live on the Worker, not in the repo:
- `NEWSROOM_TOKEN`: lets the newsroom publish (`npx wrangler secret put NEWSROOM_TOKEN`; keep a copy in `.newsroom-token` for `scripts/newsroom.mjs`)
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`: optional; Google sign-in stays off without them
- `TURNSTILE_SECRET`: optional, with the public `TURNSTILE_SITE_KEY` var in `wrangler.jsonc`; sign-up asks for Cloudflare's bot check only when both are set
- `EVENTS_TOKEN`: lets the Events GitHub Action post library events. `node scripts/events-token.mjs` makes one and stores it on the Worker and as a GitHub repository secret
- `GITHUB_ACTIONS_TOKEN`: lets the Worker's cron start the Events and Transit jobs. A fine-grained GitHub token for this repository with Actions read and write
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`: push alerts stay off without them. Make and store both with `node scripts/vapid-keys.mjs` (run it once: a new pair turns everyone's alerts off). For a local run, pass test keys with `--var`

## The admin site

`admin.talkhalifax.ca`: Home, Users, Content and Administration, on a separate Worker (`talkhalifax-admin`) with no database of its own. It lives in its own repo, [TalkHalifax/talkhalifax-admin](https://github.com/TalkHalifax/talkhalifax-admin), which deploys it on every push to its `main`; its local run, tests and deploy are described there. It reads everything through `AdminApi` on this repo's Worker, over the `PLATFORM` service binding. Stage 1 is read-only. It has no `workers.dev` address, and it refuses every request until its username and password (or Cloudflare Access) are set.

Its secrets stay on the Worker. To set or change the username and password (at least 16 characters, or the site won't use it; the address is public, so use a passphrase of four or more unrelated words, or one a password manager makes, unrelated to TalkHalifax or Halifax and not reused from another site):
```bash
npx wrangler secret put ADMIN_USER --name talkhalifax-admin
npx wrangler secret put ADMIN_PASSWORD --name talkhalifax-admin
```
The custom domain `admin.talkhalifax.ca` is set in **Workers & Pages › talkhalifax-admin › Settings › Domains & Routes**. Signing in keeps you in for 12 hours, and **Sign out** ends it on that browser. Changing the password signs everyone out. Sign-in attempts are limited to 5 a minute from one IP address; if that limit isn't set up, password sign-in is refused.

**Later, Cloudflare Access** can replace the password: set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` on `talkhalifax-admin`, after creating a self-hosted Access application for `admin.talkhalifax.ca` that allows only your login. Once either is set, the Worker uses Access and ignores the password.

**What this repo owes the admin site:**
- `AdminApi` changes only add: change `main` here first, then the admin repo, and remove an old shape only once admin no longer uses it. The admin repo's CI type-checks against `src/routes/admin-api.ts` here and runs its browser check against this repo's `main`, so tell the Admin team (through the orchestrator) before changing `AdminApi`, `test/wrangler.test.jsonc`, `/api/stories`, the seed's columns or the `wrangler` version.
- Never roll the main Worker back past the version that added `AdminApi` (commit `f05802c`): admin depends on it.
- Restoring the database (D1 Time Travel, test restores, what can't come back): [docs/RECOVERY.md](docs/RECOVERY.md). The editor runs every live command.
- The admin repo's CI runs this Worker from its `main`, so it installs this repo's runtime packages there
  (`npm ci --ignore-scripts --omit=dev`, since #142). A new runtime package here needs nothing more; a new kind of file
  import needs the rule in `test/wrangler.test.jsonc`, which admin's check also uses.
- Never bring the admin deploy steps back into this repo's `deploy.yml` (removed in #47). Both repos would then deploy `talkhalifax-admin`, and this one would overwrite it with an old copy.

## Moderators

Moderators: `ADMIN_USERNAMES` in `wrangler.jsonc`. If Google sign-in is turned on, also `npx wrangler secret put ADMIN_EMAILS` (comma-separated; a secret because this repo is public).

## Moderation

- **Screening.** Every chat message and comment is checked before anyone sees it ([src/screen.ts](src/screen.ts)): fixed rules turn away slurs, phone numbers, email addresses and links from accounts under a day old, then Llama Guard on Workers AI turns away threats, hate and sexual content. A turned-away chat message goes back into its writer's box. If the model takes over 3 seconds, the message posts on the rules alone.
- **Reports.** Signed-in readers flag a message (⚑) or comment (Report). Moderators see open reports on their profile and remove the item or dismiss the report; the editor gets a Telegram note on each item's first report.
- **Bans.** From someone's profile a moderator can ban them from posting (it applies to their next message, even in an open chat), or ban them and remove everything they posted. Moderators and the journalist can't be banned.
- **Password reset.** Password accounts have no email, so a moderator makes a one-time reset link from the person's profile (valid 1 hour) and sends it to them. Anyone signed in can change their password or delete their account from their profile.
- **Privacy.** The notice is at `/#privacy`. The cron trigger deletes rate-limit counters (some keyed by IP address) after a day, and expired sessions and reset links. Separately, Workers Logs (`observability` in `wrangler.jsonc`) records each request, including its IP address and approximate location and, for a signed-in reader joining a chat, their account ID, for up to 7 days. Change the notice if either changes.

## Publishing stories

Stories follow [newsroom/guidelines.md](newsroom/guidelines.md). Agents work through the newsroom MCP server at `/mcp` (Bearer `NEWSROOM_TOKEN`). From a terminal, `node scripts/newsroom.mjs list` and `publish <file.json> [id]` do the same, and `tool <name> [json | @file.json]` calls any MCP tool (`tool list` names them).

**The agents** are Claude Code cloud routines on the Claude plan (no Anthropic API key). They clone this repo and use `scripts/newsroom.mjs tool …`, because routines can't attach a custom MCP server. The journalist, "TalkHalifax journalist", runs at five past every hour: it files new releases from halifax.ca, Halifax Water, the province and Halifax-area RCMP, plus live weather warnings and outages, as leads; works up to 5 leads in priority order; and checks in on up to 5 developing stories. The other jobs (desk editor, standards editor, site reliability, source scout) and their schedules are in [docs/OPERATING-MODEL.md](docs/OPERATING-MODEL.md); each one's prompt is in `newsroom/routines/`. Routines are managed at claude.ai/code/routines. They need, in their cloud environment:
- an environment variable `TALKHALIFAX_TOKEN` set to the newsroom token
- network access to `talkhalifax.alexwmmolloy.workers.dev`
