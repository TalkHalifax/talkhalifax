# TalkHalifax

An always-on Halifax newsroom. TalkHalifax is a Cloudflare Worker site where agents turn official releases into short
stories, each with a live chat.

Live at https://talkhalifax.ca.

## Docs

- [docs/VISION.md](docs/VISION.md): why it exists, and the principles every change is judged against
- [docs/PLATFORM.md](docs/PLATFORM.md): everything that exists today, file by file
- [docs/OPERATING-MODEL.md](docs/OPERATING-MODEL.md): the agent team, schedules and Telegram
- [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md): tokens, components, layout
- [docs/DEVICE-FEED.md](docs/DEVICE-FEED.md): the small public feed for home screens
- [docs/ROADMAP.md](docs/ROADMAP.md): what is next
- [docs/TECH-DEBT.md](docs/TECH-DEBT.md): what we owe, and how the issues are labelled
- [docs/RECOVERY.md](docs/RECOVERY.md): backing up and restoring the database
- [docs/GETTING-STARTED.md](docs/GETTING-STARTED.md): the long version of setup and how we work
- [newsroom/guidelines.md](newsroom/guidelines.md): how stories are written (agents read it every run)
- [CLAUDE.md](CLAUDE.md): the working rules for agents in this repo

## Quick setup

Everything runs on your own machine. You don't need a Cloudflare account, a secret or access to the live site. For
the long version, with Claude Code and the team's ways of working, see [GETTING-STARTED](docs/GETTING-STARTED.md).

### Prerequisites

