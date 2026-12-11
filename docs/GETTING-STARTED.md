# Getting started

_For someone joining TalkHalifax who wants to run the site, change it and send pull requests, on macOS or Windows. Last
updated December 11, 2026._

This takes about an hour the first time. Everything here runs on your own machine. You never need a Cloudflare account,
a secret or access to the live site.

## 1. Before you start

- A **GitHub account**. The editor adds you to the TalkHalifax organization.
- A **Claude account** with Claude Code (Pro or Max).
- About 3 GB of free disk space.

## 2. Install the tools

### macOS

Install [Homebrew](https://brew.sh) first, then in Terminal:

```bash
brew install git gh node@22
brew link --overwrite node@22
brew install --cask google-chrome
```

- **Use Homebrew's Node, not nvm or another version manager.** The agent guard runs as `node` from a hook. The Claude
  desktop app doesn't load your shell profile, so it may not find a Node that only nvm puts on your PATH. When the hook
  can't start, every tool call is refused. Homebrew's Node lives in `/opt/homebrew/bin` (Apple silicon) or
  `/usr/local/bin` (Intel), where the app finds it.
- **Chrome is for the browser tests.** They also find it at `/Applications/Google Chrome.app`, or wherever
  `CHROME_PATH` points.

### Windows

Install [Git for Windows](https://git-scm.com/download/win), which includes Git Bash, then
[Node.js 22 LTS](https://nodejs.org), [GitHub CLI](https://cli.github.com) and Chrome or Edge.

Keep the project in a short folder, such as `D:\talkhalifax`. Local D1 fails with `SQLITE_CANTOPEN` once paths pass 260
characters.

### Both

Check the versions. Node should be 22 (CI uses 22).

```bash
node --version
git --version
gh --version
```

Then install [Claude Code](https://claude.com/claude-code): the desktop app, the CLI, or both. Sign in with your Claude
account.

## 3. Get the code

Sign in to GitHub and clone the repository:

```bash
gh auth login
gh repo clone TalkHalifax/talkhalifax
cd talkhalifax
npm ci
```

- **With write access** (team members): you push branches to `TalkHalifax/talkhalifax` and open pull requests there.
- **Without it:** use `gh repo fork TalkHalifax/talkhalifax --clone` instead. Your fork becomes `origin` and TalkHalifax
  becomes `upstream`, and your pull requests come from the fork.
- **To catch up with `main`:** `git fetch origin`, then `git merge origin/main` (or `upstream/main` from a fork).

## 4. Run the site locally

Create `.dev.vars` in the project folder. It's ignored by git and only used locally. It turns on **Dev sign-in**,
which works only on `localhost`.

macOS, or Git Bash on Windows:

```bash
printf 'DEV_LOGIN=1\n' > .dev.vars
```

Then build a local database and start the site:

```bash
npx wrangler d1 migrations apply talkhalifax --local
npm run db:seed:local
npm run dev
```

1. Open http://localhost:8787.
2. Choose the profile icon, then **Dev sign-in**.

The data is a local copy in `.wrangler/`, so nothing you do here reaches talkhalifax.ca.

**Local quirks:**
- Sign-up is limited to 5 an hour per IP, locally too. To reset it:
  `npx wrangler d1 execute talkhalifax --local --command "DELETE FROM auth_throttle"`.
- Chat screening calls Workers AI, which runs remotely even under `wrangler dev`. When the model can't be reached,
  messages are checked by the fixed rules alone, so local chat still works.
- To try the sign-up bot check, start the site with Cloudflare's test keys:
  `npm run dev -- --var TURNSTILE_SITE_KEY:1x00000000000000000000AA --var TURNSTILE_SECRET:1x0000000000000000000000000000000AA`.

## 5. Run the checks

These are the same checks CI runs on every pull request. A pull request can't merge until they pass.

```bash
npx tsc --noEmit
npm test            # the rules, on the Workers runtime
npm run test:hooks  # the agent guard
npm run test:e2e    # the real site in headless Chrome, at phone and desktop widths
```

The browser tests start their own local server on a free port, so stop `npm run dev` first if your machine is short on
memory.

## 6. How we work

Read these once, in order: [VISION.md](VISION.md), [CLAUDE.md](../CLAUDE.md), [OPERATING-MODEL.md](OPERATING-MODEL.md),
then [DESIGN-SYSTEM.md](DESIGN-SYSTEM.md) if you touch anything people see. The short version:

- **Every change is a pull request into `main`,** and it merges only once the `check` job passes on its last commit.
  No direct or force pushes. GitHub enforces this.
- **Every merge to `main` deploys to talkhalifax.ca.** Team members with write access may merge their **own** pull
  requests once `check` passes and they've followed every rule below. Never merge someone else's pull request: the
  editor merges everything else. Agents never merge; the guard refuses it.
- **Before you merge:** run the four checks locally, exercise the change on your local site, and read your own diff.
  If you're unsure, ask the editor to look first.
- **One job, one number.** A job takes its pull request's number: open a draft pull request when you start, and use the
  number in the branch name (`site/154`), the commit messages (`#154: …`) and anything else about it. The live site's
  footer shows the deployed version as `v<number>`.
- **Facts come only from the official source.** Searches, Reddit, chat and other outlets are signals, never facts.
- **Secrets never pass through an agent or the repo.** Don't read, print or commit tokens, and don't put personal email
  addresses anywhere in the repo, which is public.
- **Schema changes** are a new numbered file in `migrations/`. Never edit one that has been applied.
- **Line endings are LF** everywhere (`.gitattributes` enforces it).
- **Commit messages** end with the Co-Authored-By line Claude Code gives you, and nothing after it. No session links in
  commits or pull requests.
- **Never test with accounts or posts on the live site.** Use your local copy.

## 7. Working with Claude Code in this repo

Open the project folder in Claude Code. It reads `CLAUDE.md` first and follows it.

- **Build agents** live in `.claude/agents/`, and the agent guard (`.claude/hooks/agent-guard.mjs`) holds each one to its
  policy in `.claude/agents/policy/`. An agent can't edit outside its files, run commands its policy doesn't list, push
  to `main`, merge, deploy or touch secrets. Your own session isn't limited by the guard, but the same rules apply.
- **Agents and protected files are changed only through drafts:**
  - agent definitions and policies in `agent-drafts/`;
  - migrations, `package.json`, Worker configs, workflows and e2e tests in `protected-drafts/`.

  The editor approves those pull requests. Don't edit `.claude/hooks/`, `.claude/settings.json` or
  `.claude/agents/policy/` directly: they're the editor's.
- **Worktrees.** For anything bigger than a small fix, work in a git worktree under `.claude/worktrees/<name>`. Your
  main checkout stays clean, and several jobs can run side by side.
- **macOS:**
  - BSD `sed -i` needs an argument (`sed -i '' …`). The repo's scripts are Node, so they don't care.
  - The default APFS disk ignores case. Don't create two files whose names differ only in case.

## 8. Where things are

| Area | Where |
|---|---|
| The page (no build step) | `public/` |
| The Worker and its API | `src/index.ts`, `src/routes/` |
| Newsroom tools for agents | `src/mcp.ts` |
| Database schema | `migrations/` |
| Tests | `test/unit/`, `test/e2e/`, `test/hooks/` |
| How stories are written | `newsroom/guidelines.md` |
| What exists, in detail | [PLATFORM.md](PLATFORM.md) |

The admin site lives in its own repository, [TalkHalifax/talkhalifax-admin](https://github.com/TalkHalifax/talkhalifax-admin),
with its own setup.

## 9. Getting help

Open an issue on the repo, or ask the editor. If a check fails and you can't tell why, the pull request's **Checks**
tab has the full log.