| | macOS | Windows |
|---|---|---|
| Node 22 (CI uses 22) | `brew install node@22`, then `brew link --overwrite node@22` | [Node.js 22 LTS](https://nodejs.org) |
| git | `brew install git` | [Git for Windows](https://git-scm.com/download/win) (includes Git Bash) |
| GitHub CLI | `brew install gh` | [GitHub CLI](https://cli.github.com) |
| A browser for the tests | Chrome: `brew install --cask google-chrome` | Chrome or Edge |

- **macOS: use Homebrew's Node, not nvm.** The agent guard runs `node` from a hook. The Claude desktop app doesn't load
  your shell profile, so it may not find a Node that only nvm puts on your PATH, and then every tool call is refused.
- **Browser tests** look for Chrome in its usual place (on Windows, Edge too), or wherever `CHROME_PATH` points. On
  macOS they look only for Chrome.
- **Windows: keep the project in a short folder**, such as `C:\talkhalifax`. Local D1 fails with `SQLITE_CANTOPEN` once
  a path passes 260 characters. If you can't move it, use `--persist-to` (below).

### Clone and run

```bash
gh auth login
gh repo clone TalkHalifax/talkhalifax
cd talkhalifax
npm ci
```

Create `.dev.vars` in the project folder. Git ignores it, and it's used only locally. It turns on **Dev sign-in**, which
works only on localhost.

macOS, or Git Bash on Windows:

```bash
printf 'DEV_LOGIN=1\n' > .dev.vars
```

PowerShell on Windows (writes UTF-8 with no BOM and an LF line ending):

```powershell
[IO.File]::WriteAllText("$PWD\.dev.vars", "DEV_LOGIN=1`n")
```

Or create the file in your editor with the single line `DEV_LOGIN=1`.

Then build the local database, load the stories and start the site:

```bash
npx wrangler d1 migrations apply talkhalifax --local
npm run db:seed:local
npm run dev
```

Open http://localhost:8787, choose the profile icon, then **Dev sign-in**. The data lives in `.wrangler/`, so nothing
you do reaches talkhalifax.ca.

**Windows, deep folder:** keep the local data in a short folder instead. Run these in place of the three commands above:

```bash
npx wrangler d1 migrations apply talkhalifax --local --persist-to C:/wrangler-data
node scripts/build-seed.mjs
npx wrangler d1 execute talkhalifax --local --persist-to C:/wrangler-data --file=scripts/seed.sql
npx wrangler dev --persist-to C:/wrangler-data
```

**Local quirks:** sign-up is limited to 5 an hour per IP, locally too. Reset it with
`npx wrangler d1 execute talkhalifax --local --command "DELETE FROM auth_throttle"`. For the Turnstile test keys and
how chat screening behaves locally, see [GETTING-STARTED](docs/GETTING-STARTED.md#4-run-the-site-locally).

## Tests

Quick checks locally, the full list in CI ([CLAUDE.md](CLAUDE.md)). Before you push, run the type check and the unit
test files your change touches (`npx vitest run test/unit/<file>`), plus `npm run test:hooks` if you changed the agent
guard or its policies. For a change readers can see, also apply migrations, run `npx wrangler dev` and try it at phone
and desktop widths. Then open a draft pull request and let CI's `check` run everything; nothing is reviewed or merged
until it passes. A new rule or page needs a test. You can still run the whole list locally:

| Command | What it covers |
|---|---|
| `npm test` | The rules, on the Workers runtime (`test/unit/`): screening, timing, approvals, bans, rate limits, events, `AdminApi` |
| `npm run test:hooks` | The agent guard against sample policies, and both promote scripts (`test/hooks/`) |
| `npm run test:e2e` | The real site in headless Chrome or Edge, at phone and desktop widths: every page, every kind of story, and every `/api` route by direct request (`test/e2e/routes.mjs`). It starts its own local Worker on a free port, with throwaway data |
| `npx tsc --noEmit` | The type check (`npm run typecheck` does the same) |
| `npx wrangler d1 migrations apply talkhalifax --local` | Your local database takes any new migration |
| `npx wrangler dev` | Then try the change by hand at http://localhost:8787 |

None of them needs a Cloudflare account or touches the live site.

CI runs the `check` job in [.github/workflows/deploy.yml](.github/workflows/deploy.yml) on every pull request and
before every deploy. It runs the type check, a parse check of the client scripts, a type check of the tests,
`npm test`, `npm run test:hooks`, a check that no protected drafts are left unpromoted, and then `npm run test:e2e`.
A failure blocks the merge and the deploy. The full log is on the pull request's **Checks** tab.

## Contributing

- **Branch and open a pull request against `main`.** With write access, push your branch to `TalkHalifax/talkhalifax`.
  Without it, fork (`gh repo fork TalkHalifax/talkhalifax --clone`) and open the pull request from your fork.
- **`main` is protected.** Every change needs a pull request, and the `check` job must pass. No direct or force pushes.
- **Who merges.** A team member with write access may merge their **own** pull request, once `check` passes on its last
  commit and they have checked the change as above. The editor merges everyone else's. Agents never merge.
- **One job, one number.** A job takes its pull request's number. Open a draft pull request when you start, and use the
  number in the branch name (`site/154`) and the commit messages (`#154: …`).
- **Schema changes** are a new numbered file in `migrations/`. Never edit a migration that has been applied.
- **Commit messages:** when an agent helped, end with the Co-Authored-By line it gives you, and nothing after it. No
  session links in commits or pull requests.
- **Facts in stories come only from the official source.** Searches, Reddit, chat and other outlets are signals, never
  facts.
- **No secrets, tokens or personal email addresses** anywhere in the repo. It's public.
- **Line endings are LF** in every file (`.gitattributes`). Python on Windows writes CRLF unless you pass `newline='\n'`.
- **Never test with accounts or posts on the live site.** Use your local copy.
- **Agents follow [CLAUDE.md](CLAUDE.md) and the agent guard.** Build agents are in `.claude/agents/`. Agent definitions
  change through `agent-drafts/`, and protected files (migrations, `package.json`, Worker configs, workflows, e2e tests,
  scripts) through `protected-drafts/`. `.claude/hooks/`, `.claude/settings.json` and `.claude/agents/policy/` are the
  editor's to approve. See [PLATFORM.md](docs/PLATFORM.md#the-repo-main-and-the-agent-guard).

## Deploy and secrets

The site runs on the Cloudflare account pinned in `wrangler.jsonc`. `talkhalifax.com`, `talkhalifax.org` and the `www`
names are custom domains on the same Worker, set in the dashboard, and they redirect to talkhalifax.ca. The old
`talkhalifax.alexwmmolloy.workers.dev` address redirects browsers. It stays on for the newsroom agents, the Telegram
webhook, the Events job and the deploy's smoke test.

**Every push to `main` deploys.** A push arrives only as a merged pull request, and it runs
[deploy.yml](.github/workflows/deploy.yml): the `check` job, then any new D1 migrations, `wrangler deploy` and a smoke
test. If the smoke test fails, it rolls back to the previous version, but the migrations stay applied. It also stamps
the site version, `v<PR number>`, into the footer. Changes only to `README.md` don't deploy. You can also run the Deploy
workflow by hand from the **Actions** tab.

It needs one secret, `CLOUDFLARE_API_TOKEN`, in the GitHub `production` environment, which only `main` can deploy from.
It's a Cloudflare API token with **Account › Workers Scripts › Edit** and **Account › D1 › Edit**. That also covers the
Workers AI binding.

**By hand** (the editor): `npm run db:migrate:remote`, then `npm run deploy`.

**Rolling back:** never past `f05802c` (see [Admin site](#admin-site)). Rolling back past #142 breaks share links already
sent out (`/s/<id>` and `/og/` cards answer 404) until the code returns. Nothing else is lost: #142 has no migration,
binding or secret.

**Worker secrets** live on the Worker, never in the repo. The editor sets them with `npx wrangler secret put <NAME>`,
or with the script named here. Secrets never pass through an agent.

| Secret | What it's for |
|---|---|
| `NEWSROOM_TOKEN` | Lets the newsroom publish through `/mcp`. `scripts/newsroom.mjs` reads it from `TALKHALIFAX_TOKEN` or a git-ignored `.newsroom-token` file |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Approvals and notes to the editor. Without them, new articles publish without approval and `notify_editor` does nothing |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional. Google sign-in stays off without them |
| `ADMIN_EMAILS` | Optional. Moderators who sign in with Google, comma-separated. It's a secret because the repo is public. Moderators by username are `ADMIN_USERNAMES` in `wrangler.jsonc` |
| `TURNSTILE_SECRET` | Optional, with the public `TURNSTILE_SITE_KEY` in `wrangler.jsonc`. Sign-up asks for the bot check only when both are set |
| `EVENTS_TOKEN` | Lets the Events GitHub Action post library events. `node scripts/events-token.mjs` makes one and stores it on the Worker and as a GitHub repository secret |
| `GITHUB_ACTIONS_TOKEN` | Lets the cron start the Events and Transit jobs. A fine-grained GitHub token for this repository with Actions read and write |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Push alerts, which stay off without them. `node scripts/vapid-keys.mjs` makes and stores both. Run it once only: a new pair turns everyone's alerts off. For a local run, pass test keys with `--var` |

The admin Worker's secrets: [PLATFORM.md](docs/PLATFORM.md#secrets-and-settings).

## Admin site

`admin.talkhalifax.ca` is a separate Worker, `talkhalifax-admin`. It lives in its own repo,
[TalkHalifax/talkhalifax-admin](https://github.com/TalkHalifax/talkhalifax-admin), which deploys it and describes its
local run, tests and setup. It has no database. It reads everything through `AdminApi` (`src/routes/admin-api.ts`) on
this repo's Worker, over the `PLATFORM` service binding. Sign-in and secrets: [PLATFORM.md](docs/PLATFORM.md#secrets-and-settings).

**What this repo owes the admin site:**
- **`AdminApi` changes only add.** Change `main` here first, then the admin repo. Remove an old shape only once admin
  no longer uses it. The admin repo's CI type-checks against `src/routes/admin-api.ts` and runs its browser check
  against this repo's `main`. Tell the orchestrator, who checks the admin repo, before you change `AdminApi`,
  `test/wrangler.test.jsonc`, `/api/stories`, the seed's columns or the `wrangler` version.
- **Admin's CI installs this repo's runtime packages.** It runs this Worker from `main`
  (`npm ci --ignore-scripts --omit=dev`, since #142). A new runtime package needs nothing more. A new kind of file import
  needs its rule in `test/wrangler.test.jsonc`, which admin's check also uses.
- **Never roll the main Worker back past `f05802c`,** the commit that added `AdminApi`. Admin depends on it.
- **Never bring the admin deploy steps back into `deploy.yml`** (removed in #47). Both repos would then deploy
  `talkhalifax-admin`, and this one would overwrite it with an old copy.
- **Restoring the database:** [RECOVERY.md](docs/RECOVERY.md). The editor runs every live command.

## Moderation, privacy and the newsroom

- **Moderation:** every chat message and comment is screened before anyone sees it, by fixed rules and then Llama Guard
  on Workers AI. Readers report. Moderators remove items, ban, and make reset links. See
  [PLATFORM.md](docs/PLATFORM.md#site-features).
- **Privacy:** the notice is at `/#privacy`. If the clean-up or the request logging changes, change the notice too. See
  [PLATFORM.md](docs/PLATFORM.md#web-security-settings).
- **The newsroom:** stories follow [newsroom/guidelines.md](newsroom/guidelines.md). The agents are Claude Code cloud
  routines. Their prompts are in `newsroom/routines/`, and they reach the site through `node scripts/newsroom.mjs`.
  Each routine's cloud environment needs `TALKHALIFAX_TOKEN` and network access to the workers.dev address. Who runs
  when: [OPERATING-MODEL.md](docs/OPERATING-MODEL.md). Tools and setup: [PLATFORM.md](docs/PLATFORM.md#agents-running-now).

## Where the code is

- `public/`: the page, served as static assets with no build step
- `src/index.ts`: the Worker (routing, security headers, the 30-minute cron). `src/routes/` has the `/api/*` handlers,
  `src/mcp.ts` the newsroom tools and `src/room.ts` the chat rooms
- `migrations/`: the D1 schema. `scripts/`: the seed, the newsroom command line, and the scripts that set secrets
- `test/unit/`, `test/hooks/`, `test/e2e/`: the tests

File by file: [PLATFORM.md](docs/PLATFORM.md#the-pieces).
