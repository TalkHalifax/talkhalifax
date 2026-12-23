// Opens the real site in a real browser against a local Worker with its own throwaway data: every page by direct link,
// and every kind of story by clicking its card, at phone and desktop widths. Run before every deploy.
//   npm run test:e2e
// Uses Chrome or Edge from the system, or the one at CHROME_PATH.
// Each run has its own id, data folder (.wrangler/e2e-<run id>, removed at the end) and port: one the OS hands out, or
// E2E_PORT if set (never another). Before any check it makes sure the Worker answering is this run's own.
import { randomBytes } from "node:crypto";
import { execSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { checkSwPush } from "./sw-push.mjs";

// This run's id (8 hex characters, short for Windows path length), its data folder and its own marker user
const RUN = randomBytes(4).toString("hex");
const DATA = `.wrangler/e2e-${RUN}`;
const RUN_USER = `u_e2e_run_${RUN}`;
let PORT, B, INSPECTOR; // chosen below, before any wrangler call; B always follows PORT
const usePort = p => { PORT = p; B = `http://localhost:${PORT}`; };
const WRANGLER = ["wrangler", "--config", "test/wrangler.test.jsonc"];
const win = process.platform === "win32";
const wait = ms => new Promise(r => setTimeout(r, ms));

// A connection means something is listening on that port and host; an error (refused, or no ::1 at all) means free
const inUse = (port, host) => new Promise(r => { const s = connect(port, host); s.once("connect", () => { s.destroy(); r(true); }); s.once("error", () => r(false)); });
const busyOn = async port => (await inUse(port, "127.0.0.1")) ? "127.0.0.1" : (await inUse(port, "::1")) ? "::1" : "";
// A port the OS hands out on 127.0.0.1 that is also free on ::1 and isn't `avoid`: up to 5 tries
const freePort = async (avoid = 0) => {
  for (let i = 0; i < 5; i++) {
    const srv = createServer();
    await new Promise((resolve, reject) => { srv.once("error", reject); srv.listen(0, "127.0.0.1", resolve); });
    const port = srv.address().port;
    await new Promise(resolve => srv.close(resolve));
    if (port !== avoid && !await inUse(port, "::1")) return port;
  }
  throw new Error("couldn't find a free port");
};
// This run's data folder goes when the run ends. Node's retry delay grows linearly, so a locked file is retried for about
// 16.5 s at most; a folder left behind is named but never fails the run.
let dataDone = false;
const removeData = () => {
  if (dataDone) return;
  dataDone = true;
  try { rmSync(DATA, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* reported below */ }
  if (existsSync(DATA)) console.error(`data folder left behind: ${DATA}`);
};
class StartupError extends Error {}

// The port: E2E_PORT if set (in use means stop, never another port), otherwise one from the OS
const FORCED = process.env.E2E_PORT;
const PORT_FROM = FORCED === undefined ? "port from the OS" : "E2E_PORT";
if (FORCED !== undefined) {
  if (!/^\d+$/.test(FORCED) || Number(FORCED) < 1024 || Number(FORCED) > 65535) {
    console.error(`E2E_PORT must be a whole number from 1024 to 65535, not "${FORCED}"`);
    process.exit(1);
  }
  usePort(Number(FORCED));
  const host = await busyOn(PORT);
  if (host) {
    console.error(`port ${PORT} (E2E_PORT) is in use on ${host}; not starting`);
    process.exit(1);
  }
} else {
  try { usePort(await freePort()); } catch (e) { console.error(e.message); process.exit(1); }
}
// The inspector port, always from the OS. Left to itself wrangler 4.158.0 starts at 9229 and takes the first free port
// (node_modules/wrangler/wrangler-dist/cli.js:214156, DEFAULT_INSPECTOR_PORT = 9229; :214913, getInspectorPort =
// memoizeGetPort(DEFAULT_INSPECTOR_PORT, "127.0.0.1")), so two runs started together can race for the same port.
try { INSPECTOR = await freePort(PORT); } catch (e) { console.error(e.message); process.exit(1); }

const STORIES = [
  { id: "e2e-developing", kind: "article", stage: "developing", headline: "A story still developing", list: "home", cards: "#pins", chat: true },
  { id: "e2e-article", kind: "article", stage: "archived", headline: "A story that has settled", list: "articles", cards: "#articles", chat: false },
  { id: "e2e-notice", kind: "notice", stage: "developing", headline: "A notice about a road", list: "notices", cards: "#notices", chat: false },
];
const q = s => `'${s}'`;
const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
const SEED = STORIES.map(s => `INSERT INTO stories (id, kind, section, area, headline, dek, facts, body, means, source_url, published_at, updated_at, stage, developing_since)
  VALUES (${[s.id, s.kind, "City Hall", "Halifax", s.headline, "A dek", "[]", '["A sentence."]', "[]", "https://www.halifax.ca/", now, now, s.stage, now].map(q).join(", ")});`).join(" ");

const WEATHER = JSON.stringify({ updatedAt: now, observedAt: now, station: "Test", condition: "Sunny", tempC: 15, feelsLikeC: 15, icon: "clear", night: false, url: "https://weather.gc.ca/" });
const waterNotice = (id, headline) => `INSERT INTO stories (id, kind, section, area, headline, dek, facts, body, means, source_url, published_at, updated_at, stage, developing_since) VALUES (${[id, "notice", "Halifax Water", "Halifax", headline, "A dek", "[]", '["A sentence."]', "[]", "https://www.halifaxwater.ca/", now, now, "developing", now].map(q).join(", ")});`;
const SEED_WATER = waterNotice("hw-e2e-shutoff", "One Street - Emergency Water Service Shut Down") + waterNotice("hw-e2e-boil", "Boil Water Advisory for one area");
// The article page's layout: a new article, an older one, and a notice that changed
const story = (id, kind, section, source, version, note, facts, body, means, actions) => `INSERT INTO stories (id, kind, section, area, headline, dek, facts, body, means, actions, source_url, published_at, updated_at, last_newsroom_update, update_note, version, stage, developing_since) VALUES (${[id, kind, section, "Halifax", id, "A dek", facts, body, means, actions, source, now, now, now, note, version, "developing", now].map(v => typeof v === "number" ? v : q(v)).join(", ")});`;
const FACTS = '[{"k":"Call","v":"902-555-0100"}]';
const SEED_LAYOUT = story("e2e-new", "article", "Province", "https://news.novascotia.ca/x", 1, "", FACTS, '["First.","## A subheading","Second."]', "[]", '["Do this by Friday."]')
  + story("e2e-old", "article", "City Hall", "https://www.halifax.ca/x", 1, "", FACTS, '["First."]', '["An older point."]', "[]")
  + story("hw-e2e-changed", "notice", "Halifax Water", "https://www.halifaxwater.ca/x", 2, "The advisory was lifted", FACTS, '["First."]', '["Boil water."]', "[]");
const SEED_WEATHER = `INSERT INTO feeds (name, body, updated_at) VALUES ('weather', '${WEATHER}', '${now}');`;
const ALERTS = JSON.stringify({ updatedAt: now, items: [
  { cat: "Weather", kind: "Warning", title: "Wind warning in effect", detail: "", until: new Date(Date.parse(now) + 12 * 36e5).toISOString().replace(/\.\d+Z$/, "Z"), url: "https://weather.gc.ca/", publishedAt: now },
  { cat: "Weather", kind: "Watch", title: "Rainfall watch in effect", detail: "", until: "", url: "https://weather.gc.ca/", publishedAt: now } ] });
const SEED_ALERTS = `INSERT INTO feeds (name, body, updated_at) VALUES ('alerts', '${ALERTS}', '${now}');`; // fresh, so the Worker never fetches Environment Canada
// The API checks' own fake accounts, sessions, stories, chat messages, comments and report. Times are in ms, as the app keeps them.
const T = Date.now();
const dayBefore = new Date(Date.parse(now) - 864e5).toISOString().replace(/\.\d+Z$/, "Z"); // sorts below the cards above
const twoDaysBefore = new Date(Date.parse(now) - 2 * 864e5).toISOString().replace(/\.\d+Z$/, "Z");
const apiUser = (id, provider, sub, name, role) => `INSERT INTO users (id, provider, provider_sub, name, email, role, created_at, password_hash) VALUES (${[id, provider, sub, name, "", role].map(q).join(", ")}, ${T - 2 * 864e5}, NULL);`;
const apiSession = (id, user, expires) => `INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (${q(id)}, ${q(user)}, ${T}, ${expires});`;
const apiStory = (id, stage, headline, at) => `INSERT INTO stories (id, kind, section, area, headline, dek, facts, body, means, source_url, published_at, updated_at, stage, developing_since)
  VALUES (${[id, "article", "City Hall", "Halifax", headline, "A dek", "[]", '["A sentence."]', "[]", "https://www.halifax.ca/", at, at, stage, at].map(q).join(", ")});`;
const apiMessage = (id, user, text) => `INSERT INTO message_index (id, story_id, user_id, text, created_at) VALUES (${[id, "e2e-developing", user, text].map(q).join(", ")}, ${T});`;
const apiComment = (id, user, text) => `INSERT INTO comments (id, story_id, parent_id, user_id, text, created_at) VALUES (${q(id)}, 'e2e-api-archived', NULL, ${q(user)}, ${q(text)}, ${T});`;
const SEED_API = [
  apiUser("u_e2e_mod", "password", "e2e_mod", "E2E Moderator", "moderator"),
  apiUser("u_e2e_member", "password", "e2e_member", "E2E Member", "member"),
  apiUser("u_e2e_other", "password", "e2e_other", "E2E Other", "member"),
  apiUser("u_e2e_ban", "password", "e2e_ban", "E2E Ban", "member"),
  apiUser("u_e2e_reset", "password", "e2e_reset", "E2E Reset", "member"),
  apiUser("u_e2e_google", "google", "e2e-google-sub", "E2E Google", "member"),
  apiUser("u_e2e_delete", "password", "e2e_delete", "E2E Delete", "member"),
  // Banned from the start, for the likes checks (u_e2e_ban is banned and unbanned by the ban checks)
  apiUser("u_e2e_likeban", "password", "e2e_likeban", "E2E Like Ban", "member"),
  "UPDATE users SET banned = 1 WHERE id = 'u_e2e_likeban';",
  apiSession("s_e2e_mod", "u_e2e_mod", T + 864e5),
  apiSession("s_e2e_member", "u_e2e_member", T + 864e5),
  apiSession("s_e2e_other", "u_e2e_other", T + 864e5),
  apiSession("s_e2e_delete", "u_e2e_delete", T + 864e5),
  apiSession("s_e2e_likeban", "u_e2e_likeban", T + 864e5),
  apiSession("s_e2e_expired", "u_e2e_member", T - 1000),
  apiStory("e2e-api-archived", "archived", "An API story that has settled", dayBefore),
  apiStory("e2e-api-draft", "draft", "An API draft", now),
  apiStory("e2e-api-draft2", "draft", "A second API draft", now),
  apiMessage("m_e2e_mine", "u_e2e_member", "A seeded message"),
  apiMessage("m_e2e_other", "u_e2e_other", "Another seeded message"),
  apiComment("c_e2e_mine", "u_e2e_member", "A seeded comment of mine"),
  apiComment("c_e2e_other", "u_e2e_other", "Another seeded comment"),
  apiComment("c_e2e_seeded", "u_e2e_other", "A seeded comment"),
  `INSERT INTO reports (id, kind, target_id, story_id, author_id, text, reporter_id, created_at, resolved) VALUES ('r_e2e_1', 'comment', 'c_e2e_seeded', 'e2e-api-archived', 'u_e2e_other', 'A seeded comment', 'u_e2e_member', ${T}, NULL);`,
  // One like on the archived API article, by another reader
  `INSERT INTO story_likes (story_id, user_id, created_at) VALUES ('e2e-api-archived', 'u_e2e_other', ${T});`,
].join(" ");
// #130: Home's Latest cards and the like heart in the browser. A settled story with a two-line headline (157 characters,
// ASCII, no quotes: q() doesn't escape them), the oldest in Latest, so it comes last (see LATEST_IDS below); and a
// reader of its own for the signed-in heart, so the browser never touches the API checks' accounts.
const LONG = "A long settled story about how the council voted on harbour ferry fares, bus routes, snow clearing budgets and new bike lanes across the whole Halifax region";
// #199: e2e-long is written by an agent account of its own (provider newsroom, so the profile says AI), so its post card
// has a profile link; the other two have no author and show as TalkHalifax. Its provider_sub isn't "journalist", so
// the newsroom's own journalist (stories.ts journalist()) is still missing and nothing published here is credited to it.
const SEED_LATEST = [
  apiStory("e2e-long", "archived", LONG, twoDaysBefore),
  apiUser("u_e2e_liker", "password", "e2e_liker", "E2E Liker", "member"),
  apiSession("s_e2e_liker", "u_e2e_liker", T + 864e5),
  apiUser("u_e2e_writer", "newsroom", "e2e-writer", "Tessa Writer", "journalist"),
  "UPDATE stories SET author_id = 'u_e2e_writer' WHERE id = 'e2e-long';",
].join(" ");
// Eight City Hall notices, none current and urgent, and none at `now`, so "Right now" (the three notices at `now` fill it), the alert
// bar, the LIVE count and Articles don't change. On Notices, e2e-notice-updated is current (City, info); e2e-notice-ended ("ended") and
// e2e-notice-superseded (superseded_by) are resolved, so under Earlier. The draft never leaves the database.
// #215: e2e-notice-retired has an urgent headline and is hours old, so only its stage keeps it out of the bar, the rail and
// the urgent count; e2e-notice-over is retired too, but its label says how it ended.
const hoursBefore = h => new Date(Date.parse(now) - h * 36e5).toISOString().replace(/\.\d+Z$/, "Z");
const mixedNotice = (id, stage, headline, at, { updated = null, version = 1, supersededBy = null } = {}) => `INSERT INTO stories (id, kind, section, area, headline, dek, facts, body, means, source_url, published_at, updated_at, last_newsroom_update, version, stage, developing_since, superseded_by)
  VALUES (${[id, "notice", "City Hall", "Halifax", headline, "A dek", "[]", '["A sentence."]', "[]", "https://www.halifax.ca/", at, updated ?? at].map(q).join(", ")}, ${updated ? q(updated) : "NULL"}, ${version}, ${q(stage)}, ${q(at)}, ${supersededBy ? q(supersededBy) : "NULL"});`;
const SEED_MIXED = [
  mixedNotice("e2e-notice-ended", "archived", "An ended notice about a park", hoursBefore(36)),
  mixedNotice("e2e-notice-updated", "developing", "A notice with an update", hoursBefore(72), { updated: hoursBefore(12), version: 2 }),
  mixedNotice("e2e-notice-draft", "draft", "A draft notice", now),
  mixedNotice("e2e-notice-superseded", "archived", "A notice that was replaced", hoursBefore(6), { supersededBy: "e2e-notice" }),
  // Its schedule has passed (#179), but it's archived, which wins (#215). Already resolved, so its label changes nothing else here
  `UPDATE stories SET status_label = 'Upcoming', starts_at = '${hoursBefore(5)}', ends_at = '${hoursBefore(1)}' WHERE id = 'e2e-notice-superseded';`,
  mixedNotice("e2e-notice-retired", "archived", "House fire on one street", hoursBefore(8), { updated: hoursBefore(7), version: 2 }),
  mixedNotice("e2e-notice-over", "archived", "A notice about a closed trail", hoursBefore(30), { updated: hoursBefore(26), version: 2 }),
  // Published ten days ago, for a moderator to make current again; and one replaced by a notice readers can't open (a draft)
  mixedNotice("e2e-notice-old", "archived", "Wildfire near one lake", hoursBefore(240)),
  mixedNotice("e2e-notice-orphan", "archived", "A notice with a hidden replacement", hoursBefore(20), { supersededBy: "e2e-notice-draft" }),
  "UPDATE stories SET status_label = 'Ongoing', update_note = 'Crews are on site' WHERE id = 'e2e-notice-retired';",
  "UPDATE stories SET status_label = 'Ended', update_note = 'The trail is open' WHERE id = 'e2e-notice-over';",
].join(" ");
// Latest, exactly, in order (#191: settled articles only): e2e-article (at `now`), e2e-api-archived (a day ago) and
// e2e-long (two days). Never a notice, a draft or a developing article.
const LATEST_IDS = ["e2e-article", "e2e-api-archived", "e2e-long"];
// Every published notice in the seed: none is in Latest, and each is listed on Notices
const NOTICE_IDS = ["hw-e2e-boil", "hw-e2e-shutoff", "hw-e2e-changed", "e2e-notice", "e2e-notice-updated", "e2e-notice-ended", "e2e-notice-superseded", "e2e-notice-retired", "e2e-notice-over", "e2e-notice-old", "e2e-notice-orphan"];
// This run's marker: a user only this run's data has, so the Worker on the port can be checked as ours. A user, not a
// story, since some checks count stories exactly: Developing pins exactly three, and Latest has exactly LATEST_IDS.length
// cards (the #62 T2 Latest checks, the offline check, and the equal-height checks).
const SEED_RUN = apiUser(RUN_USER, "password", `e2e_run_${RUN}`, "E2E Run", "member");

function browserPath() {
  const found = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium-browser", "/usr/bin/chromium",
    "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(p => p && existsSync(p));
  if (!found) throw new Error("No Chrome or Edge found. Set CHROME_PATH.");
  return found;
}

const npx = args => execSync(`npx ${args.join(" ")}`, { stdio: "pipe", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });

let fails = 0;
const ok = (c, label, extra = "") => { console.log(`${c ? "PASS" : "FAIL"} ${label}${extra ? ` (${extra})` : ""}`); if (!c) fails++; };

// The site version: the deploy stamps v<PR number> over exactly one "dev" in each file, so each must be there once (docs/DESIGN-SYSTEM.md, "Site version")
{
  const occurs = (file, str) => readFileSync(file, "utf8").split(str).length - 1;
  const html = occurs("public/index.html", '<span class="sf-ver" id="sfVer">dev</span>');
  ok(html === 1, "public/index.html has the footer's version placeholder exactly once", `found ${html}`);
  const sw = occurs("public/sw.js", 'const BUILD = "dev";');
  ok(sw === 1, "public/sw.js has the service worker's version placeholder exactly once", `found ${sw}`);
}
await checkSwPush(ok);

rmSync(DATA, { recursive: true, force: true });
npx([...WRANGLER, "d1", "migrations", "apply", "talkhalifax-test", "--local", "--persist-to", DATA]);
writeFileSync(`${DATA}/seed.sql`, `${SEED} ${SEED_WATER} ${SEED_LAYOUT} ${SEED_WEATHER} ${SEED_ALERTS} ${SEED_API} ${SEED_LATEST} ${SEED_MIXED} ${SEED_RUN}`);
npx([...WRANGLER, "d1", "execute", "talkhalifax-test", "--local", "--persist-to", DATA, "--file", `${DATA}/seed.sql`]);

// Both ports again, just before the Worker starts, since something may have taken them meanwhile. E2E_PORT taken: stop.
{
  const host = await busyOn(PORT);
  if (host && FORCED !== undefined) {
    console.error(`port ${PORT} (E2E_PORT) is in use on ${host}; not starting`);
    removeData();
    process.exit(1);
  }
  try {
    if (host) usePort(await freePort(INSPECTOR));
    if (await busyOn(INSPECTOR)) INSPECTOR = await freePort(PORT);
  } catch (e) { console.error(e.message); removeData(); process.exit(1); }
}
const server = spawn("npx", [...WRANGLER, "dev", "--port", String(PORT), "--inspector-port", String(INSPECTOR), "--inspector-ip", "127.0.0.1", "--persist-to", DATA], { stdio: "ignore", shell: win, detached: !win, env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
console.log(`Local Worker: ${B} (${PORT_FROM}), inspector ${INSPECTOR}, data ${DATA}, run ${RUN}, pid ${server.pid}`);
let exited = null;
server.once("exit", (code, signal) => { exited = { code, signal }; });
const stopServer = (s = server) => {
  if (!s) return;
  try { if (win) execSync(`taskkill /pid ${s.pid} /T /F`, { stdio: "ignore" }); else process.kill(-s.pid); } catch { /* already gone */ }
};
// Resolves once the Worker process has exited, or after ms; at once if it already has
const waitExit = (s = server, ms = 10000) => !s || s.exitCode !== null || s.signalCode !== null ? Promise.resolve()
  : new Promise(r => { const t = setTimeout(r, ms); s.once("exit", () => { clearTimeout(t); r(); }); });

let browser, startFailed = false;
try {
  for (let i = 0; ; i++) {
    if (exited) throw new StartupError(`The local Worker exited before it was ready (code ${exited.code}, signal ${exited.signal}), port ${PORT}`);
    if (await fetch(B + "/api/stories").then(r => r.ok, () => false)) break;
    if (i > 60) throw new StartupError(`The local Worker didn't start on port ${PORT}.`);
    // A 1 s gap between readiness polls, not a wait for data: the loop above re-asks until the Worker answers
    await wait(1000);
  }
  // Something answered: make sure it's this run's Worker, on this run's data, before any check runs
  const ours = await fetch(`${B}/api/users/${RUN_USER}`).then(async r => r.status === 200 && (await r.json().catch(() => null))?.user?.id === RUN_USER, () => false);
  if (!ours) throw new StartupError(`port ${PORT} answered, but not as this run's Worker (${RUN_USER} missing); not testing someone else's Worker`);
  browser = await puppeteer.launch({ executablePath: browserPath(), headless: true, userDataDir: mkdtempSync(join(tmpdir(), "th-e2e-")), args: process.env.CI ? ["--no-sandbox"] : [] });
  const errors = [];
  // #62 T5 and T6: the boxes of Home's grid, main column and "Right now" section, with the section shown (a stand-in line in
  // it) or hidden, and whether the page scrolls sideways. One evaluate, so the change and the reads go together.
  const homeColumns = (p, showRail) => p.evaluate(show => {
    const rail = document.getElementById("homeRail");
    if (show) {
      rail.hidden = false;
      document.getElementById("railBody").insertAdjacentHTML("beforeend", "<p>A stand-in for the rail</p>");
    } else {
      rail.hidden = true;
    }
    const box = sel => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width }; };
    return { grid: box("#home .home-grid"), main: box("#home .home-main"), rail: box("#homeRail"), wide: document.documentElement.scrollWidth > innerWidth };
  }, showRail);
  // #64: a click that can't stop the run. Returns "" once the element is shown and clicked, or why not; the check that
  // follows folds the reason into its FAIL, so a missing or hidden element is a failed check, never a thrown error.
  const tryClick = async (p, sel) => {
    try {
      const el = await p.waitForSelector(sel, { visible: true, timeout: 5000 });
      await el.evaluate(e => e.scrollIntoView({ block: "center" }));
      await el.click();
      return "";
    } catch (e) { return `couldn't click ${sel}: ${String(e?.message ?? e).split("\n")[0]}`; }
  };
  // #141: Home has no tabs at any width, and neither column is a tab panel. #191: "Right now" shows at every width: first in
  // the one column below 1024px, and beside the main column from 1024px up, labelled by its head. Waits for Home to unhide
  // it first (it does once the stories load). Three checks.
  const checkNoTabs = async (p, tag, w) => {
    await p.waitForFunction(() => document.getElementById("homeRail")?.hidden === false, { timeout: 10000 }).catch(() => {});
    const s = await p.evaluate(() => {
      const home = document.getElementById("home"), m = document.getElementById("homeMain"), r = document.getElementById("homeRail");
      if (!home || !m || !r) return null;
      const mb = m.getBoundingClientRect(), rb = r.getBoundingClientRect();
      return {
        homeTabs: !!document.getElementById("homeTabs"), tablists: home.querySelectorAll('[role="tablist"]').length,
        dataTab: home.getAttribute("data-tab"), mainRole: m.getAttribute("role"), railRole: r.getAttribute("role"),
        railBy: r.getAttribute("aria-labelledby"), unhidden: r.hidden === false, display: getComputedStyle(r).display,
        rail: { top: rb.top, left: rb.left, width: rb.width, height: rb.height }, main: { top: mb.top, left: mb.left, right: mb.right, width: mb.width },
      };
    });
    ok(!!s && !s.homeTabs && s.tablists === 0, `${tag}: Home has no tabs, with no #homeTabs and no tab list`, s ? `#homeTabs ${s.homeTabs ? "found" : "gone"}, ${s.tablists} tab lists` : "Home's columns are missing");
    ok(!!s && s.mainRole === null && s.railRole === null && s.dataTab === null, `${tag}: neither Home column is a tab panel, and #home has no data-tab`, s ? `${s.mainRole} | ${s.railRole} | ${s.dataTab}` : "Home's columns are missing");
    if (w < 1024) {
      ok(!!s && s.unhidden && s.rail.height > 0 && Math.abs(s.rail.width - s.main.width) <= 1 && Math.abs(s.rail.left - s.main.left) <= 1 && Math.abs(s.rail.top - s.main.top) <= 1 && s.railBy === "railH",
        `${tag}: below 1024px Right now is first in the one column, at its full width, labelled by its head`, s ? JSON.stringify(s) : "Home's columns are missing");
    } else {
      ok(!!s && s.unhidden && s.display !== "none" && s.rail.width > 0 && s.main.width > 0 && s.rail.left >= s.main.right - 1 && Math.abs(s.rail.top - s.main.top) <= 1 && s.railBy === "railH",
        `${tag}: the Right now column shows beside the main column, labelled by its head`, s ? JSON.stringify(s) : "Home's columns are missing");
    }
  };
  // #64: Developing's swipe row below 760px. One evaluate reads the row, scrolls it to its end and reads the page again
  // a moment later, so the change and the reads go together. Three checks.
  const checkSwipe = async (p, tag) => {
    const s = await p.evaluate(async () => {
      const pins = document.getElementById("pins"), cs = getComputedStyle(pins);
      const cards = [...pins.querySelectorAll(":scope > .card[data-article]")];
      const inner = pins.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const page = () => ({ fits: document.documentElement.scrollWidth <= innerWidth, x: scrollX });
      const out = { display: cs.display, overflowX: cs.overflowX, snap: cs.scrollSnapType, cards: cards.length,
        aligns: cards.map(c => getComputedStyle(c).scrollSnapAlign), leadFirst: !!pins.firstElementChild?.matches(".card.lead"),
        widths: cards.map(c => c.getBoundingClientRect().width / inner),
        peeks: (cards[1]?.getBoundingClientRect().left ?? Infinity) < pins.getBoundingClientRect().right,
        overflows: pins.scrollWidth > pins.clientWidth, before: page() };
      pins.scrollLeft = pins.scrollWidth;
      await new Promise(r => setTimeout(r, 250));
      return { ...out, scrolled: pins.scrollLeft, after: page() };
    });
    ok(s.display === "flex" && s.overflowX === "auto" && s.snap === "x mandatory" && s.cards === 3 && s.aligns.every(a => a === "start") && s.leadFirst, `${tag}: Developing is a sideways swipe row that snaps, lead first`, `${s.display}, ${s.overflowX}, ${s.snap}, ${s.cards} cards, ${s.aligns.join("/")}`);
    ok(s.widths.length === 3 && s.widths.every(w => w >= 0.8 && w <= 0.9) && s.peeks && s.overflows, `${tag}: each swipe card is about 85% wide and the next one peeks in`, s.widths.map(w => w.toFixed(2)).join(", "));
    ok(s.before.fits && s.before.x === 0 && s.scrolled > 0 && s.after.fits && s.after.x === 0, `${tag}: scrolling the swipe row to its end scrolls only the row, never the page`, JSON.stringify({ before: s.before, after: s.after, scrolled: s.scrolled }));
  };
  // #130, #199: the post cards' heights, and how many lines e2e-article's and e2e-long's texts take (the distinct line
  // tops of the text). One evaluate. No pixel value is pinned: only that every card is the same height.
  const latestHeights = p => p.evaluate(() => {
    const lines = id => {
      const tt = document.querySelector(`#feed .post-text[data-article="${id}"]`);
      if (!tt) return 0;
      const range = document.createRange();
      range.selectNodeContents(tt);
      return new Set([...range.getClientRects()].filter(r => r.width > 0 && r.height > 0).map(r => Math.round(r.top))).size;
    };
    return { heights: [...document.querySelectorAll("#feed .post")].map(c => c.offsetHeight), short: lines("e2e-article"), long: lines("e2e-long") };
  });
  const sameHeights = h => h.heights.length === LATEST_IDS.length && h.heights.every(x => x > 0 && x === h.heights[0]) && h.short === 1 && h.long >= 2;
  const heightsText = h => `heights ${h.heights.join("/")}; lines ${h.short} and ${h.long}`;
  // #130: a story's likes as the server has them ({ count, mine }, or null), signed out or with a session. Plain requests,
  // like the API block's call(), which is defined further down.
  const storyLikes = (id, as) => fetch(`${B}/api/stories/${id}`, { headers: as ? { cookie: `th_session=${as}` } : {} })
    .then(r => r.json()).then(d => d?.story?.likes ?? null, () => null);
  // The heart's label, as app.js's likeLabel writes it
  const likeText = (n, mine) => `${mine ? "Unlike" : "Like"} this story. ${n} ${n === 1 ? "like" : "likes"}`;

  for (const [width, height, label] of [[1280, 900, "desktop"], [375, 812, "phone"]]) {
    const open = async hash => {
      const p = await browser.newPage();
      p.on("pageerror", e => errors.push(`${label} #${hash}: ${e.message}`));
      await p.setViewport({ width, height, isMobile: width < 500, hasTouch: width < 500 });
      await p.goto(`${B}/#${hash}`, { waitUntil: "load" });
      // A settle pause, not a wait for data: it keeps pages that close quickly open long enough for errors thrown after
      // load to reach the "no script errors" check. Every caller that reads fetched data waits for it itself.
      await wait(500);
      return p;
    };
    // The address names the view (#notices) and so does its section's id, so the browser scrolls to the section as the page
    // finishes loading. That must land at the very top, not with the heading under the sticky header (#187).
    {
      const at = {};
      for (const hash of ["", "home", "notices", "articles", "privacy"]) {
        const p = await open(hash);
        at["#" + hash] = await p.evaluate(() => ({ y: Math.round(scrollY), room: document.documentElement.scrollHeight - innerHeight }));
        await p.close();
      }
      ok(Object.values(at).every(v => v.y === 0) && Object.values(at).some(v => v.room > 100), `${label}: pages open at the top`, JSON.stringify(at));
    }
    const view = p => p.evaluate(() => [...document.querySelectorAll("main > section.view")].filter(s => !s.hidden).map(s => s.id).join(","));
    // A story loads from the API after the page does, so wait for it rather than guessing how long that takes
    const heading = async (p, want) => {
      if (want) await p.waitForFunction(t => document.querySelector("#article h1")?.innerText === t, { timeout: 10000 }, want).catch(() => {});
      return p.evaluate(() => document.querySelector("#article h1")?.innerText || "");
    };

    // Every page, by direct link
    for (const [hash, want] of [["home", "home"], ["articles", "articles"], ["notices", "notices"], ["events", "events"], ["transit", "transit"], ["profile", "profile"],
      ["privacy", "privacy"], ["alerts", "profile"], ["not-a-page", "home"], ["user-nobody", "user"], ["reset-nothing", "reset"]]) {
      const p = await open(hash);
      const got = await view(p);
      ok(got === want, `${label}: #${hash} shows ${want}`, got === want ? "" : `showed ${got}`);
      await p.close();
    }

    for (const s of STORIES) {
      // By direct link
      let p = await open(`article-${s.id}`);
      const direct = await heading(p, s.headline);
      ok(await view(p) === "article" && direct === s.headline, `${label}: a direct link opens the ${s.id} story`, direct);
      await p.close();

      // By clicking its card, the way readers get there
      p = await open(s.list);
      await p.waitForSelector(`${s.cards} [data-article="${s.id}"]`, { timeout: 5000 }).catch(() => {});
      const card = await p.$(`${s.cards} [data-article="${s.id}"]`);
      ok(!!card, `${label}: ${s.id} has a card on #${s.list}`);
      if (card) {
        await card.evaluate(c => c.scrollIntoView({ block: "center" }));
        await card.click();
        // Wait for the article itself: the address, the shown view, its heading and, where it has one, its chat
        await p.waitForFunction((id, t, chat) => location.hash === `#article-${id}` && document.getElementById("article")?.hidden === false && document.querySelector("#article h1")?.innerText === t && (!chat || !!document.querySelector(".chat")), { timeout: 10000 }, s.id, s.headline, !!s.chat).catch(() => {});
        ok(await heading(p, s.headline) === s.headline && await view(p) === "article", `${label}: clicking the ${s.id} card opens it`, await view(p));
        ok(await p.evaluate(id => location.hash === `#article-${id}`, s.id), `${label}: the address follows`);
        if (s.chat) ok(await p.$(".chat") !== null, `${label}: ${s.id} shows its live chat`);
      }
      await p.close();
    }

    // The weather: in the header, left of the sections on desktop and at the right on phones (#185), where it takes the
    // profile button's place; and it never pushes the page sideways
    {
      const p = await open("home");
      await p.waitForSelector("#hdrWx:not([hidden])", { timeout: 5000 }).catch(() => {});
      const shown = await p.evaluate(() => { const r = document.getElementById("hdrWx").getBoundingClientRect(); return r.width > 0 && r.height > 0; });
      ok(shown, `${label}: the header shows the weather`);
      ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label}: the header fits`);
      if (width < 761) {
        const got = await p.evaluate(() => {
          const a = document.getElementById("hdrWx"), r = a.getBoundingClientRect(), me = document.getElementById("meBtn");
          return { text: a.innerText.trim(), gap: Math.round(innerWidth - r.right), height: Math.round(r.height), me: !!me, meShown: (me?.getBoundingClientRect().width ?? 0) > 0 };
        });
        ok(got.text === "15°C" && got.gap <= 20 && got.height >= 44, `${label}: the weather is at the right of the header, a 44px target`, JSON.stringify(got));
        ok(got.me && !got.meShown, `${label}: the header's profile button is in the page but not shown`, JSON.stringify(got));
      } else {
        ok((await p.evaluate(() => document.getElementById("hdrWx").innerText)).includes("Feels like 15°C"), `${label}: it reads as feels like`);
      }
      await p.close();
    }

    // The footer: the site version (dev until the deploy stamps v<PR number>), and what the site says about itself
    {
      const p = await open("home");
      const { ver, foot } = await p.evaluate(() => ({
        ver: document.getElementById("sfVer")?.textContent ?? "",
        foot: (document.querySelector(".site-foot")?.textContent ?? "").replace(/\s+/g, " "),
      }));
      ok(/^(dev|v\d+)$/.test(ver), `${label}: the footer shows a site version, dev or v<PR number>`, ver);
      ok(ver === "dev", `${label}: an unstamped local site shows dev`, ver);
      ok(!foot.includes("TalkHalifax is a prototype"), `${label}: the footer no longer calls the site a prototype`);
      ok(foot.includes("Stories are written by AI from official releases and may contain mistakes; each one links to its original."), `${label}: the footer says stories are written by AI and link to their originals`);
      ok(foot.includes("Outage figures from Nova Scotia Power."), `${label}: the footer credits Nova Scotia Power for outage figures`);
      await p.close();
    }

    // #129: the links to the home page say Home. The header link (desktop), the Home tab (phone), the footer link, the
    // story back buttons, and Home's own heads, which still say Developing. Every click is a real one, and every read
    // after a click waits for the state it expects first.
    {
      const shownView = (p, v) => p.waitForFunction(id => document.getElementById(id)?.hidden === false, { timeout: 5000 }, v).then(() => "", () => `#${v} didn't show`);
      // T1: on desktop the header link reads Home, and opens Home as the current page
      if (width === 1280) {
        const p = await open("articles");
        const text = await p.evaluate(() => document.querySelector('.hnav [data-go="home"]')?.innerText ?? "");
        const why = (await tryClick(p, '.hnav [data-go="home"]')) || await shownView(p, "home");
        const got = await p.evaluate(() => ({ home: document.getElementById("home")?.hidden === false, hash: location.hash, current: document.querySelector('.hnav [data-go="home"]')?.getAttribute("aria-current") ?? "" }));
        ok(!why && text === "Home" && got.home && got.hash === "#home" && got.current === "page", `${label}: the header link to Home says Home, and opens Home as the current page`, why || `"${text}", ${JSON.stringify(got)}`);
        await p.close();
      }
      // T2: on a phone the Home tab reads Home, with no count (#185), and opens Home as the current page
      if (width === 375) {
        const p = await open("articles");
        // Wait until the stories are in (Articles shows them), so a count would have had its chance to show
        await p.waitForSelector('#articles [data-article="e2e-article"]', { timeout: 10000 }).catch(() => {});
        const HOME = '#tabBar [data-go="home"]';
        const before = await p.evaluate(sel => { const b = document.querySelector(sel); return { text: b?.innerText.trim() ?? "", current: b?.getAttribute("aria-current") ?? "" }; }, HOME);
        ok(before.text === "Home" && before.current === "", `${label}: the Home tab says Home and nothing else, and isn't current on Articles`, JSON.stringify(before));
        const why = (await tryClick(p, HOME)) || await shownView(p, "home");
        const got = await p.evaluate(sel => ({ home: document.getElementById("home")?.hidden === false, hash: location.hash, current: document.querySelector(sel)?.getAttribute("aria-current") ?? "" }), HOME);
        ok(!why && got.home && got.hash === "#home" && got.current === "page", `${label}: the Home tab opens Home as the current page`, why || JSON.stringify(got));
        await p.close();
      }
      // T3: the footer link reads Home
      {
        const p = await open("home");
        const text = await p.evaluate(() => document.querySelector('.site-foot .sf-col [data-go="home"]')?.innerText ?? "");
        ok(text === "Home", `${label}: the footer link to Home says Home`, text);
        await p.close();
      }
      // T4: a developing story goes back to Home; a settled one to Articles, a notice to Notices
      {
        const p = await open("article-e2e-developing");
        const h = await heading(p, "A story still developing");
        const back = await p.evaluate(() => { const b = document.querySelector("#article .back"); return { text: b?.innerText ?? "", go: b?.dataset.go ?? "" }; });
        const why = (await tryClick(p, "#article .back")) || await shownView(p, "home");
        const got = await view(p);
        ok(!why && h === "A story still developing" && back.text === "← Home" && back.go === "home" && got === "home", `${label}: a developing story's back button says ← Home and goes Home`, why || `${h} | ${back.text} | ${back.go} | ${got}`);
        await p.close();
        const backOf = async (id, headline) => {
          const a = await open(`article-${id}`);
          const hl = await heading(a, headline);
          const text = await a.evaluate(() => document.querySelector("#article .back")?.innerText ?? "");
          await a.close();
          return hl === headline ? text : `${id} didn't load`;
        };
        const settled = await backOf("e2e-article", "A story that has settled"), notice = await backOf("e2e-notice", "A notice about a road");
        ok(settled === "← Articles" && notice === "← Notices", `${label}: a settled story goes back to Articles, a notice to Notices`, `${settled} | ${notice}`);
      }
      // T5 and T6: Home's heads still say Developing; nothing on Home, or in the phone's tab bar, says Developing Stories
      {
        const p = await open("home");
        await p.waitForSelector('#pins [data-article="e2e-developing"]', { timeout: 10000 }).catch(() => {});
        const heads = await p.evaluate(() => ({ sec: document.getElementById("pinsH")?.textContent.trim() ?? "", h1: document.querySelector("#home h1")?.textContent.trim() ?? "" }));
        // #191: Home opens with the weather and notices now, so its hidden h1 no longer lists only stories
        ok(heads.sec === "Developing" && heads.h1 === "Home", `${label}: Home's section head still reads Developing, and its h1 reads Home`, `${heads.sec} | ${heads.h1}`);
        const why = width === 375 ? await p.waitForSelector("#tabBar", { visible: true, timeout: 5000 }).then(() => "", () => "the tab bar didn't show") : "";
        const old = await p.evaluate(() => ({ pins: !!document.querySelector('#pins [data-article="e2e-developing"]'), text: document.body.innerText.includes("Developing Stories"), all: document.body.textContent.includes("Developing Stories") }));
        ok(!why && old.pins && !old.text && !old.all, `${label}: nothing on Home or in the tab bar says Developing Stories`, why || JSON.stringify(old));
        await p.close();
      }
    }

    // #185: the phone tab bar, at 760px and under on every view but a story with a live chat, and never above 760px.
    // The seed has two urgent notices: the boil-water advisory and the wind warning.
    {
      const URGENT = "Notices, 2 urgent";
      const bar = p => p.evaluate(() => {
        const el = document.getElementById("tabBar"), r = el?.getBoundingClientRect();
        return { shown: !!r && r.width > 0 && r.height > 0, top: r?.top ?? 0, bottom: r?.bottom ?? 0, inner: innerHeight,
          current: [...(el?.querySelectorAll('[aria-current="page"]') ?? [])].map(b => b.dataset.go).join(",") };
      });
      const barText = b => `${b.shown ? "shown" : "not shown"}, ${b.top} to ${b.bottom} of ${b.inner}, current: ${b.current || "none"}`;
      const barIs = (p, shown) => p.waitForFunction(want => { const b = document.getElementById("tabBar"); return (!!b && b.getBoundingClientRect().height > 0 && getComputedStyle(b).visibility === "visible") === want; }, { timeout: 5000 }, shown)
        .then(() => "", () => `the tab bar ${shown ? "didn't show" : "stayed"}`);
      const urgentIs = (p, want) => p.waitForFunction(w => document.getElementById("tabNotices")?.getAttribute("aria-label") === w, { timeout: 10000 }, want).then(() => "", () => `the Notices tab isn't labelled ${want}`);

      // Every view: where the bar shows, and which tab is current (criteria 1 and 2)
      {
        const bad = [];
        for (const [hash, tab, headline] of [["home", "home"], ["notices", "notices"], ["events", "events"], ["transit", "transit"], ["profile", "profile"], ["alerts", "profile"],
          ["articles", ""], ["privacy", ""], ["user-nobody", ""], ["article-e2e-article", "", "A story that has settled"], ["article-e2e-notice", "", "A notice about a road"]]) {
          const p = await open(hash);
          if (headline) await heading(p, headline);
          const b = await bar(p);
          if (b.current !== tab || b.shown !== (width <= 760) || (b.shown && Math.abs(b.bottom - b.inner) > 1)) bad.push(`#${hash}: ${barText(b)}`);
          await p.close();
        }
        ok(!bad.length, width <= 760 ? `${label}: the tab bar is at the bottom of every view but a live chat's, with the right tab current, or none` : `${label}: the tab bar never shows`, bad.join("; "));
      }

      // All articles ends Latest at every width: 44px, opens Articles, and goes when Latest does (criterion 9)
      {
        const p = await open("home");
        await p.waitForFunction(n => document.querySelectorAll("#feed .post").length === n, { timeout: 10000 }, LATEST_IDS.length).catch(() => {});
        const ALL = '#feedSec a.more[href="#articles"][data-go="articles"]';
        const got = await p.evaluate(async sel => {
          try {
            const a = document.querySelector(sel), h = () => a?.getBoundingClientRect().height ?? 0;
            const out = { text: a?.textContent.trim() ?? "", height: h(), last: !!a && a === document.getElementById("feedSec").lastElementChild };
            const [{ S }, { renderHome }] = await Promise.all([import(`${location.origin}/app.js`), import(`${location.origin}/views/home.js`)]);
            const real = S.stories;
            try { S.stories = []; renderHome(); out.empty = h(); } finally { S.stories = real; renderHome(); }
            return out;
          } catch (e) { return { why: String(e?.message ?? e) }; }
        }, ALL);
        ok(!got.why && got.text === "All articles" && got.height >= 44 && got.last && got.empty === 0, `${label}: Latest ends with a 44px All articles link, gone when Latest is`, JSON.stringify(got));
        const why = (await tryClick(p, ALL)) || await p.waitForFunction(() => document.getElementById("articles")?.hidden === false, { timeout: 5000 }).then(() => "", () => "Articles didn't show");
        ok(!why, `${label}: All articles opens Articles`, why || await view(p));
        await p.close();
      }

      if (width === 1280) {
        // Above 760px the header's profile button still opens the profile
        const p = await open("home");
        const why = (await tryClick(p, "#meBtn")) || await p.waitForFunction(() => document.getElementById("profile")?.hidden === false, { timeout: 5000 }).then(() => "", () => "the profile didn't show");
        const b = await bar(p);
        ok(!why && await p.evaluate(() => document.getElementById("meBtn")?.getAttribute("aria-current") === "page") && !b.shown, `${label}: the header's profile button opens the profile`, why || barText(b));
        await p.close();
      }

      if (width === 375) {
        // The bar itself, at 320, 375 and 760px, and gone at 761 (criteria 1, 2, 4 and 10)
        {
          const p = await open("home");
          const labelled = await urgentIs(p, URGENT);
          await p.evaluate(() => document.fonts.ready.then(() => true));
          for (const w of [320, 375, 760]) {
            await p.setViewport({ width: w, height, isMobile: true, hasTouch: true });
            await p.waitForFunction(x => innerWidth === x, { timeout: 5000 }, w).catch(() => {});
            const s = await p.evaluate(() => {
              const nav = document.getElementById("tabBar");
              const tabs = [...(nav?.querySelectorAll(":scope > button[data-go]") ?? [])].map(b => {
                const t = b.getBoundingClientRect(), name = b.lastElementChild, n = name.getBoundingClientRect(), cs = getComputedStyle(name);
                return { name: name.innerText.trim(), go: b.dataset.go, width: t.width, height: t.height, icon: (b.querySelector("svg")?.getBoundingClientRect().height ?? 0) > 0,
                  fits: n.left >= t.left && n.right <= t.right && n.height <= parseFloat(cs.lineHeight) + 1, weight: Number(cs.fontWeight), fill: getComputedStyle(b.querySelector(".f")).fill, current: b.getAttribute("aria-current") === "page" };
              });
              return { tag: nav?.tagName ?? "", label: nav?.getAttribute("aria-label") ?? "", others: [...document.querySelectorAll("nav")].filter(n => n !== nav).map(n => n.getAttribute("aria-label")),
                background: nav ? getComputedStyle(nav).backgroundColor : "", wide: document.documentElement.scrollWidth > innerWidth, tabs };
            });
            ok(s.tag === "NAV" && !!s.label && !s.others.includes(s.label) && s.tabs.map(t => `${t.name}:${t.go}`).join(" ") === "Home:home Notices:notices Events:events Transit:transit You:profile" && s.tabs.every(t => t.icon), `${w}: the tab bar is a nav with its own name and five tabs, each an icon and a name`, JSON.stringify(s));
            ok(s.tabs.length === 5 && s.tabs.every(t => t.height >= 44 && t.width >= 44 && Math.abs(t.width - s.tabs[0].width) <= 1 && t.fits) && !s.wide, `${w}: the tabs are 44px targets of equal width, and no name wraps or is cut off`, s.tabs.map(t => `${t.name} ${t.width}x${t.height} ${t.fits ? "fits" : "doesn't fit"}`).join(", "));
            if (w === 375) {
              const on = s.tabs.filter(t => t.current), off = s.tabs.filter(t => !t.current);
              ok(on.length === 1 && on[0].go === "home" && on[0].fill !== "none" && off.every(t => t.fill === "none" && t.weight < on[0].weight), `${label}: the current tab has a filled icon and a heavier name, not only another colour`, JSON.stringify(s.tabs));
              ok(/^rgb\(/.test(s.background), `${label}: the tab bar is solid, so nothing shows through its names`, s.background);
            }
          }
          await p.setViewport({ width: 761, height, isMobile: true, hasTouch: true });
          const why = await barIs(p, false);
          ok(!why, "761: the tab bar doesn't show", why);
          await p.setViewport({ width, height, isMobile: true, hasTouch: true });
          // A real Tab key, so the ring is the keyboard's
          await p.evaluate(() => document.querySelector('#tabBar [data-go="home"]')?.focus());
          await p.keyboard.press("Tab");
          const ring = await p.evaluate(() => { const b = document.activeElement, cs = getComputedStyle(b); return { id: b.id, style: cs.outlineStyle, width: cs.outlineWidth }; });
          ok(ring.id === "tabNotices" && ring.style === "solid" && ring.width === "2px", `${label}: a tab reached by keyboard has a focus ring`, JSON.stringify(ring));

          // The urgent mark follows the stories and alerts without touching focus or rebuilding the tab. The page's own
          // loadStories, with its answer stubbed: no stories leaves the wind warning, then no alerts leaves nothing
          const mark = await p.evaluate(async () => {
            const tab = document.getElementById("tabNotices"), icon = tab.querySelector("svg"), real = window.fetch;
            try {
              const { S, loadStories } = await import(`${location.origin}/app.js`);
              const read = () => ({ label: tab.getAttribute("aria-label"), dot: document.getElementById("tabUrgent").getBoundingClientRect().width, kept: document.activeElement === tab && tab.isConnected && tab.querySelector("svg") === icon });
              const alerts = S.alerts, out = { start: read() };
              try {
                window.fetch = (url, ...rest) => String(url).endsWith("/api/stories") ? Promise.resolve(new Response('{"stories":[]}', { headers: { "content-type": "application/json" } })) : real(url, ...rest);
                await loadStories(); out.one = read();
                S.alerts = { items: [] };
                await loadStories(); out.none = read();
              } finally { window.fetch = real; S.alerts = alerts; }
              await loadStories(); out.back = read();
              return out;
            } catch (e) { return { why: String(e?.message ?? e) }; }
          });
          const marked = (m, text) => !!m && m.label === text && (text ? m.dot >= 6 : m.dot === 0) && m.kept;
          ok(!labelled && !mark.why && marked(mark.start, URGENT), `${label}: the Notices tab has a mark, and says Notices, 2 urgent`, labelled || JSON.stringify(mark));
          ok(!mark.why && marked(mark.one, "Notices, 1 urgent") && marked(mark.none, null) && marked(mark.back, URGENT), `${label}: the urgent mark follows a reload, keeping the tab and its focus`, JSON.stringify(mark));
          await p.close();
        }

        // Tapping a tab opens its section; tapping the current one goes to the top (criteria 2 and 3)
        {
          const p = await open("home");
          const bad = [];
          for (const go of ["notices", "events", "transit", "profile", "home"]) {
            const why = (await tryClick(p, `#tabBar [data-go="${go}"]`)) || await p.waitForFunction(id => document.getElementById(id)?.hidden === false, { timeout: 5000 }, go).then(() => "", () => "it didn't open");
            const b = await bar(p);
            if (why || b.current !== go) bad.push(`${go}: ${why || barText(b)}`);
          }
          ok(!bad.length, `${label}: each tab opens its section and becomes the current one; You opens the profile`, bad.join("; "));
          await p.waitForSelector("#feed .post", { timeout: 10000 }).catch(() => {});
          const from = await p.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); return scrollY; });
          const why = (await tryClick(p, '#tabBar [data-go="home"]')) || await p.waitForFunction(() => scrollY === 0, { timeout: 5000 }).then(() => "", () => "it didn't go to the top");
          ok(!why && from > 0, `${label}: tapping the current tab goes to the top`, why || `from ${from}px`);
          await p.close();
        }

        // The You tab, signed out, then with a stubbed reader whose name and photo address hold markup (criterion 3)
        {
          const you = p => p.evaluate(() => {
            const t = document.getElementById("tabYou"), me = document.getElementById("tabMe");
            return { name: t.getAttribute("aria-label") ?? t.innerText.trim(), icon: t.querySelector(".tab-i > svg").getBoundingClientRect().width > 0, me: me.getBoundingClientRect().width > 0,
              initial: me.textContent.trim(), photo: me.querySelector("img")?.getAttribute("src") ?? "", bold: t.querySelectorAll("b").length };
          });
          const out = await open("home");
          await out.waitForSelector('#meBtn[aria-label="Sign in"]', { timeout: 10000 }).catch(() => {});
          const o = await you(out);
          ok(o.name === "You" && o.icon && !o.me, `${label}: signed out, the You tab is the person icon`, JSON.stringify(o));
          await out.close();
          for (const [what, avatarUrl] of [["initial", ""], ["photo", '/icons/icon-192.png?"><b>x</b>']]) {
            const p = await browser.newPage();
            p.on("pageerror", e => errors.push(`${label} #home (stubbed reader): ${e.message}`));
            await p.setViewport({ width, height, isMobile: true, hasTouch: true });
            await p.setBypassServiceWorker(true);
            await p.setRequestInterception(true);
            p.on("request", r => {
              let path = "";
              try { path = new URL(r.url()).pathname; } catch { /* not a URL: let it through */ }
              if (path === "/api/me") return r.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ user: { id: "u_stub", name: "<b>x</b>", role: "member", banned: false, password: true, avatarUrl }, providers: { password: true } }) }).catch(() => {});
              r.continue().catch(() => {});
            });
            await p.goto(`${B}/#home`, { waitUntil: "load" });
            await p.waitForFunction(() => document.getElementById("tabMe")?.hidden === false, { timeout: 10000 }).catch(() => {});
            const s = await you(p);
            ok(s.name === "You, signed in as <b>x</b>" && s.me && !s.icon && s.bold === 0 && s.photo === avatarUrl && s.initial === (avatarUrl ? "" : "<"), `${label}: signed in, the You tab shows the reader's ${what}, as text and never as markup`, JSON.stringify(s));
            await p.close();
          }
        }

        // A reading over 3 hours old isn't shown, and the header keeps its height without it (criterion 5)
        {
          const p = await browser.newPage();
          p.on("pageerror", e => errors.push(`${label} #home (old weather): ${e.message}`));
          await p.setViewport({ width, height, isMobile: true, hasTouch: true });
          await p.setBypassServiceWorker(true);
          await p.setRequestInterception(true);
          p.on("request", r => {
            let path = "";
            try { path = new URL(r.url()).pathname; } catch { /* not a URL: let it through */ }
            if (path === "/api/weather") return r.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ weather: { ...JSON.parse(WEATHER), observedAt: hoursBefore(4) } }) }).catch(() => {});
            r.continue().catch(() => {});
          });
          const answer = p.waitForResponse(r => r.url() === `${B}/api/weather`, { timeout: 10000 }).then(() => "", () => "the weather was never asked for");
          await p.goto(`${B}/#privacy`, { waitUntil: "load" });
          const why = await answer;
          // A deliberate pause, not a wait for data: it gives the old reading time to show, so not seeing it proves it doesn't
          await wait(300);
          const got = await p.evaluate(() => ({ shown: document.getElementById("hdrWx").getBoundingClientRect().width > 0, header: document.querySelector("header > .wrap").getBoundingClientRect().height }));
          ok(!why && !got.shown && got.header === 64, `${label}: an old weather reading isn't shown, and the header keeps its height`, why || JSON.stringify(got));
          await p.close();
        }

        // A live chat's bar has the bottom of the screen; the tab bar is back once there's no chat (criterion 6)
        {
          const p = await open("article-e2e-developing");
          await heading(p, "A story still developing");
          const chat = () => p.evaluate(() => { const r = document.getElementById("chat")?.getBoundingClientRect(); return r ? Math.round(innerHeight - r.top) : 0; });
          let why = await barIs(p, false);
          const px = await chat();
          ok(!why && px === 62, `${label}: on a story with a live chat the tab bar is hidden and the chat's 62px bar is at the bottom`, why || `${px}px of chat`);
          const turns = [];
          for (const [w, h] of [[812, 375], [375, 812], [760, 900], [375, 812]]) {
            await p.setViewport({ width: w, height: h, isMobile: true, hasTouch: true });
            await p.waitForFunction(x => innerWidth === x, { timeout: 5000 }, w).catch(() => {});
            if ((await bar(p)).shown) turns.push(`${w}x${h}`);
          }
          ok(!turns.length, `${label}: it stays hidden there through turns and resizes`, turns.join(", "));
          // The story settles while open: storyClosed, from the page's own module, is what the chat's "closed" message calls.
          // Its answer is stubbed, so the story itself doesn't change
          const restage = stage => p.evaluate(async want => {
            const real = window.fetch;
            try {
              const { storyClosed } = await import(`${location.origin}/views/article.js`);
              window.fetch = async (url, ...rest) => {
                const r = await real(url, ...rest);
                if (!String(url).endsWith("/api/stories/e2e-developing")) return r;
                const d = await r.json();
                return new Response(JSON.stringify({ story: { ...d.story, stage: want } }), { headers: { "content-type": "application/json" } });
              };
              await storyClosed("e2e-developing");
              return "";
            } catch (e) { return String(e?.message ?? e); } finally { window.fetch = real; }
          }, stage);
          why = await restage("archived") || await barIs(p, true);
          const settled = await p.evaluate(() => ({ chat: !!document.getElementById("chat"), comments: !!document.getElementById("cmList") }));
          ok(!why && !settled.chat && settled.comments, `${label}: when the story settles while open, the tab bar comes back`, why || JSON.stringify(settled));
          why = await restage("developing") || await barIs(p, false);
          ok(!why && await chat() === 62, `${label}: and if it goes back to developing, the chat's bar takes over again`, why);
          why = (await tryClick(p, "#article .back")) || await barIs(p, true);
          const b = await bar(p);
          ok(!why && b.current === "home", `${label}: leaving a story with a live chat brings the tab bar back`, why || barText(b));
          await p.close();
        }

        // Nothing ends up behind the bar (criterion 7). A desktop browser has no safe area, so that part needs a real phone
        {
          const bad = [];
          for (const [hash, headline] of [["home"], ["notices"], ["article-e2e-api-archived", "An API story that has settled"], ["article-e2e-notice", "A notice about a road"]]) {
            const p = await open(hash);
            if (headline) await heading(p, headline); else await p.waitForSelector(`#${hash} [data-article]`, { timeout: 10000 }).catch(() => {});
            const end = await p.evaluate(() => {
              window.scrollTo(0, document.documentElement.scrollHeight);
              return { foot: document.querySelector(".sf-fine").getBoundingClientRect().bottom, bar: document.getElementById("tabBar").getBoundingClientRect().top };
            });
            if (!(end.bar > 0 && end.foot <= end.bar)) bad.push(`#${hash}: footer ends at ${end.foot}, bar starts at ${end.bar}`);
            await p.close();
          }
          ok(!bad.length, `${label}: scrolled to the end, the whole footer is above the tab bar`, bad.join("; "));

          const t = await open("transit");
          await t.waitForSelector("#trSide", { timeout: 10000 }).catch(() => {});
          const map = await t.evaluate(() => { const at = id => document.getElementById(id)?.getBoundingClientRect().bottom ?? Infinity; return { map: at("trMap"), sheet: at("trSide"), bar: document.getElementById("tabBar").getBoundingClientRect().top }; });
          ok(map.map <= map.bar + 1 && map.sheet < map.bar, `${label}: the Transit map (with its controls and attribution) and its details sheet end above the tab bar`, JSON.stringify(map));
          await t.close();

          const n = await open("home");
          await n.waitForSelector('#meBtn[aria-label="Sign in"]', { timeout: 10000 }).catch(() => {});
          const why = (await tryClick(n, '#feed .like[data-like="e2e-article"]')) || await n.waitForFunction(() => (document.querySelector("body > .page-note")?.textContent.trim() ?? "") !== "", { timeout: 5000 }).then(() => "", () => "no note showed");
          const note = await n.evaluate(() => ({ note: document.querySelector("body > .page-note")?.getBoundingClientRect().bottom ?? Infinity, bar: document.getElementById("tabBar").getBoundingClientRect().top }));
          ok(!why && note.note < note.bar, `${label}: the page note is above the tab bar`, why || JSON.stringify(note));
          // A dialog covers the bar: what's at the bar's middle is the dialog (its backdrop), not a tab
          const over = await n.evaluate(() => {
            const d = document.getElementById("installCard"), r = document.getElementById("tabBar").getBoundingClientRect();
            d.showModal();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            d.close();
            return hit === d;
          });
          ok(over, `${label}: a dialog covers the tab bar`);
          await n.close();
        }

        // Writing a reply on a settled article: the bar is gone while the box has focus and back after, and the box can
        // always be brought clear of it (criteria 7 and 8). Signed in, in a context of its own; nothing is posted.
        {
          const ctx = await browser.createBrowserContext();
          try {
            await ctx.setCookie({ name: "th_session", value: "s_e2e_liker", domain: new URL(B).hostname, path: "/" });
            const p = await ctx.newPage();
            p.on("pageerror", e => errors.push(`${label} (reply box): ${e.message}`));
            await p.setViewport({ width, height, isMobile: true, hasTouch: true });
            await p.goto(`${B}/#home`, { waitUntil: "load" });
            let why = await p.waitForFunction(() => document.getElementById("tabYou")?.getAttribute("aria-label") === "You, signed in as E2E Liker", { timeout: 10000 }).then(() => "", () => "not signed in");
            await p.evaluate(() => { location.hash = "#article-e2e-api-archived"; });
            why = why || await tryClick(p, '#cmList [data-reply="c_e2e_seeded"]') || await p.waitForFunction(() => document.activeElement?.id === "cm-reply", { timeout: 5000 }).then(() => "", () => "the reply box didn't get focus");
            const coarse = await p.evaluate(() => matchMedia("(pointer: coarse)").matches);
            why = why || await barIs(p, false);
            ok(!why && coarse, `${label}: while a reply is being written, the tab bar is out of the way`, why || `touch: ${coarse}`);
            // With the keyboard closed and the box still focused, the Reply button can sit where the bar comes back. One real
            // tap there must reach the button, not a bar that returns under the finger. The post itself is stubbed.
            if (!why) await p.type("#cm-reply", "A reply that must not be lost");
            const at = why ? null : await p.evaluate(() => {
              window.__posts = []; window.__clicks = [];
              const real = window.fetch;
              window.fetch = (u, o) => o?.method === "POST" && String(u).endsWith("/comments")
                ? (window.__posts.push(JSON.parse(o.body).text), Promise.resolve(new Response('{"error":"Held back by the check"}', { status: 500, headers: { "content-type": "application/json" } }))) : real(u, o);
              document.addEventListener("click", e => window.__clicks.push(e.target.closest("button")?.textContent.trim() ?? e.target.tagName), true);
              const btn = document.querySelector("#cm-reply").closest(".c-compose").querySelector(".btn");
              const mid = () => { const r = btn.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
              window.scrollBy({ top: mid().y - (innerHeight - 28), behavior: "instant" });
              return { ...mid(), high: innerHeight, focused: document.activeElement?.id };
            });
            if (at) await p.touchscreen.tap(at.x, at.y);
            why = why || await p.waitForFunction(() => window.__posts.length > 0, { timeout: 3000 }).then(() => "", () => "the tap didn't reach the Reply button");
            const tap = await p.evaluate(() => ({ posts: window.__posts, clicks: window.__clicks, hash: location.hash, text: document.querySelector("#cm-reply")?.value ?? null }));
            ok(!why && at.y > at.high - 56 && at.focused === "cm-reply" && tap.posts.length === 1 && tap.hash === "#article-e2e-api-archived" && tap.text === "A reply that must not be lost",
              `${label}: a tap on Reply where the tab bar comes back reaches the button, and the words stay`, why || JSON.stringify({ at, tap }));
            await p.evaluate(() => document.activeElement?.blur());
            const back = await barIs(p, true);
            const box = await p.evaluate(() => {
              const i = document.querySelector("#cm-reply")?.closest(".c-compose");
              i?.scrollIntoView({ block: "end", behavior: "instant" });
              return { box: i?.getBoundingClientRect().bottom ?? Infinity, bar: document.getElementById("tabBar").getBoundingClientRect().top };
            });
            ok(!why && !back && box.box <= box.bar + 1, `${label}: after, the tab bar is back, and the whole reply box scrolls clear of it`, why || back || JSON.stringify(box));
            await p.close();
          } catch (e) { ok(false, `${label}: the tab bar and the reply box`, String(e?.message ?? e).split("\n")[0]); } finally { await ctx.close().catch(() => {}); }
        }
      }
    }

    // Only a boil-water advisory pins to Home; one street's emergency shut-off stays on Notices
    // #114: each page holds back its first /api/stories request until the page has reached load, then lets it go, so the
    // stories always arrive after load and these reads can only pass by waiting for them. Interception has to be on before
    // the page loads, so these pages are set up by hand rather than with open(), as with the held weather below.
    {
      const openHeld = async hash => {
        const p = await browser.newPage();
        p.on("pageerror", e => errors.push(`${label} #${hash} (held stories): ${e.message}`));
        await p.setViewport({ width, height, isMobile: width < 500, hasTouch: width < 500 });
        await p.setBypassServiceWorker(true); // sw.js answers /api/stories itself, where the page's interception can't hold it
        await p.setRequestInterception(true);
        let loaded = false, held = null;
        p.on("request", r => {
          let path = "";
          try { path = new URL(r.url()).pathname; } catch { /* not a URL: let it through */ }
          if (path === "/api/stories" && !loaded && !held) { held = r; return; }
          r.continue().catch(() => {});
        });
        await p.goto(`${B}/#${hash}`, { waitUntil: "load" });
        loaded = true;
        await held?.continue().catch(() => {});
        return p;
      };
      const p = await openHeld("home");
      // The seeded wind warning comes first and folds the rest behind "+1 more": wait until the stories are in and the bar
      // is folded, then open it once (a second click would fold it again)
      await p.waitForFunction(() => document.getElementById("abars").innerText.includes("Wind warning in effect") && !!document.querySelector('#abarMore[aria-expanded="false"]'), { timeout: 10000 }).catch(() => {});
      await p.evaluate(() => document.querySelector('#abarMore[aria-expanded="false"]')?.click());
      await p.waitForFunction(() => !!document.querySelector('#abars [data-article="hw-e2e-boil"]'), { timeout: 10000 }).catch(() => {});
      const bars = await p.evaluate(() => document.getElementById("abars").innerText);
      ok(bars.includes("Boil Water Advisory"), `${label}: a boil-water advisory pins to Home`, bars);
      ok(!bars.includes("One Street"), `${label}: a one-street shut-off doesn't`);
      await p.close();
      const n = await openHeld("notices");
      await n.waitForFunction(() => !!document.querySelector('#nActive [data-article="hw-e2e-shutoff"]'), { timeout: 10000 }).catch(() => {});
      const notices = await n.evaluate(() => document.getElementById("notices").innerText);
      ok(notices.includes("One Street"), `${label}: the shut-off is on Notices`, notices);
      await n.close();
    }

    // The article page: what comes first, and what it says about itself
    {
      const read = async id => {
        const a = await open("article-" + id);
        await heading(a, id);
        const out = await a.evaluate(() => {
          const r = document.querySelector("#article article");
          const at = s => { const e = r.querySelector(s); return e ? Math.round(e.getBoundingClientRect().top + scrollY) : -1; };
          return { text: r.innerText, back: document.querySelector("#article .back").innerText, kicker: r.querySelector(".kicker").innerText, byline: r.querySelector(".byline").innerText, sub: r.querySelector(".body h2:not(.means-h)")?.innerText,
            todo: at(".todo"), body: at(".body"), facts: at(".facts"), means: at(".means-h"), wide: document.documentElement.scrollWidth > innerWidth, tel: r.querySelector('.facts a[href^="tel:"]')?.innerText };
        });
        await a.close();
        return out;
      };
      const n = await read("e2e-new");
      ok(n.todo > 0 && n.todo < n.body && n.body < n.facts, `${label}: a new article runs what to do, story, key details`, JSON.stringify(n));
      ok(n.sub === "A subheading" && !n.text.includes("## "), `${label}: a body line starting ## is a subheading`);
      ok(!n.byline.includes("Updated"), `${label}: a story that never changed doesn't say Updated`, n.byline);
      ok(/1 min read/.test(n.byline) && /the Province's release/.test(n.byline), `${label}: the byline gives read time and names the source`, n.byline);
      ok(n.kicker.toUpperCase().includes("PROVINCE"), `${label}: an article outside City Hall names its section`, n.kicker);
      ok(n.tel === "902-555-0100", `${label}: a phone number can be tapped`, n.tel);
      ok(!n.wide, `${label}: the story fits the width`);
      const o = await read("e2e-old");
      ok(o.todo === -1 && o.means > o.body && o.facts > o.means, `${label}: an older article keeps its points at the bottom`, JSON.stringify(o));
      const w = await read("hw-e2e-changed");
      ok(w.kicker.toUpperCase().startsWith("HALIFAX WATER"), `${label}: a notice names its real source`, w.kicker);
      ok(w.back.includes("Notices"), `${label}: a notice goes back to Notices`, w.back);
      ok(w.todo > 0 && w.todo < w.facts && w.facts < w.body, `${label}: a notice runs what to do, facts, story`, JSON.stringify(w));
      ok(w.byline.includes("Updated") && w.text.includes("The advisory was lifted"), `${label}: a changed notice says so, and why`, w.byline);
    }

    // Moving between pages without reloading
    const p = await open("home");
    await p.evaluate(() => { location.hash = "#article-e2e-notice"; });
    await p.waitForFunction(() => location.hash === "#article-e2e-notice" && document.querySelector("#article h1")?.innerText === "A notice about a road", { timeout: 10000 }).catch(() => {});
    ok(await heading(p, "A notice about a road") === "A notice about a road", `${label}: changing the address opens a story in place`);
    await p.evaluate(() => { location.hash = "#articles"; });
    await p.waitForFunction(() => [...document.querySelectorAll("main > section.view")].filter(s => !s.hidden).map(s => s.id).join(",") === "articles", { timeout: 10000 }).catch(() => {});
    ok(await view(p) === "articles", `${label}: and goes back to a list`);
    await p.close();

    // #62 T1, T2 and T3: one read-only Home page for its regions, its section heads and its one heading
    {
      const p = await open("home");
      await p.waitForSelector("#home .card[data-article]", { timeout: 5000 }).catch(() => {});

      // #62 T1: Home has its grid, its Developing, Latest and labelled "Right now" sections, and their heads
      {
        ok(await view(p) === "home", `${label}: Home shows the home view`);
        const has = await p.evaluate(() => ({
          grid: !!document.querySelector("#home .home-grid"),
          pins: !!document.querySelector("#home #pinsSec #pins"),
          feed: !!document.querySelector("#home #feedSec #feed"),
          rail: !!document.querySelector('#home section#homeRail[aria-labelledby="railH"]'),
          heads: ["railH", "pinsH", "feedH"].map(id => document.getElementById(id)?.textContent.trim() ?? ""),
        }));
        ok(has.grid, `${label}: Home has its grid`);
        ok(has.pins, `${label}: Home has a Developing section with a place for its cards`);
        ok(has.feed, `${label}: Home has a Latest section with a place for its feed`);
        ok(has.rail, `${label}: Home has a Right now section labelled by its head`);
        ok(has.heads[0] === "Right now", `${label}: the Right now section's head reads Right now`, has.heads[0]);
        ok(has.heads[1] === "Developing", `${label}: the Developing section's head reads Developing`, has.heads[1]);
        ok(has.heads[2] === "Latest", `${label}: the Latest section's head reads Latest`, has.heads[2]);
      }

      // #62 T3: Home has exactly one h1, there for screen readers and kept off-screen
      {
        const h1 = await p.evaluate(() => {
          const all = document.querySelectorAll("#home h1");
          const r = all[0]?.getBoundingClientRect();
          return { count: all.length, off: !!r && (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.width * r.height <= 1) };
        });
        ok(h1.count === 1, `${label}: Home has exactly one h1`, `found ${h1.count}`);
        ok(h1.off, `${label}: Home's h1 is kept off-screen, for screen readers`);
      }

      // #62 T2, filled by build 3: Home fills and shows its Developing pins, its Latest feed and its "Right now" rail
      await p.waitForSelector('#pins [data-article="e2e-developing"]', { timeout: 5000 }).catch(() => {});
      await p.waitForFunction(() => document.querySelectorAll("#railBody h3").length === 3, { timeout: 10000 }).catch(() => {});
      await p.waitForFunction(n => document.querySelectorAll("#feed .post").length === n, { timeout: 10000 }, LATEST_IDS.length).catch(() => {});
      const home = await p.evaluate(() => {
        const shown = id => { const el = document.getElementById(id); return !!el && el.hidden === false && el.getBoundingClientRect().height > 0; };
        const stamped = el => { const t = el.querySelector("time.stamp[datetime]"); return !!t && Number.isFinite(Date.parse(t.getAttribute("datetime"))); };
        const pins = document.getElementById("pins"), leads = [...document.querySelectorAll("#pins .card.lead")];
        const cards = [...document.querySelectorAll("#pins .card[data-article]")];
        const feed = [...document.getElementById("feed").children];
        const lcs = [...document.querySelectorAll("#feed .post")];
        const rail = document.getElementById("railBody");
        const wx = rail.querySelector('a.feed-row[href="https://weather.gc.ca/"][target="_blank"][rel="noopener"]');
        const notices = [...rail.querySelectorAll("a.feed-row[data-article]")];
        const more = rail.querySelector('a.more[href="#notices"][data-go="notices"]');
        return {
          pins: shown("pinsSec"), feed: shown("feedSec"), rail: shown("homeRail"),
          devGone: document.getElementById("devCards") === null,
          pinIds: cards.map(c => c.dataset.article).sort(),
          leads: leads.length, leadFirst: leads.length === 1 && leads[0] === pins.firstElementChild,
          count: document.getElementById("pinsCount").textContent,
          live: getComputedStyle(document.getElementById("pinsH"), "::after").content,
          pinCards: cards.length,
          pinFt: cards.every(c => { const s = c.querySelector(".ft > .ft-start"); return !!s && stamped(s) && !!s.querySelector(".pill"); }),
          pinViewers: cards.every(c => !!c.querySelector(".ft-start + .viewers")),
          feedKids: feed.length, feedCardsOnly: feed.every(el => el.matches("article.post")),
          feedRows: document.querySelectorAll("#feed .feed-row").length, feedCards: document.querySelectorAll("#feed .card").length,
          cardIds: lcs.map(c => c.querySelector(".post-text")?.dataset.article ?? ""),
          cardStamps: lcs.length > 0 && lcs.every(c => {
            const t = c.querySelector(".post-head > time.post-at[datetime]");
            return !!t && Number.isFinite(Date.parse(t.getAttribute("datetime"))) && /^(Published|Updated) \S/.test(t.textContent.trim());
          }),
          stampTexts: lcs.map(c => c.querySelector(".post-at")?.textContent.trim() ?? ""),
          cardPills: document.querySelectorAll("#feed .post .pill").length,
          // #199: the text, the comment button and Read more open the story, each with its own data-part; the heart carries
          // the same story id as data-like, never data-article; nothing else in the card opens a story. The card is labelled
          // by its text and has no overlay
          cardWiring: lcs.length > 0 && lcs.every(c => {
            const text = c.querySelector(":scope > button.post-text"), id = text?.dataset.article;
            const cm = c.querySelector(":scope > .post-acts > button.post-cmts"), more = c.querySelector(":scope > .post-acts > button.post-more");
            const arts = [...c.querySelectorAll("[data-article]")], likes = c.querySelectorAll(".post-acts .like[data-like]");
            return !!id && arts.length === 3 && arts.every(a => a.dataset.article === id) && text.dataset.part === "text" && cm?.dataset.part === "comments" && more?.dataset.part === "more"
              && more.textContent.trim() === "Read more" && c.getAttribute("aria-labelledby") === text.id && !!text.id
              && likes.length === 1 && likes[0].dataset.like === id && !likes[0].hasAttribute("data-article")
              && getComputedStyle(text, "::after").content === "none";
          }),
          // #199: Read more and the comment button are described by their post's text, so eight of them don't sound alike
          described: lcs.map(c => {
            const text = c.querySelector(".post-text"), desc = b => {
              const ids = (b?.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
              return ids.map(i => document.getElementById(i)?.textContent.trim() ?? "").join(" ");
            };
            return { text: text?.textContent.trim() ?? "", more: desc(c.querySelector(".post-more")), cmts: desc(c.querySelector(".post-cmts")), moreName: c.querySelector(".post-more")?.textContent.trim() ?? "" };
          }),
          stampFonts: lcs.map(c => { const t = c.querySelector(".post-at"); return t ? getComputedStyle(t).fontFamily : ""; }),
          bodyFont: getComputedStyle(document.body).fontFamily,
          firstTitle: document.querySelector("#feed .post-text")?.textContent.trim() ?? "",
          // #199: the text is body type at normal weight, about the size of body copy, never display
          textType: lcs.map(c => { const cs = getComputedStyle(c.querySelector(".post-text")); return { font: cs.fontFamily, weight: Number(cs.fontWeight), size: parseFloat(cs.fontSize) }; }),
          // #199: every post has its author's name and the AI label; e2e-long's author has a profile, the others show TalkHalifax
          authors: lcs.map(c => ({ id: c.querySelector(".post-text")?.dataset.article ?? "", name: c.querySelector(".post-name")?.textContent.trim() ?? "",
            ai: c.querySelector(".post-head .post-ai")?.textContent.trim() ?? "", user: c.querySelector("button.post-name")?.dataset.user ?? "",
            avUser: c.querySelector(".post-av")?.dataset.user ?? "", links: c.querySelectorAll("[data-user]").length })),
          // #199: the comment button names its count and what it does
          cmLabels: lcs.map(c => c.querySelector(".post-cmts")?.getAttribute("aria-label") ?? ""),
          // #199: every control in a post taps at 44px tall at least
          taps: lcs.flatMap(c => [...c.querySelectorAll("button")].map(b => ({ cls: b.className, h: Math.round(b.getBoundingClientRect().height) }))).filter(t => t.h < 44),
          railHeads: JSON.stringify([...rail.querySelectorAll("h3")].map(h => h.textContent.trim())),
          wx: !!wx, wxText: wx?.textContent ?? "", wxAbout: wx?.getAttribute("aria-label") ?? "",
          railText: rail.textContent,
          bars: document.getElementById("abars").innerText,
          noticeIds: notices.map(a => a.dataset.article), noticeHref: notices[0]?.getAttribute("href") ?? "",
          more: !!more, moreText: more?.textContent.trim() ?? "",
        };
      });
      ok(home.pins, `${label}: the Developing section shows once Home fills it`);
      ok(home.feed, `${label}: the Latest section shows once Home fills it`);
      ok(home.devGone, `${label}: #devCards is gone from Home`);
      ok(JSON.stringify(home.pinIds) === JSON.stringify(["e2e-developing", "e2e-new", "e2e-old"]), `${label}: Developing pins the three developing stories`, home.pinIds.join(", "));
      ok(home.leads === 1 && home.leadFirst, `${label}: exactly one pin is the lead, and it comes first`, `${home.leads} lead`);
      ok(home.count === "3", `${label}: the Developing head counts 3`, home.count);
      ok(home.live === '"LIVE"', `${label}: the Developing head says LIVE`, home.live);
      ok(home.pinCards >= 1 && home.pinFt, `${label}: every pin has a timestamp and a message count`, `${home.pinCards} pins`);
      ok(home.pinCards >= 1 && home.pinViewers, `${label}: every pin has a viewer count`, `${home.pinCards} pins`);
      ok(home.feedKids >= 1 && home.feedCardsOnly && home.feedRows === 0 && home.feedCards === 0, `${label}: Latest is post cards only, no feed rows or cards`, `${home.feedKids} children, ${home.feedRows} rows, ${home.feedCards} cards`);
      // #191: settled articles only; its order by change, its limit of 8 and an Updated stamp are checked on stubbed stories below
      ok(JSON.stringify(home.cardIds) === JSON.stringify(LATEST_IDS), `${label}: Latest is the settled articles only, newest change first: no notices, drafts or developing stories`, home.cardIds.join(", "));
      ok(home.cardStamps, `${label}: each post's head reads Published or Updated, with a timestamp`, home.stampTexts.join(" | "));
      ok(home.cardWiring, `${label}: each post opens its story from its text, its comment button and Read more, with a heart for its story, and is labelled by its text`, `${home.cardIds.length} cards`);
      ok(home.cardIds.length >= 1 && home.cardPills === 0, `${label}: no post card has a pill`, `${home.cardPills} pills`);
      ok(home.stampFonts.length > 0 && home.stampFonts.every(f => f === home.bodyFont && !/JetBrains Mono|monospace/i.test(f)), `${label}: a post's time is in the body font, not mono`, [...new Set(home.stampFonts)].join(" | ") || "no stamps");
      ok(home.firstTitle === "A story that has settled", `${label}: the first post is the settled story`, home.firstTitle);
      ok(home.textType.length === LATEST_IDS.length && home.textType.every(t => t.font === home.bodyFont && t.weight === 400 && t.size >= 15 && t.size <= 16), `${label}: a post's text is body type, normal weight, 15 to 16px`, JSON.stringify(home.textType));
      {
        const want = { "e2e-article": ["TalkHalifax", ""], "e2e-api-archived": ["TalkHalifax", ""], "e2e-long": ["Tessa Writer", "u_e2e_writer"] };
        const good = home.authors.length === LATEST_IDS.length && home.authors.every(a => want[a.id] && a.name === want[a.id][0] && a.ai === "AI"
          && a.user === want[a.id][1] && a.avUser === want[a.id][1] && a.links === (want[a.id][1] ? 2 : 0));
        ok(good, `${label}: each post has its author's name and the AI label, with a profile link only for an author who has one`, JSON.stringify(home.authors));
      }
      ok(home.cmLabels.length === LATEST_IDS.length && home.cmLabels.every(l => /^\d+ comments?\. Open the comments$/.test(l)), `${label}: each comment button says its count and that it opens the comments`, home.cmLabels.join(" | "));
      ok(home.described.length === LATEST_IDS.length && home.described.every(d => d.text && d.more === d.text && d.cmts === d.text && d.moreName === "Read more"), `${label}: each post's Read more and comment button are described by its text, and Read more still reads Read more`, JSON.stringify(home.described));
      ok(home.cardIds.length === LATEST_IDS.length && home.taps.length === 0, `${label}: every control in a post card taps at 44px`, JSON.stringify(home.taps));
      // #191: Right now shows at every width, so its contents are checked at both
      ok(home.railHeads === JSON.stringify(["Weather", "Weather watches and statements", "Notices"]), `${label}: the Right now heads are Weather, watches and statements, then Notices`, home.railHeads);
      ok(home.wx && home.wxText.includes("15°C") && home.wxText.includes("Sunny") && home.wxAbout.includes("feels like 15°C"), `${label}: Right now's weather row links to Environment Canada`, `${home.wxText.trim()} | ${home.wxAbout}`);
      ok(home.railText.includes("Rainfall watch in effect") && !home.railText.includes("Wind warning in effect"), `${label}: Right now lists the weather watch, not the warning`);
      ok(home.bars.includes("Wind warning in effect"), `${label}: the weather warning is in the alert bar`, home.bars);
      ok(home.more && home.moreText === "All notices", `${label}: Right now links to All notices`, home.moreText);

      // #62 T3: on desktop no heading shows above Home's Developing section. #191: on a phone only Right now's do (its Weather
      // head is off the screen there, for screen readers)
      {
        const above = await p.evaluate(() => {
          const top = document.getElementById("pinsSec").getBoundingClientRect().top;
          return [...document.querySelectorAll("#home :is(h1,h2,h3,h4,h5,h6)")].filter(h => {
            const r = h.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.bottom <= top;
          }).map(h => h.textContent.trim());
        });
        ok(JSON.stringify(above) === JSON.stringify(width < 1024 ? ["Right now", "Weather watches and statements", "Notices"] : []), `${label}: ${width < 1024 ? "only Right now's headings show" : "no heading shows"} above Home's Developing section`, above.join(" | "));
      }

      {
        const railBox = await p.evaluate(() => {
          const el = document.getElementById("homeRail");
          return { shown: !!el && el.hidden === false && el.getBoundingClientRect().height > 0,
            moreH: Math.round(document.querySelector("#railBody a.more")?.getBoundingClientRect().height ?? 0) };
        });
        ok(railBox.shown, `${label}: Right now shows once Home fills it`);
        // All notices is a finger-sized target: 44px tall at least
        ok(railBox.moreH >= 44, `${label}: All notices is a 44px tap target`, `${railBox.moreH}px`);
      }

      // The alert bar folds the boil-water advisory behind the wind warning; opening it shows the advisory
      await p.evaluate(() => document.getElementById("abarMore")?.click());
      ok((await p.evaluate(() => document.getElementById("abars").innerText)).includes("Boil Water Advisory"), `${label}: the alert bar still shows the boil-water advisory`);
      // #64: the rail never repeats the alert bar. With the bar opened every notice it holds is in #abars; the rail shows the
      // seeded notices the bar doesn't hold (their order isn't fixed: the seed gives them one time), each linking to its story
      await p.waitForFunction(() => !!document.querySelector('#abars [data-article="hw-e2e-boil"]'), { timeout: 5000 }).catch(() => {});
      const noRepeat = await p.evaluate(() => {
        const rows = [...document.querySelectorAll("#railBody a.feed-row[data-article]")];
        return { ids: rows.map(a => a.dataset.article), hrefs: rows.every(a => a.getAttribute("href") === `#article-${a.dataset.article}`),
          bar: [...document.querySelectorAll("#abars [data-article]")].map(a => a.dataset.article) };
      });
      ok(JSON.stringify([...noRepeat.ids].sort()) === JSON.stringify(["e2e-notice", "hw-e2e-changed", "hw-e2e-shutoff"]) && noRepeat.hrefs, `${label}: Right now shows the notices the alert bar doesn't hold`, noRepeat.ids.join(", "));
      ok(noRepeat.bar.includes("hw-e2e-boil") && noRepeat.ids.length > 0 && noRepeat.ids.every(id => !noRepeat.bar.includes(id)), `${label}: no notice in Right now is also in the alert bar`, `Right now ${noRepeat.ids.join(", ")}; bar ${noRepeat.bar.join(", ")}`);
      // Notices are out of Latest, urgent ones included: the boil-water advisory is in the bar, not in Latest
      // (Latest is checked as filled, so the advisory's absence isn't an empty feed's)
      const both = await p.evaluate(() => ({ bar: !!document.querySelector('#abars [data-article="hw-e2e-boil"]'), feed: !!document.querySelector('#feed [data-article="hw-e2e-boil"]'), cards: document.querySelectorAll("#feed .post").length }));
      ok(both.bar && !both.feed && both.cards === LATEST_IDS.length, `${label}: an urgent notice is in the alert bar but not in Latest`, JSON.stringify(both));

      // A Latest card opens its story, the way readers get there
      {
        const f = await open("home");
        await f.waitForSelector('#feed [data-article="e2e-article"]', { timeout: 5000 }).catch(() => {});
        const row = await f.$('#feed [data-article="e2e-article"]');
        if (row) {
          await row.evaluate(r => r.scrollIntoView({ block: "center" }));
          await row.click();
          await f.waitForFunction(() => location.hash === "#article-e2e-article" && document.querySelector("#article h1")?.innerText === "A story that has settled", { timeout: 10000 }).catch(() => {});
        }
        const hash = await f.evaluate(() => location.hash);
        ok(hash === "#article-e2e-article" && await heading(f, "A story that has settled") === "A story that has settled" && await view(f) === "article", `${label}: clicking a post's text opens its story`, `${hash} ${await view(f)}`);
        await f.close();
      }

      // #199: a post's text and Read more open the story at its top; its comment button opens it with Comments in view and
      // focused (the heading, never the text box); its author's avatar and name open the profile. Each from a fresh Home,
      // scrolled to the post first, so landing at the top is a real move
      {
        const API = "e2e-api-archived", API_HEAD = "An API story that has settled";
        // Clicks sel on Home, then waits for the story, and for its comments to have loaded or failed
        const openFrom = async sel => {
          const f = await open("home");
          await f.waitForFunction(n => document.querySelectorAll("#feed .post").length === n, { timeout: 10000 }, LATEST_IDS.length).catch(() => {});
          const why = (await tryClick(f, sel)) || await f.waitForFunction(h => location.hash === "#article-" + h && !!document.getElementById("cmList") && !document.querySelector("#cmList")?.textContent.includes("Loading comments"), { timeout: 10000 }, API).then(() => "", () => "the story and its comments didn't load");
          return { f, why };
        };
        const where = f => f.evaluate(() => {
          const h = document.getElementById("cmH"), r = h?.getBoundingClientRect(), hdr = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
          return { y: scrollY, focus: document.activeElement?.id || document.activeElement?.tagName || "", inView: !!r && r.top >= hdr - 1 && r.bottom <= innerHeight };
        });
        for (const [part, sel] of [["text", `#feed .post-text[data-article="${API}"]`], ["Read more", `#feed .post-more[data-article="${API}"]`]]) {
          const { f, why } = await openFrom(sel);
          // A short settle, not a wait for data: the comments have loaded, so anything that would move the page has run
          if (!why) await wait(300);
          const at = why ? null : await where(f);
          ok(!why && at.y === 0 && at.focus !== "cmH" && await heading(f, API_HEAD) === API_HEAD, `${label}: a post's ${part} opens its story at the top`, why || JSON.stringify(at));
          await f.close();
        }
        {
          const { f, why } = await openFrom(`#feed .post-cmts[data-article="${API}"]`);
          if (!why) await f.waitForFunction(() => document.activeElement?.id === "cmH", { timeout: 5000 }).catch(() => {});
          const at = why ? null : await where(f);
          ok(!why && at.focus === "cmH" && at.inView, `${label}: a post's comment button opens its story with Comments in view and focused, not the text box`, why || JSON.stringify(at));
          // Then the story opened any other way starts at the top again
          await f.evaluate(() => { location.hash = "#home"; });
          await f.waitForFunction(() => document.getElementById("home")?.hidden === false, { timeout: 5000 }).catch(() => {});
          const back = (await tryClick(f, `#feed .post-more[data-article="${API}"]`))
            || await f.waitForFunction(h => location.hash === "#article-" + h && !!document.getElementById("cmList") && !document.querySelector("#cmList")?.textContent.includes("Loading comments"), { timeout: 10000 }, API).then(() => "", () => "it didn't open again");
          if (!back) await wait(300);
          const again = back ? null : await where(f);
          ok(!back && again.y === 0 && again.focus !== "cmH", `${label}: after the comment button, Read more opens the story at the top again`, back || JSON.stringify(again));
          await f.close();
        }
        for (const [part, sel] of [["name", '#feed button.post-name[data-user="u_e2e_writer"]'], ["avatar", '#feed .post-av[data-user="u_e2e_writer"]']]) {
          const f = await open("home");
          const why = (await tryClick(f, sel)) || await f.waitForFunction(() => location.hash === "#user-u_e2e_writer" && document.getElementById("user")?.hidden === false, { timeout: 10000 }).then(() => "", () => "the profile didn't open");
          ok(!why, `${label}: a post's author ${part} opens the author's profile`, why || await f.evaluate(() => location.hash));
          await f.close();
        }
      }

      // #191: a notice row in Right now opens the notice, the same way (Latest has no notices any more)
      {
        const f = await open("home");
        const why = await tryClick(f, '#railBody [data-article="e2e-notice"]');
        if (!why) await f.waitForFunction(() => location.hash === "#article-e2e-notice" && document.querySelector("#article h1")?.innerText === "A notice about a road", { timeout: 10000 }).catch(() => {});
        const hash = await f.evaluate(() => location.hash);
        const h = await heading(f, "A notice about a road"), got = await view(f);
        ok(!why && hash === "#article-e2e-notice" && h === "A notice about a road" && got === "article", `${label}: clicking a notice in Right now opens the notice`, why || `${hash} ${got} ${h}`);
        await f.close();
      }

      // No notice reaches Latest (a filled Latest, so it can't pass on an empty feed), and each is still listed on Notices
      // (each must be found there, so it can't pass on an empty page)
      {
        const f = await open("home");
        await f.waitForFunction(n => document.querySelectorAll("#feed .post").length === n, { timeout: 10000 }, LATEST_IDS.length).catch(() => {});
        const feed = await f.evaluate(ids => ({ cards: document.querySelectorAll("#feed .post").length, found: ids.filter(id => !!document.querySelector(`#feed [data-article="${id}"]`)) }), NOTICE_IDS);
        await f.close();
        const n = await open("notices");
        await n.waitForFunction(ids => ids.every(id => !!document.querySelector(`#notices [data-article="${id}"]`)), { timeout: 10000 }, NOTICE_IDS).catch(() => {});
        const missing = await n.evaluate(ids => ids.filter(id => !document.querySelector(`#notices [data-article="${id}"]`)), NOTICE_IDS);
        await n.close();
        ok(feed.cards === LATEST_IDS.length && !feed.found.length && !missing.length, `${label}: notices never appear in Latest, and are all on Notices`, `${feed.cards} Latest cards; in Latest: ${feed.found.join(", ") || "none"}; missing from Notices: ${missing.join(", ") || "none"}`);
      }

      // #137: a superseded notice is still on Notices, under Earlier
      {
        const n = await open("notices");
        await n.waitForSelector('#nEarlier [data-article="e2e-notice-superseded"]', { timeout: 10000 }).catch(() => {});
        const got = await n.evaluate(() => ({ earlier: !!document.querySelector('#nEarlier [data-article="e2e-notice-superseded"]'), anywhere: !!document.querySelector('#notices [data-article="e2e-notice-superseded"]') }));
        ok(got.earlier && got.anywhere, `${label}: a superseded notice is still on Notices, under Earlier`, JSON.stringify(got));
        await n.close();
      }

      // All notices, at the foot of Right now, opens Notices. A click that can't happen is this check's FAIL, never an error
      // that stops the run
      {
        const n = await open("home");
        await n.waitForSelector("#railBody a.more", { timeout: 5000 }).catch(() => {});
        const why = await tryClick(n, "#railBody a.more");
        if (!why) await n.waitForFunction(() => [...document.querySelectorAll("main > section.view")].filter(s => !s.hidden).map(s => s.id).join(",") === "notices", { timeout: 5000 }).catch(() => {});
        const got = await view(n);
        ok(!why && got === "notices", `${label}: All notices opens Notices`, why || got);
        await n.close();
      }

      await p.close();
    }

    // #215: a retired notice (stage archived) is never current, even hours old with an urgent headline: under Earlier,
    // quiet, with its label, and not in the counts, the alert bar, Right now or the urgent mark
    {
      const n = await open("notices");
      await n.waitForSelector('#nEarlier [data-article="e2e-notice-retired"]', { timeout: 10000 }).catch(() => {});
      await n.waitForFunction(() => document.getElementById("tabNotices")?.getAttribute("aria-label") === "Notices, 2 urgent", { timeout: 10000 }).catch(() => {});
      const got = await n.evaluate(() => {
        const c = document.querySelector('#nEarlier [data-article="e2e-notice-retired"]');
        const count = t => document.querySelector(`#nFilters [data-nf="${t}"] .c`)?.textContent ?? "";
        return { cls: c?.className ?? "missing", label: c?.querySelector(".st")?.textContent ?? "", current: !!document.querySelector('#nActive [data-article="e2e-notice-retired"]'),
          all: count("All"), cards: document.querySelectorAll("#nActive .ncard").length, emergency: count("Emergency"), more: document.getElementById("nMore")?.hidden, tab: document.getElementById("tabNotices").getAttribute("aria-label") };
      });
      ok(got.cls === "ncard resolved" && got.label === "No longer updated" && !got.current, `${label}: a retired notice is under Earlier, quiet, labelled No longer updated`, JSON.stringify(got));
      ok(got.cards > 0 && got.all === String(got.cards) && got.emergency === "" && got.tab === "Notices, 2 urgent", `${label}: a retired notice isn't in the type counts or the urgent mark`, JSON.stringify(got));
      ok(got.more === true, `${label}: with 24 or fewer under Earlier there's no Show more`, String(got.more));
      await n.close();

      const h = await open("home");
      await h.waitForFunction(() => !!document.querySelector('#abarMore[aria-expanded="false"]') && !!document.querySelector("#railBody a.feed-row[data-article]"), { timeout: 10000 }).catch(() => {});
      await h.evaluate(() => document.querySelector('#abarMore[aria-expanded="false"]')?.click());
      await h.waitForSelector('#abars [data-article="hw-e2e-boil"]', { timeout: 10000 }).catch(() => {});
      const on = await h.evaluate(() => ({ bar: [...document.querySelectorAll("#abars [data-article]")].map(a => a.dataset.article), rail: [...document.querySelectorAll("#railBody [data-article]")].map(a => a.dataset.article) }));
      ok(on.bar.includes("hw-e2e-boil") && on.rail.length > 0 && ![...on.bar, ...on.rail].includes("e2e-notice-retired"), `${label}: a retired notice is in neither the alert bar nor Right now`, JSON.stringify(on));
      await h.close();
    }

    // #215: a retired notice's own page. Each opens from Notices, once the stories are in, so a replaced one knows its newer one
    {
      const LINE = "We've stopped updating this notice. Check the original for the latest.";
      const read = async (id, headline) => {
        const n = await open("notices");
        await n.waitForSelector(`#notices [data-article="${id}"]`, { timeout: 10000 }).catch(() => {});
        await n.evaluate(x => { location.hash = `#article-${x}`; }, id);
        const h = await heading(n, headline);
        const got = await n.evaluate(() => {
          const banners = [...document.querySelectorAll("#article .updated-banner")], a = banners[0]?.querySelector("a");
          return { kicker: document.querySelector("#article .kicker")?.textContent ?? "", lines: banners.map(b => b.textContent.trim()), newer: document.querySelector("#article .banner")?.dataset.article ?? "",
            link: a ? [a.textContent, a.getAttribute("href"), a.target, a.rel].join(" ") : "", stage: !!document.getElementById("stageBtn") };
        });
        await n.close();
        return { ...got, opened: h === headline };
      };
      const retired = await read("e2e-notice-retired", "House fire on one street");
      ok(retired.opened && retired.kicker.endsWith("No longer updated") && JSON.stringify(retired.lines) === JSON.stringify([LINE]) && retired.link === "the original https://www.halifax.ca/ _blank noopener",
        `${label}: a retired notice says we've stopped updating it, links to its original and offers no Latest update`, JSON.stringify(retired));
      const over = await read("e2e-notice-over", "A notice about a closed trail");
      ok(over.opened && over.kicker.endsWith("Ended") && over.lines.length === 1 && over.lines[0].startsWith("Latest update") && over.lines[0].includes("The trail is open"), `${label}: one whose label says how it ended keeps its last update, without the line`, JSON.stringify(over));
      const replaced = await read("e2e-notice-superseded", "A notice that was replaced");
      ok(replaced.opened && replaced.newer === "e2e-notice" && !replaced.lines.length, `${label}: a replaced one points to the newer notice, without the line`, JSON.stringify(replaced));
      const orphan = await read("e2e-notice-orphan", "A notice with a hidden replacement");
      ok(orphan.opened && orphan.newer === "" && JSON.stringify(orphan.lines) === JSON.stringify([LINE]), `${label}: one whose replacement readers can't open sends them to the original`, JSON.stringify(orphan));
      const current = await read("e2e-notice", "A notice about a road");
      ok(current.opened && !current.lines.length, `${label}: a current notice has no such line`, JSON.stringify(current));
      ok(![retired, over, replaced, current].some(x => x.stage), `${label}: a reader has no stage button on a notice`);
    }

    // #215: a moderator makes a retired notice current again, then stops updating it, with the page and the lists following.
    // Real taps on the real endpoint, in a context of its own; it ends archived, as the seed had it, whatever happens.
    {
      const ctx = await browser.createBrowserContext(), ID = "e2e-notice-retired", OLD = "e2e-notice-old";
      try {
        await ctx.setCookie({ name: "th_session", value: "s_e2e_mod", domain: new URL(B).hostname, path: "/" });
        const m = await ctx.newPage();
        m.on("pageerror", e => errors.push(`${label} (notice stage): ${e.message}`));
        await m.setViewport({ width, height, isMobile: width < 500, hasTouch: width < 500 });
        await m.goto(`${B}/#notices`, { waitUntil: "load" });
        let why = await m.waitForFunction(() => document.getElementById("meBtn")?.getAttribute("aria-label") === "Your profile (E2E Moderator)", { timeout: 10000 }).then(() => "", () => "not signed in");
        const button = async (id, text) => {
          await m.evaluate(x => { location.hash = `#article-${x}`; }, id);
          return m.waitForFunction((x, t) => location.hash === `#article-${x}` && document.getElementById("stageBtn")?.textContent === t, { timeout: 10000 }, id, text).then(() => "", () => `no "${text}" button on ${id}`);
        };
        const becomes = text => m.waitForFunction(t => document.getElementById("stageBtn")?.textContent === t, { timeout: 10000 }, text).then(() => "", () => `the button never became "${text}"`);
        const listed = async box => {
          await m.evaluate(() => { location.hash = "#notices"; });
          return m.waitForSelector(`#${box} [data-article="${ID}"]`, { timeout: 5000 }).then(() => "", () => `not in #${box}`);
        };
        const page = () => m.evaluate(() => ({ kicker: document.querySelector("#article .kicker")?.textContent ?? "", stopped: document.querySelector("#article").textContent.includes("We've stopped updating this notice") }));
        why = why || await button(ID, "Make current again") || await tryClick(m, "#stageBtn") || await becomes("Stop updating (moves to Earlier)");
        let at = await page();
        why = why || await listed("nActive");
        ok(!why && at.kicker.endsWith("Ongoing") && !at.stopped, `${label}: a moderator makes a retired notice current again, and it moves to the current list`, why || JSON.stringify(at));
        why = why || await button(ID, "Stop updating (moves to Earlier)") || await tryClick(m, "#stageBtn") || await becomes("Make current again");
        at = await page();
        why = why || await listed("nEarlier");
        ok(!why && at.kicker.endsWith("No longer updated") && at.stopped, `${label}: a moderator stops updating a notice, and it moves to Earlier`, why || JSON.stringify(at));
        // One published ten days ago is current everywhere once reopened, still dated and sorted by when it was published
        why = await button(OLD, "Make current again") || await tryClick(m, "#stageBtn") || await becomes("Stop updating (moves to Earlier)");
        await m.evaluate(() => { location.hash = "#notices"; });
        why = why || await m.waitForSelector(`#nActive [data-article="${OLD}"]`, { timeout: 5000 }).then(() => "", () => "not in the current list");
        const card = await m.evaluate((id, at) => ({
          cls: document.querySelector(`#nActive [data-article="${id}"]`)?.className ?? "missing", date: document.querySelector(`#nActive [data-article="${id}"] .ft span`)?.textContent ?? "",
          want: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Halifax", month: "short", day: "numeric" }).format(new Date(at)), tab: document.getElementById("tabNotices").getAttribute("aria-label"),
          urgent: [...document.querySelectorAll("#nActive .ncard.urgent[data-article]")].map(c => c.dataset.article),
        }), OLD, hoursBefore(240));
        await m.evaluate(() => { location.hash = "#home"; });
        await m.waitForSelector("#abarMore", { timeout: 5000 }).catch(() => {});
        await m.evaluate(() => document.querySelector('#abarMore[aria-expanded="false"]')?.click());
        why = why || await m.waitForSelector(`#abars [data-article="${OLD}"]`, { timeout: 5000 }).then(() => "", () => "not in the alert bar");
        ok(!why && card.cls === "ncard urgent" && card.date.startsWith(card.want + ",") && card.urgent.at(-1) === OLD && card.tab === "Notices, 3 urgent", `${label}: a notice published over a week ago is current everywhere once made current again, with its own date and place`, why || JSON.stringify(card));
        // Ones that ended or were replaced can't become current, so they have no button
        const offered = [];
        for (const [id, headline] of [["e2e-notice-over", "A notice about a closed trail"], ["e2e-notice-superseded", "A notice that was replaced"]]) {
          await m.evaluate(x => { location.hash = `#article-${x}`; }, id);
          if (await heading(m, headline) !== headline || await m.$("#stageBtn")) offered.push(id);
        }
        ok(!offered.length, `${label}: a notice that ended or was replaced isn't offered Make current again`, offered.join(", "));
        why = await button("e2e-article", "Move back to Developing") || await button("e2e-developing", "Move to Articles (closes and clears the chat)");
        ok(!why, `${label}: an article's stage button reads as it did`, why);
        await m.close();
      } catch (e) { ok(false, `${label}: the stage button on a notice`, String(e?.message ?? e).split("\n")[0]); } finally {
        for (const id of [ID, OLD]) await fetch(`${B}/api/stories/${id}/stage`, { method: "POST", headers: { cookie: "th_session=s_e2e_mod", origin: B, "content-type": "application/json" }, body: '{"stage":"archived"}' }).catch(() => {});
        await ctx.close().catch(() => {});
      }
    }

    // #215: Earlier shows 24, then 24 more each time, by keyboard and by tap: focus goes to the first new card, the page
    // stays where it is, and choosing a type starts again. The stories are stubbed: 60 retired notices, half about roads.
    {
      const n = await browser.newPage();
      n.on("pageerror", e => errors.push(`${label} #notices (a long Earlier): ${e.message}`));
      await n.setViewport({ width, height, isMobile: width < 500, hasTouch: width < 500 });
      await n.setBypassServiceWorker(true);
      await n.setRequestInterception(true);
      const stories = [...Array(60)].map((_, i) => ({ id: `r${i}`, kind: "notice", stage: "archived", section: "City Hall", area: "Halifax", headline: i % 2 ? `Road work ${i}` : `Office hours ${i}`, dek: "A dek", statusLabel: "No longer updated", supersededBy: null, publishedAt: hoursBefore(i + 1) }));
      n.on("request", r => {
        let path = "";
        try { path = new URL(r.url()).pathname; } catch { /* not a URL: let it through */ }
        if (path === "/api/stories") return r.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ stories }) }).catch(() => {});
        r.continue().catch(() => {});
      });
      await n.goto(`${B}/#notices`, { waitUntil: "load" });
      const cards = want => n.waitForFunction(w => document.querySelectorAll("#nEarlier .ncard").length === w, { timeout: 10000 }, want).then(() => "", () => `never ${want} cards`);
      const state = () => n.evaluate(() => { const b = document.getElementById("nMore"), r = b.getBoundingClientRect(); return { cards: document.querySelectorAll("#nEarlier .ncard").length, more: !b.hidden, text: b.textContent, h: r.height, w: r.width, focus: document.activeElement?.dataset.article ?? "", y: Math.round(scrollY) }; });
      // The button this far from the top of the screen; returns where the page then is
      const place = top => n.evaluate(t => { window.scrollBy({ top: document.getElementById("nMore").getBoundingClientRect().top - t, behavior: "instant" }); return Math.round(scrollY); }, top);
      // The two seeded weather alerts come from their own request and sit above Earlier. Arriving between two reads they add
      // 166px on a phone, and the browser moves scrollY by as much to hold the page still, so wait for them (and the fonts)
      const settled = () => n.waitForFunction(() => document.querySelectorAll("#nActive .ncard").length === 2 && document.fonts.status === "loaded", { timeout: 10000 }).then(() => "", () => "the weather alerts or fonts never came");
      // Where a card is on the screen: what a reader would see move
      const cardAt = id => n.evaluate(x => Math.round(document.querySelector(`#nEarlier [data-article="${x}"]`)?.getBoundingClientRect().top ?? NaN), id);
      let why = await cards(24) || await settled(), s = await state();
      ok(!why && s.more && s.text === "Show more" && s.h >= 44 && s.w >= 44, `${label}: Earlier shows 24 and a 44px Show more`, why || JSON.stringify(s));
      let y = await place(400), was = await cardAt("r23");
      await n.focus("#nMore");
      await n.keyboard.press("Enter");
      why = why || await cards(48); s = await state();
      let is = await cardAt("r23");
      ok(!why && s.more && s.focus === "r24" && s.y === y && is === was, `${label}: Show more by keyboard adds 24, focuses the first new one and doesn't move the page`, why || `${JSON.stringify(s)}, was at ${y}; r23 on screen at ${is}, was ${was}`);
      // With only the button and the footer on screen, where a browser keeping its place would follow the button down
      y = await place(100); was = await cardAt("r47");
      why = why || await n.click("#nMore").then(() => "", e => String(e?.message ?? e).split("\n")[0]) || await cards(60); s = await state();
      is = await cardAt("r47");
      ok(!why && !s.more && s.focus === "r48" && s.y === y && is === was, `${label}: a tap shows the rest, the button goes, and the page doesn't move`, why || `${JSON.stringify(s)}, was at ${y}; r47 on screen at ${is}, was ${was}`);
      const choose = t => n.evaluate(x => document.querySelector(`#nFilters [data-nf="${x}"]`).click(), t);
      await choose("Roads"); s = await state();
      await choose("All"); const back = await state();
      ok(s.cards === 24 && s.more && back.cards === 24 && back.more, `${label}: choosing a type starts Earlier at 24 again`, JSON.stringify({ roads: s, all: back }));
      await n.close();
    }

    // #141, #191: Home has no tabs at any width, and "Right now" shows at every width, beside the main column from 1024px up
    {
      const p = await open("home");
      await p.waitForSelector("#home .card[data-article]", { timeout: 5000 }).catch(() => {});
      await checkNoTabs(p, label, width);
      await p.close();
    }

    // Home rule 2: offline, the viewer counts read "last seen" and Home keeps its rail and its feed; back online they're live again
    {
      const p = await open("home");
      await p.waitForSelector('#pins [data-article="e2e-developing"]', { timeout: 5000 }).catch(() => {});
      await p.setOfflineMode(true);
      await p.evaluate(() => window.dispatchEvent(new Event("offline")));
      await p.waitForFunction(() => { const v = [...document.querySelectorAll("#pins .viewers")]; return v.length > 0 && v.every(e => e.textContent.includes("last seen")); }, { timeout: 5000 }).catch(() => {});
      const off = await p.evaluate(() => ({
        viewers: [...document.querySelectorAll("#pins .viewers")].map(v => v.textContent.trim()),
        rail: document.getElementById("homeRail").hidden === false,
        cards: document.querySelectorAll("#feed .post").length,
      }));
      ok(off.viewers.length >= 1 && off.viewers.every(t => t.includes("last seen")), `${label}: offline, every viewer count reads last seen`, off.viewers.join(" | "));
      ok(off.rail && off.cards === LATEST_IDS.length, `${label}: offline, Home keeps Right now and its Latest cards`, `Right now ${off.rail ? "shown" : "hidden"}, ${off.cards} cards`);
      await p.setOfflineMode(false);
      await p.evaluate(() => window.dispatchEvent(new Event("online")));
      await p.waitForFunction(() => ![...document.querySelectorAll("#pins .viewers")].some(e => e.textContent.includes("last seen")), { timeout: 5000 }).catch(() => {});
      const on = await p.evaluate(() => [...document.querySelectorAll("#pins .viewers")].map(v => v.textContent.trim()));
      ok(on.length >= 1 && !on.some(t => t.includes("last seen")), `${label}: back online, the viewer counts are live again`, on.join(" | "));
      await p.close();
    }

    // #130, #199: every post card is the same height, whether its text takes one line (e2e-article) or more (e2e-long,
    // clamped), at 1280 and 375
    {
      const p = await open("home");
      await p.waitForFunction(n => document.querySelectorAll("#feed .post").length === n, { timeout: 10000 }, LATEST_IDS.length).catch(() => {});
      await p.evaluate(() => document.fonts.ready.then(() => true));
      const h = await latestHeights(p);
      ok(sameHeights(h), `${label}: every post card is the same height, short and long texts alike`, heightsText(h));
      await p.close();
    }

    // #130: signed out, a Latest heart shows the sign-in note and calls no API, and never opens the story
    {
      const p = await open("home");
      await p.waitForFunction(n => document.querySelectorAll("#feed .post").length === n, { timeout: 10000 }, LATEST_IDS.length).catch(() => {});
      // Until /api/me has answered, the app doesn't know it's signed out and a tap sends the like (the 401 shows the note).
      // loadMe sets S.me and then calls renderMeButton, which turns #meBtn from index.html's "Your profile" to "Sign in"
      // when no one is signed in: so "Sign in" means S.me is settled as signed out, and the tap must send nothing.
      const known = await p.waitForFunction(() => !!document.querySelector('#meBtn[aria-label="Sign in"]'), { timeout: 10000 })
        .then(() => "", () => "the page never settled as signed out (#meBtn didn't read Sign in)");
      const likeCalls = [];
      p.on("request", r => { try { if (/\/like$/.test(new URL(r.url()).pathname)) likeCalls.push(`${r.method()} ${r.url()}`); } catch { /* not a URL */ } });
      const why = known || await tryClick(p, '#feed .like[data-like="e2e-article"]');
      if (!why) await p.waitForFunction(() => (document.querySelector("body > .page-note")?.textContent.trim() ?? "") !== "", { timeout: 5000 }).catch(() => {});
      // A deliberate pause, not a wait for data: it gives a like request time to go out, so none being seen proves none was sent
      await wait(300);
      const note = await p.evaluate(() => {
        const n = document.querySelector("body > .page-note");
        return { found: !!n, role: n?.getAttribute("role") ?? "", text: n?.textContent.trim() ?? "", link: !!n?.querySelector('a[href="#profile"]'), hash: location.hash };
      });
      const got = await view(p);
      ok(!why && likeCalls.length === 0 && note.found && note.role === "status" && note.text.includes("to like stories.") && note.link, `${label}: signed out, tapping a Latest heart shows the sign-in note and calls no API`, why || `${likeCalls.length} like requests; ${JSON.stringify(note)}`);
      ok(!why && note.hash === "#home" && got === "home", `${label}: signed out, tapping the heart doesn't open the story`, why || `${note.hash} ${got}`);
      await p.close();
    }

    // #130: signed in (a reader of its own, in its own browser context), the heart likes the story and takes the like
    // back, on every heart for it, as the server has it, and never opens the story. The like is always taken back at the end.
    {
      const ctx = await browser.createBrowserContext();
      const HEART = '#feed .like[data-like="e2e-article"]', LIKER = "s_e2e_liker";
      try {
        // The context's own cookie call (the page-level one is deprecated), on this run's host, before any page loads
        const cookieWhy = await ctx.setCookie({ name: "th_session", value: LIKER, domain: new URL(B).hostname, path: "/" })
          .then(() => "", e => `couldn't set the session cookie: ${String(e?.message ?? e).split("\n")[0]}`);
        const p = await ctx.newPage();
        p.on("pageerror", e => errors.push(`${label} #home (signed in): ${e.message}`));
        await p.setViewport({ width, height, isMobile: width < 500, hasTouch: width < 500 });
        await p.goto(`${B}/#home`, { waitUntil: "load" });
        // index.html starts #meBtn as "Your profile"; once S.me loads it reads "Your profile (E2E Liker)"
        const ready = cookieWhy || await p.waitForFunction(sel => !!document.querySelector('#meBtn[aria-label^="Your profile ("]') && !!document.querySelector(sel), { timeout: 10000 }, HEART)
          .then(() => "", () => "not signed in, or no heart for e2e-article");
        const read = () => p.evaluate(() => {
          const bs = [...document.querySelectorAll('[data-like="e2e-article"]')];
          return { n: bs.length, pressed: bs.map(b => b.getAttribute("aria-pressed")), counts: bs.map(b => b.querySelector("b")?.textContent.trim() ?? ""), labels: bs.map(b => b.getAttribute("aria-label") ?? ""), hash: location.hash };
        });
        const start = await read();
        const n0 = Number(start.counts[0]);
        // One real tap, waiting for its request's answer, then for every heart to be settled in the state it expects
        const tap = async (method, pressed) => {
          const answer = p.waitForResponse(r => { try { return new URL(r.url()).pathname === "/api/stories/e2e-article/like" && r.request().method() === method; } catch { return false; } }, { timeout: 10000 }).catch(() => null);
          const [res, clickWhy] = await Promise.all([answer, ready ? Promise.resolve(ready) : tryClick(p, HEART)]);
          let why = clickWhy || (res ? "" : `no ${method} answer`);
          if (!why) why = await p.waitForFunction(want => { const bs = [...document.querySelectorAll('[data-like="e2e-article"]')]; return bs.length > 0 && bs.every(b => !b.hasAttribute("aria-busy") && b.getAttribute("aria-pressed") === want); }, { timeout: 5000 }, pressed)
            .then(() => "", () => `the heart didn't settle on aria-pressed ${pressed}`);
          return { why, status: res?.status() ?? 0, after: await read(), server: await storyLikes("e2e-article", LIKER), view: await view(p) };
        };
        const showsAll = (s, n, mine) => s.n >= 1 && s.pressed.every(x => x === String(mine)) && s.counts.every(c => c === String(n)) && s.labels.every(l => l === likeText(n, mine));
        const ok1 = Number.isInteger(n0) && n0 >= 0 && start.n >= 1 && start.pressed.every(x => x === "false");
        const liked = await tap("PUT", "true");
        ok(!liked.why && ok1 && liked.status === 200 && showsAll(liked.after, n0 + 1, true) && JSON.stringify(liked.server) === JSON.stringify({ count: n0 + 1, mine: true }), `${label}: signed in, tapping the heart likes the story`,
          liked.why || `start ${JSON.stringify(start)}; HTTP ${liked.status}; ${JSON.stringify(liked.after)}; server ${JSON.stringify(liked.server)}`);
        ok(!liked.why && liked.after.hash === "#home" && liked.view === "home", `${label}: signed in, tapping the heart doesn't open the story`, liked.why || `${liked.after.hash} ${liked.view}`);
        const unliked = await tap("DELETE", "false");
        ok(!unliked.why && ok1 && unliked.status === 200 && showsAll(unliked.after, n0, false) && JSON.stringify(unliked.server) === JSON.stringify({ count: n0, mine: false }), `${label}: tapping it again takes the like back`,
          unliked.why || `HTTP ${unliked.status}; ${JSON.stringify(unliked.after)}; server ${JSON.stringify(unliked.server)}`);
        await p.close();
      } finally {
        // Whatever happened above, the liker's like comes off, so the next width (and the API block) start from the seed
        await fetch(`${B}/api/stories/e2e-article/like`, { method: "DELETE", headers: { origin: B, cookie: `th_session=${LIKER}` } }).catch(() => {});
        await ctx.close().catch(() => {});
      }
    }

    // #130: the story page's heart: an archived article has one, with the server's count; a notice has none. Read-only.
    {
      const p = await open("article-e2e-api-archived");
      const h = await heading(p, "An API story that has settled");
      const [page, server] = await Promise.all([
        p.evaluate(() => { const bs = [...document.querySelectorAll("#article .like[data-like]")]; return { n: bs.length, id: bs[0]?.dataset.like ?? "", count: bs[0]?.querySelector("b")?.textContent.trim() ?? "" }; }),
        storyLikes("e2e-api-archived"),
      ]);
      ok(h === "An API story that has settled" && page.n === 1 && page.id === "e2e-api-archived" && /^\d+$/.test(page.count) && Number(page.count) === server?.count, `${label}: an archived article's page has one heart with its count`, `${h}; ${page.n} hearts, for ${page.id}, count ${page.count}, server ${JSON.stringify(server)}`);
      await p.close();
      const n = await open("article-e2e-notice");
      const nh = await heading(n, "A notice about a road");
      const hearts = await n.evaluate(() => document.querySelectorAll("#article .like").length);
      ok(nh === "A notice about a road" && hearts === 0, `${label}: a notice's page has no heart`, `${nh}; ${hearts} hearts`);
      await n.close();
    }

    // Right now when the weather comes last: watches and notices show first (Home waits under a second for it), and the
    // weather joins them when it lands, without waiting for the next stories or alerts refresh. The weather request is held
    // back until the rest is in. Interception has to be on before the page loads, so this page is set up by hand rather than
    // with open().
    {
      const p = await browser.newPage();
      p.on("pageerror", e => errors.push(`${label} #home (held weather): ${e.message}`));
      await p.setViewport({ width, height, isMobile: width < 500, hasTouch: width < 500 });
      await p.setBypassServiceWorker(true); // sw.js caches /api/weather, which would answer without a request
      await p.setRequestInterception(true);
      let held = null, stories = 0, alerts = 0;
      p.on("request", r => {
        let path = "";
        try { path = new URL(r.url()).pathname; } catch { /* not a URL: let it through */ }
        if (path === "/api/weather" && !held) { held = r; return; }
        if (path === "/api/stories") stories++;
        if (path === "/api/alerts") alerts++;
        r.continue().catch(() => {});
      });
      await p.goto(`${B}/#home`, { waitUntil: "load" });
      await p.waitForFunction(() => JSON.stringify([...document.querySelectorAll("#railBody h3")].map(h => h.textContent.trim())) === JSON.stringify(["Weather watches and statements", "Notices"])
        && !!document.querySelector('#pins [data-article="e2e-developing"]'), { timeout: 10000 }).catch(() => {});
      const before = await p.evaluate(() => JSON.stringify([...document.querySelectorAll("#railBody h3")].map(h => h.textContent.trim())));
      ok(!!held && before === JSON.stringify(["Weather watches and statements", "Notices"]), `${label}: with the weather held back, the rail shows watches and notices first`, `${held ? "held" : "not held"}; ${before}`);
      const counts = { stories, alerts };
      await held?.continue().catch(() => {});
      await p.waitForFunction(() => document.querySelector("#railBody h3")?.textContent.trim() === "Weather" && [...document.querySelectorAll("#railBody .feed-row")].some(r => r.textContent.includes("15°C")), { timeout: 5000 }).catch(() => {});
      const after = await p.evaluate(() => ({
        first: document.querySelector("#railBody h3")?.textContent.trim() ?? "",
        wx: [...document.querySelectorAll("#railBody .feed-row")].some(r => r.textContent.includes("15°C")),
      }));
      ok(after.first === "Weather" && after.wx && stories === counts.stories && alerts === counts.alerts, `${label}: when the weather arrives last, the rail adds it without waiting for a refresh`,
        `first head ${after.first}; ${after.wx ? "" : "no "}15°C row; stories ${counts.stories}->${stories}, alerts ${counts.alerts}->${alerts}`);
      await p.close();
    }

    // #64, #191: with no weather, watches or notices, Right now says there are no current notices and still links to All
    // notices. Interception has to be on before the page loads, as above.
    {
      const p = await browser.newPage();
      p.on("pageerror", e => errors.push(`${label} #home (empty rail): ${e.message}`));
      await p.setViewport({ width, height, isMobile: width < 500, hasTouch: width < 500 });
      await p.setBypassServiceWorker(true);
      await p.setRequestInterception(true);
      const json = body => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      p.on("request", r => {
        let path = "";
        try { path = new URL(r.url()).pathname; } catch { /* not a URL: let it through */ }
        if (path === "/api/stories") return r.respond(json({ stories: [] })).catch(() => {});
        if (path === "/api/alerts") return r.respond(json({ alerts: { updatedAt: now, items: [] } })).catch(() => {});
        if (path === "/api/weather") return r.respond(json({ weather: null })).catch(() => {});
        r.continue().catch(() => {});
      });
      await p.goto(`${B}/#home`, { waitUntil: "load" });
      await p.waitForFunction(() => document.querySelector("#railBody .msg")?.textContent.trim() === "No current notices.", { timeout: 10000 }).catch(() => {});
      const empty = await p.evaluate(() => {
        const rail = document.getElementById("homeRail"), body = document.getElementById("railBody");
        const more = body.querySelector('a.more[href="#notices"][data-go="notices"]');
        return { shown: rail.hidden === false && rail.getBoundingClientRect().height > 0, msg: body.querySelector(".msg")?.textContent.trim() ?? "",
          more: more?.textContent.trim() ?? "", heads: body.querySelectorAll("h3").length, rows: body.querySelectorAll(".feed-row").length };
      });
      ok(empty.shown && empty.msg === "No current notices." && empty.more === "All notices" && empty.heads === 1 && empty.rows === 0, `${label}: with nothing to show, Right now says No current notices. and links to All notices`, JSON.stringify(empty));
      await p.close();
    }

    // #166 (#108): a Developing card's message and viewer counts are whole numbers, and 0 when the server sends a negative,
    // a fraction's whole part aside, something that isn't a number, Infinity (1e400 parses as Infinity) or nothing.
    // The stories are stubbed as raw JSON so 1e400 reaches the page. Interception has to be on before the page loads.
    // A settled article with a like count of -1 checks the heart too. Two checks.
    {
      const p = await browser.newPage();
      p.on("pageerror", e => errors.push(`${label} #home (odd counts): ${e.message}`));
      await p.setViewport({ width, height, isMobile: width < 500, hasTouch: width < 500 });
      await p.setBypassServiceWorker(true);
      await p.setRequestInterception(true);
      const story = (id, room) => `{"id":"${id}","kind":"article","stage":"developing","headline":"Counts ${id}","publishedAt":"${now}"${room ? `,"room":${room}` : ""}}`;
      const body = `{"stories":[${[
        story("c-neg", '{"messages":-3,"here":-2}'),
        story("c-frac", '{"messages":2.7,"here":1.9}'),
        story("c-inf", '{"messages":1e400,"here":"abc"}'),
        story("c-miss", ""),
        story("c-norm", '{"messages":5,"here":3}'),
        `{"id":"c-like","kind":"article","stage":"archived","headline":"Counts c-like","publishedAt":"${now}","likes":{"count":-1,"mine":false}}`,
      ].join(",")}]}`;
      p.on("request", r => {
        let path = "";
        try { path = new URL(r.url()).pathname; } catch { /* not a URL: let it through */ }
        if (path === "/api/stories") return r.respond({ status: 200, contentType: "application/json", body }).catch(() => {});
        r.continue().catch(() => {});
      });
      await p.goto(`${B}/#home`, { waitUntil: "load" });
      await p.waitForFunction(() => document.querySelectorAll("#pins .card[data-article]").length === 5, { timeout: 10000 }).catch(() => {});
      const got = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll("#pins .card[data-article]")].map(c => [c.dataset.article, {
        msgs: c.querySelector(".ft-start .pill")?.textContent.trim() ?? "",
        here: c.querySelector(".viewers b")?.textContent.trim() ?? "",
        label: c.querySelector(".viewers")?.getAttribute("aria-label") ?? "",
      }])));
      const want = { "c-neg": ["0 messages", "0", "0 people here now"], "c-frac": ["2 messages", "1", "1 person here now"],
        "c-inf": ["0 messages", "0", "0 people here now"], "c-miss": ["0 messages", "0", "0 people here now"], "c-norm": ["5 messages", "3", "3 people here now"] };
      const bad = Object.entries(want).filter(([id, [m, h, l]]) => !got[id] || got[id].msgs !== m || got[id].here !== h || got[id].label !== l);
      ok(!bad.length, `${label}: Developing cards show whole message and viewer counts, 0 for negative, non-number, infinite or missing ones`, JSON.stringify(got));
      // A settled article with a like count of -1: its heart in Latest shows 0, and its label says 0 likes
      const heart = await p.evaluate(() => {
        const b = [...document.querySelectorAll("#feed [data-like]")].find(x => x.dataset.like === "c-like");
        return b ? { n: b.querySelector("b")?.textContent.trim() ?? "", label: b.getAttribute("aria-label") ?? "" } : null;
      });
      ok(!!heart && heart.n === "0" && heart.label === "Like this story. 0 likes", `${label}: a negative like count shows 0 on the heart and in its label`, JSON.stringify(heart));
      await p.close();
    }

    // #62 T4: LIVE follows content: the Developing head says LIVE only once a story still developing is in its section
    {
      const p = await open("home");
      await p.waitForSelector("#home .card[data-article]", { timeout: 5000 }).catch(() => {});
      const live = await p.evaluate(() => {
        const pins = document.getElementById("pins");
        const after = () => getComputedStyle(document.getElementById("pinsH"), "::after").content;
        pins.replaceChildren();
        const empty = after();
        document.getElementById("pinsSec").hidden = false;
        const shown = after();
        pins.insertAdjacentHTML("beforeend", '<button type="button" class="card glass archived" data-article="e2e-probe-settled"><span class="tt">x</span></button>');
        const settled = after();
        pins.insertAdjacentHTML("beforeend", '<button type="button" class="card glass" data-article="e2e-probe-live"><span class="tt">x</span></button>');
        const developing = after();
        return { empty, shown, settled, developing };
      });
      const quiet = v => v === "none" || v === "normal";
      ok(quiet(live.empty), `${label}: the Developing head doesn't say LIVE while its section is empty`, live.empty);
      ok(quiet(live.shown), `${label}: nor once the section shows with no stories in it`, live.shown);
      ok(quiet(live.settled), `${label}: nor with only a settled story in it`, live.settled);
      ok(live.developing === '"LIVE"', `${label}: it says LIVE once a developing story is in it`, live.developing);
      await p.close();
    }

    // Home's spacing: with no Developing section Latest starts at the top of the main column on desktop, and 36px below Right
    // now on a phone (#191); below Developing it keeps its gap. One evaluate hides Developing, reads, and shows it again.
    {
      const p = await open("home");
      await p.waitForSelector('#feed [data-article="e2e-article"]', { timeout: 5000 }).catch(() => {});
      const gap = await p.evaluate(() => {
        const feedSec = document.getElementById("feedSec"), pinsSec = document.getElementById("pinsSec");
        const both = parseFloat(getComputedStyle(feedSec).marginTop);
        pinsSec.hidden = true;
        const margin = getComputedStyle(feedSec).marginTop;
        const top = feedSec.getBoundingClientRect().top;
        const mainTop = document.querySelector(".home-main").getBoundingClientRect().top, railEnd = document.getElementById("homeRail").getBoundingClientRect().bottom;
        pinsSec.hidden = false;
        return { both, margin, top, mainTop, railEnd };
      });
      if (width >= 1024) ok(gap.margin === "0px" && Math.abs(gap.top - gap.mainTop) <= 1, `${label}: with no Developing section, Latest starts at the top of the column`, `margin ${gap.margin}, top ${gap.top} vs ${gap.mainTop}`);
      else ok(Math.abs(gap.top - gap.railEnd - 36) <= 1, `${label}: with no Developing section, Latest follows Right now with one gap`, `top ${gap.top}, Right now ends at ${gap.railEnd}`);
      ok(gap.both > 0, `${label}: below Developing, Latest keeps its gap`, `${gap.both}px`);
      await p.close();
    }

    // #137, #191: Home's empty states, and headlines kept as text in Latest and Right now. One evaluate takes the page's own
    // S and renderHome (the same modules index.html loaded from /app.js), swaps in only the notices, then nothing, then an
    // article and a notice headlined <b>x</b>, rendering and reading after each, and always puts the real stories back.
    // Synchronous after the imports, so the 20 s refresh can't land in between.
    {
      const p = await open("home");
      await p.waitForFunction(n => document.querySelectorAll("#feed .post").length === n, { timeout: 10000 }, LATEST_IDS.length).catch(() => {});
      const st = await p.evaluate(async () => {
        try {
          const [{ S }, { renderHome }] = await Promise.all([import(`${location.origin}/app.js`), import(`${location.origin}/views/home.js`)]);
          const real = S.stories;
          if (!Array.isArray(real)) return { why: "S.stories isn't loaded" };
          const shown = id => { const el = document.getElementById(id); return !!el && el.hidden === false && el.getBoundingClientRect().height > 0; };
          const read = () => ({ pins: shown("pinsSec"), feed: shown("feedSec"), msg: document.querySelector("#pins .msg")?.textContent.trim() ?? "",
            rows: document.querySelectorAll("#railBody [data-article]").length });
          const notices = real.filter(x => x.kind === "notice");
          const out = { notices: notices.length };
          try {
            S.stories = notices; renderHome(); out.onlyNotices = read();
            S.stories = []; renderHome(); out.neither = read();
            const probe = { ...real.find(x => x.id === "e2e-notice"), headline: "<b>x</b>" };
            S.stories = [{ ...probe, id: "e2e-probe-notice" }, { ...probe, id: "e2e-probe-article", kind: "article", stage: "archived" }]; renderHome();
            const text = sel => document.querySelector(sel)?.textContent ?? "missing";
            out.escaped = { feed: text('#feed .post-text[data-article="e2e-probe-article"]'), rail: text('#railBody [data-article="e2e-probe-notice"] .tt'), bold: document.querySelectorAll("#home :is(.tt, .post-text) b").length };
          } finally {
            S.stories = real; renderHome();
          }
          out.back = document.querySelectorAll("#feed .post").length;
          return out;
        } catch (e) { return { why: String(e?.message ?? e) }; }
      });
      const o = st.onlyNotices, z = st.neither, x = st.escaped;
      ok(!st.why && st.notices > 0 && o && o.pins && !o.feed && o.msg.startsWith("Nothing developing right now") && o.rows === 3, `${label}: with only notices, they show in Right now, Developing says nothing is developing and Latest is hidden`, st.why || JSON.stringify(o));
      ok(!st.why && z && z.pins && !z.feed && z.msg.startsWith("Nothing developing right now"), `${label}: with nothing at all, Developing says Nothing developing right now and Latest is hidden`, st.why || JSON.stringify(z));
      ok(!st.why && x && x.feed === "<b>x</b>" && x.rail === "<b>x</b>" && x.bold === 0, `${label}: a headline in Latest or Right now is shown as text, never as markup`, st.why || JSON.stringify(x));
      ok(!st.why && st.back === LATEST_IDS.length, `${label}: and Home's Latest comes back whole with the real stories`, st.why || `${st.back} cards`);
      await p.close();
    }

    // #62 T5, #191: on a phone Right now and the main column take the whole grid; on desktop with nothing in the side column
    // (the seed has no events) the main column takes the whole grid, 1200px at most
    {
      const p = await open("home");
      await p.waitForSelector("#home .card[data-article]", { timeout: 5000 }).catch(() => {});
      if (width === 375) {
        const { grid, main, rail } = await homeColumns(p, true);
        ok(main.width > 0 && Math.abs(rail.width - grid.width) <= 1 && Math.abs(main.width - grid.width) <= 1, `${label}: Right now and the main column take the whole grid`, JSON.stringify({ grid, main, rail }));
      }
      if (width === 1280) {
        const { grid, main, rail } = await homeColumns(p, false);
        ok(rail.width === 0, `${label}: a hidden Right now rail takes no width`, `${rail.width}px`);
        ok(Math.abs(main.width - grid.width) <= 1, `${label}: with no rail the main column takes the whole grid`, `${main.width}px of ${grid.width}px`);
        ok(grid.width <= 1200, `${label}: the Home grid is 1200px wide at most`, `${grid.width}px`);
      }
      await p.close();
    }

    // #62 T6: on a phone Home never scrolls sideways
    if (width === 375) {
      const p = await open("home");
      await p.waitForSelector("#home .card[data-article]", { timeout: 5000 }).catch(() => {});
      const fits = await p.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: innerWidth }));
      ok(fits.scroll <= fits.inner, `${label}: Home fits the phone's width, with no sideways scroll`, `${fits.scroll}px in ${fits.inner}px`);
      await p.close();
    }

    // #64: below 760px Developing is a sideways swipe row that snaps, and only the row scrolls sideways; under reduced motion it doesn't snap
    if (width === 375) {
      const p = await open("home");
      await p.waitForFunction(() => document.querySelectorAll("#pins > .card[data-article]").length === 3, { timeout: 10000 }).catch(() => {});
      await checkSwipe(p, label);
      await p.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]).catch(() => {});
      await p.waitForFunction(() => getComputedStyle(document.getElementById("pins")).scrollSnapType === "none", { timeout: 5000 }).catch(() => {});
      const calm = await p.evaluate(() => { const s = getComputedStyle(document.getElementById("pins")); return { snap: s.scrollSnapType, behavior: s.scrollBehavior }; });
      ok(calm.snap === "none" && calm.behavior === "auto", `${label}: under reduced motion the swipe row doesn't snap`, `${calm.snap}, ${calm.behavior}`);
      await p.close();
    }

    // Home with its "Right now" rail really filled (nothing forced): no sideways scroll, and every rail row on two lines,
    // its label and time first and its headline below. Read-only.
    if (width === 1280) {
      const p = await open("home");
      await p.waitForFunction(() => document.querySelectorAll("#railBody h3").length === 3, { timeout: 10000 }).catch(() => {});
      const filled = await p.evaluate(() => ({
        heads: document.querySelectorAll("#railBody h3").length,
        scroll: document.documentElement.scrollWidth, inner: innerWidth,
        rows: [...document.querySelectorAll("#railBody .feed-row")].map(row => {
          const tt = row.querySelector(".tt"), pill = row.querySelector(".pill");
          return !!tt && !!pill && tt.getBoundingClientRect().top >= pill.getBoundingClientRect().bottom - 1;
        }),
      }));
      ok(filled.heads === 3 && filled.scroll <= filled.inner, `${label}: Home with its rail filled doesn't scroll sideways`, `${filled.heads} heads, ${filled.scroll}px in ${filled.inner}px`);
      ok(filled.rows.length >= 3 && filled.rows.every(Boolean), `${label}: each rail row puts its headline below its label`, `${filled.rows.filter(Boolean).length} of ${filled.rows.length} rows`);
      await p.close();
    }

    // #62 T7: Home card headlines are in Inter Tight and balanced, the updated mark is in ink, and on desktop the lead card spans its grid
    {
      const p = await open("home");
      await p.waitForSelector("#home .card[data-article]", { timeout: 5000 }).catch(() => {});
      const look = await p.evaluate(() => {
        const cards = [...document.querySelectorAll("#home .card[data-article]")].filter(el => el.getBoundingClientRect().height > 0);
        const tts = cards.flatMap(el => [...el.querySelectorAll(".tt")]).map(el => { const s = getComputedStyle(el); return { font: s.fontFamily, style: s.textWrapStyle, wrap: s.textWrap }; });
        const out = {
          checked: tts.length,
          fonts: [...new Set(tts.map(t => t.font))],
          wraps: [...new Set(tts.map(t => `${t.style}/${t.wrap}`))],
          face: tts.every(t => /^"?Inter Tight"?(,|$)/.test(t.font)),
          balanced: tts.every(t => t.style === "balance" || /\bbalance\b/.test(t.wrap)),
          upd: "", ink: "", warn: "",
        };
        const first = cards[0];
        if (first) {
          first.insertAdjacentHTML("beforeend", '<span class="upd"></span><span style="color: var(--ink)"></span><span style="color: var(--signal-warn)"></span>');
          const spans = [...first.children].slice(-3);
          [out.upd, out.ink, out.warn] = spans.map(el => getComputedStyle(el).color);
          spans.forEach(el => el.remove());
        }
        const lead = document.querySelector("#home .card.lead");
        out.lead = !!lead;
        if (lead) {
          const grid = lead.parentElement, r = lead.getBoundingClientRect(), g = grid.getBoundingClientRect();
          out.tracks = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).filter(Boolean).length;
          out.edges = Math.abs(r.left - g.left) <= 1 && Math.abs(r.right - g.right) <= 1;
          out.box = { left: r.left, right: r.right, gridLeft: g.left, gridRight: g.right };
        }
        return out;
      });
      ok(look.checked > 0, `${label}: Home has card headlines to check`, `${look.checked} checked; ${look.fonts.join(" | ")}`);
      ok(look.face, `${label}: every Home card headline is in Inter Tight`, look.fonts.join(" | "));
      ok(look.balanced, `${label}: every Home card headline is balanced`, look.wraps.join(" | "));
      ok(!!look.upd && look.upd === look.ink, `${label}: the updated mark on a card is in ink`, `${look.upd} vs ${look.ink}`);
      ok(look.upd !== look.warn, `${label}: and not in the warning red`, `${look.upd} vs ${look.warn}`);
      if (width === 1280) {
        ok(look.lead, `${label}: Home has a lead card`);
        ok(look.tracks >= 2, `${label}: the lead card's grid has two or more columns`, `${look.tracks} columns`);
        ok(look.edges === true, `${label}: the lead card spans its grid from edge to edge`, JSON.stringify(look.box));
      }
      await p.close();
    }
  }

  // #62 T5 and T6 at the 1024px breakpoint: Right now is beside the main column at 1024px, and first in it at 1023px (#191)
  {
    const openAt = async (width, hash) => {
      const p = await browser.newPage();
      p.on("pageerror", e => errors.push(`${width} #${hash}: ${e.message}`));
      await p.setViewport({ width, height: 900 });
      await p.goto(`${B}/#${hash}`, { waitUntil: "load" });
      // A settle pause, not a wait for data, as in open(): pages that close quickly stay open long enough for errors thrown
      // after load to reach the "no script errors" check. Every caller that reads fetched data waits for it itself.
      await wait(500);
      return p;
    };

    // At 1023, one pixel under the breakpoint, there is one column and Right now takes all of it
    {
      const p = await openAt(1023, "home");
      await p.waitForSelector("#home .card[data-article]", { timeout: 5000 }).catch(() => {});
      const { grid, main, rail } = await homeColumns(p, true);
      ok(main.width > 0 && Math.abs(rail.width - grid.width) <= 1 && Math.abs(main.width - grid.width) <= 1, "1023: Right now and the main column take the whole grid", JSON.stringify({ grid, main, rail }));
      await p.close();
    }

    // #62 T5 and T6 at 1024: the rail sits beside the main column, 320px wide, and the page doesn't scroll sideways
    {
      const p = await openAt(1024, "home");
      await p.waitForSelector("#home .card[data-article]", { timeout: 5000 }).catch(() => {});
      const { main, rail, wide } = await homeColumns(p, true);
      ok(Math.abs(rail.top - main.top) <= 1, "1024: the Right now rail's top lines up with the main column's", `${rail.top} vs ${main.top}`);
      ok(rail.left >= main.right - 1, "1024: the rail sits to the right of the main column", `${rail.left} vs ${main.right}`);
      ok(Math.abs(rail.width - 320) <= 0.5, "1024: the rail is 320px wide", `${rail.width}px`);
      ok(!wide, "1024: Home with the rail doesn't scroll sideways");
      await p.close();
    }

    // At 1024 with the rail really filled (nothing forced), the page doesn't scroll sideways. Read-only.
    {
      const p = await openAt(1024, "home");
      await p.waitForFunction(() => document.querySelectorAll("#railBody h3").length === 3, { timeout: 10000 }).catch(() => {});
      const filled = await p.evaluate(() => ({
        heads: document.querySelectorAll("#railBody h3").length,
        scroll: document.documentElement.scrollWidth, inner: innerWidth,
      }));
      ok(filled.heads === 3 && filled.scroll <= filled.inner, "1024: Home with its rail filled doesn't scroll sideways", `${filled.heads} heads, ${filled.scroll}px in ${filled.inner}px`);
      await p.close();
    }

    // #141: Home has no tabs at any width, and "Right now" shows at every one (#191); #64: Developing is a swipe row below
    // 760px and a grid from 760px (tested at 759 and 761, never at exactly 760)
    for (const w of [759, 761, 1023, 1024]) {
      const p = await openAt(w, "home");
      await p.waitForFunction(() => document.querySelectorAll("#pins > .card[data-article]").length === 3, { timeout: 10000 }).catch(() => {});
      await checkNoTabs(p, String(w), w);
      const pins = await p.evaluate(() => getComputedStyle(document.getElementById("pins")).display);
      if (w === 761) ok(pins === "grid", "761: Developing is a grid, not a swipe row", pins);
      if (w === 759) await checkSwipe(p, "759");
      await p.close();
    }

    // #130, #199: every post card is the same height at 760px and 1024px too, as at 375px and 1280px in the loop above.
    // #141: and at exactly 760, Home has no tabs and one column
    for (const w of [760, 1024]) {
      const p = await openAt(w, "home");
      await p.waitForFunction(n => document.querySelectorAll("#feed .post").length === n, { timeout: 10000 }, LATEST_IDS.length).catch(() => {});
      await p.evaluate(() => document.fonts.ready.then(() => true));
      const h = await latestHeights(p);
      ok(sameHeights(h), `${w}: every post card is the same height, short and long texts alike`, heightsText(h));
      if (w === 760) await checkNoTabs(p, "760", w);
      await p.close();
    }
  }

  // #191: Home's layout, its library events and what it keeps through a redraw, on stubbed answers and a stubbed clock, so
  // nothing here depends on the hour or day it runs. The page's clock starts at 11 a.m. on Thursday, Dec. 17, 2026 in Halifax
  // and runs on from there; e2eSkip(ms) moves it forward.
  {
    const AT = Date.parse("2026-12-17T15:00:00Z"), DAY = "2026-12-17";
    const at = hours => new Date(AT - hours * 36e5).toISOString();
    const fakeClock = start => {
      const Real = Date, t0 = performance.now();
      let skip = 0;
      window.e2eSkip = ms => { skip += ms; };
      const ms = () => start + performance.now() - t0 + skip;
      window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(ms()); } static now() { return ms(); } };
    };
    const article = (id, stage, hours, more = {}) => ({ id, kind: "article", stage, section: "City Hall", area: "Halifax", headline: `Story ${id}`, dek: "A dek", publishedAt: at(hours), version: 1, likes: { count: 0, mine: false }, comments: { count: 0 }, ...more });
    const notice = (id, hours, more = {}) => ({ id, kind: "notice", stage: "developing", section: "City Hall", headline: `Notice ${id}`, publishedAt: at(hours), version: 1, ...more });
    const event = (id, startLocal, endLocal, more = {}) => ({ id, title: `Event ${id}`, url: `https://halifax.bibliocommons.com/events/${id}`, start: "", end: "", startLocal, endLocal, place: "Halifax Central Library", room: "", city: "Halifax",
      audiences: [], types: [], image: null, featured: false, highlight: false, cancelled: false, virtual: false, registration: null, summary: "", ...more });
    const SETTLED = [...Array(10)].map((_, i) => article(`s${i}`, "archived", 10 + i));
    const FULL = {
      stories: [article("d1", "developing", 1), article("d2", "developing", 2), ...SETTLED.slice(0, 9),
        // The oldest, but the last to change, so it comes first
        article("s9", "archived", 200, { version: 2, lastUpdate: at(0.5) }),
        notice("n5", 5), notice("n3", 3), notice("n4", 4), notice("n6", 6),
        notice("old", 8 * 24), notice("replaced", 1, { supersededBy: "n3" }), notice("lifted", 1, { statusLabel: "Lifted" }), notice("fire", 1, { section: "Fire and Emergency" }), notice("fire2", 2, { section: "Fire and Emergency" })],
      alerts: { updatedAt: at(0), items: [{ cat: "Weather", kind: "Watch", title: "Rainfall watch in effect", detail: "", until: "", url: "https://weather.gc.ca/", publishedAt: at(1) }] },
      weather: { observedAt: at(0.2), condition: "Light freezing drizzle", tempC: -12, feelsLikeC: -20, icon: "rain", night: false, url: "https://weather.gc.ca/" },
      events: [event("under-way", `${DAY}T10:00`, `${DAY}T16:00`, { registration: "required" }), event("all-day", DAY, DAY), event("evening", `${DAY}T18:30`, `${DAY}T19:30`, { registration: "full", virtual: true }),
        event("cancelled", `${DAY}T11:30`, `${DAY}T12:30`, { cancelled: true }), event("noon", `${DAY}T12:00`, `${DAY}T13:00`), event("ended", `${DAY}T09:00`, `${DAY}T10:30`), event("friday", "2026-12-18T10:00", "2026-12-18T11:00"),
        event("sat-all-day", "2026-12-19", "2026-12-19"), event("saturday", "2026-12-19T14:00", "2026-12-19T15:00")],
    };
    // Opens the site with each API answer stubbed: a value, "fail" (a 500), "hang" (never answered), or { after: ms, value }.
    // files swaps in other contents for the site's own files, by path.
    const openStub = async (width, data = FULL, { hash = "home", files = {}, before = null, timezone = null, height = width < 500 ? 812 : 900 } = {}) => {
      const p = await browser.newPage();
      p.e2eErrors = []; p.e2eAsked = { events: 0 }; p.e2eData = { ...data };
      p.on("pageerror", e => { p.e2eErrors.push(e.message); errors.push(`${width} #${hash} (stubbed Home): ${e.message}`); });
      await p.setViewport({ width, height, isMobile: width < 500, hasTouch: width < 500 });
      await p.setBypassServiceWorker(true);
      if (timezone) await p.emulateTimezone(timezone);
      await p.evaluateOnNewDocument(fakeClock, AT);
      if (before) await p.evaluateOnNewDocument(before);
      await p.setRequestInterception(true);
      p.on("request", async r => {
        let path = "";
        try { const u = new URL(r.url()); if (u.origin === B) path = u.pathname; } catch { /* not a URL: let it through */ }
        // No web fonts, so a font arriving late can't move what these checks measure
        if (/^https:\/\/fonts\./.test(r.url())) return r.abort().catch(() => {});
        const name = path.replace("/api/", "");
        if (path.startsWith("/api/") && name in FULL) {
          if (name === "events") p.e2eAsked.events++;
          let v = p.e2eData[name];
          if (v?.after) { await wait(v.after); v = v.value; }
          if (v === "hang") return;
          const body = v === "fail" ? { error: "Down" } : name === "events" ? { events: v, sourceUrl: "https://halifax.bibliocommons.com/v2/events", updatedAt: at(1) } : { [name]: v };
          return r.respond({ status: v === "fail" ? 500 : 200, contentType: "application/json", body: JSON.stringify(body) }).catch(() => {});
        }
        if (path in files) return r.respond({ status: 200, contentType: path === "/" ? "text/html; charset=utf-8" : path.endsWith(".css") ? "text/css" : "text/javascript", body: files[path] }).catch(() => {});
        r.continue().catch(() => {});
      });
      await p.goto(`${B}/#${hash}`, { waitUntil: "load" });
      return p;
    };
    const until = (p, fn, ...args) => p.waitForFunction(fn, { timeout: 8000 }, ...args).then(() => "", () => "timed out waiting");
    const todayIs = (p, shown) => until(p, want => document.getElementById("todaySec").hidden !== want && !document.getElementById("feedSec").hidden, shown);
    const readToday = p => p.evaluate(() => ({ hidden: document.getElementById("todaySec").hidden, head: document.getElementById("todayH").textContent.trim(), note: document.querySelector("#todaySec .sec-note").textContent,
      rows: [...document.querySelectorAll("#today .event-row")].map(a => ({ when: a.querySelector(".when").textContent, title: a.querySelector(".tt").textContent, where: a.querySelector(".where > span")?.textContent ?? "", flags: [...a.querySelectorAll(".ev-flag")].map(f => f.textContent).join(", "), href: a.href, target: a.target, rel: a.rel })) }));
    const whens = t => `${t.hidden ? "hidden" : t.head}: ${t.rows.map(r => `${r.title.replace("Event ", "")} ${r.when}`).join("; ")}`;
    // Runs fn in the page with its own S, renderHome and renderBanners. Sent as text, since fn can't be passed as an argument
    const withHome = async (p, fn) => {
      await p.evaluate(async () => {
        const [{ S }, { renderHome, renderBanners }] = await Promise.all([import(`${location.origin}/app.js`), import(`${location.origin}/views/home.js`)]);
        window.e2eHome = { S, renderHome, renderBanners };
      });
      return p.evaluate(`(${fn})(window.e2eHome)`);
    };
    const layout = p => p.evaluate(() => {
      const ids = ["homeRail", "pinsSec", "todaySec", "feedSec", "endSec"], box = e => e.getBoundingClientRect();
      const secs = [...document.querySelectorAll("#home .home-sec")].filter(e => !e.hidden).map(e => ({ id: e.id, top: box(e).top, bottom: box(e).bottom, left: box(e).left, width: box(e).width }));
      const gaps = [];
      for (let i = 1; i < secs.length; i++) if (Math.abs(secs[i].left - secs[i - 1].left) < 1) gaps.push(Math.round(secs[i].top - secs[i - 1].bottom));
      // Everything Tab reaches, in the order it does (nothing here sets a tab order of its own), as column, top and left
      const stops = [...document.querySelectorAll("#home a[href], #home button")].filter(e => box(e).width > 0 && !e.closest("#pins"));
      const side = document.getElementById("homeSide").contains.bind(document.getElementById("homeSide"));
      let seen = true;
      for (let i = 1; i < stops.length; i++) {
        const a = stops[i - 1], b = stops[i];
        if (a.closest(".home-sec") === b.closest(".home-sec") ? box(b).bottom < box(a).top : side(a) === side(b) ? box(b).top < box(a).bottom - 13 : side(a)) seen = false;
      }
      return { order: secs.map(s => s.id).join(" "), secs, gaps, seen, stops: stops.length, tabindex: document.querySelectorAll('#home [tabindex]:not([tabindex="0"])').length, wide: document.documentElement.scrollWidth > innerWidth, missing: ids.filter(id => !secs.some(s => s.id === id)) };
    });
    const ONE = "homeRail pinsSec todaySec feedSec endSec", TWO = "pinsSec feedSec endSec homeRail todaySec";

    // Criterion 1: the order at each width, in the page as on the screen; even gaps; nothing sideways
    for (const w of [320, 375, 800, 1024, 1280]) {
      const p = await openStub(w);
      const why = await todayIs(p, true), l = await layout(p), two = w >= 1024;
      ok(!why && l.order === (two ? TWO : ONE) && l.seen && l.stops > 15 && l.tabindex === 0, `${w}: Home's blocks are in order, and Tab goes through them as they're seen`, why || `${l.order}; ${l.stops} stops, ${l.seen ? "as seen" : "out of order"}`);
      const side = l.secs.filter(s => s.id === "homeRail" || s.id === "todaySec"), main = l.secs.filter(s => !side.includes(s));
      const columns = two ? side.every(s => Math.abs(s.width - 320) <= 1 && s.left >= main[0].left + main[0].width) && Math.abs((side[0]?.top ?? -9) - (main[0]?.top ?? 9)) <= 1 : l.secs.every(s => Math.abs(s.left - l.secs[0].left) < 1);
      // 36px apart; 30px below the swipe row, whose own 6px of padding makes up the rest
      ok(columns && l.gaps.length === (two ? 3 : 4) && l.gaps.every(g => g === 36 || (w < 760 && g === 30)) && !l.wide, `${w}: ${two ? "two columns, Right now and Today in the 320px one" : "one column"}, with no holes and no sideways scroll`, JSON.stringify({ gaps: l.gaps, wide: l.wide, columns }));
      if (w === 375 || w === 1280) {
        // Criterion 2: the weather row, and current notices only, never the bar's, newest first
        const rail = await p.evaluate(() => {
          const row = document.querySelector("#railBody .wx-row"), b = e => e.getBoundingClientRect();
          return { ids: [...document.querySelectorAll("#railBody [data-article]")].map(a => a.dataset.article).join(" "), bar: document.getElementById("abars").innerText, one: b(row.querySelector(".tt")).left >= b(row.querySelector(".pill")).right && b(row.querySelector(".stamp")).left >= b(row.querySelector(".tt")).right - 1, height: b(row).height };
        });
        ok(rail.ids === "n3 n4 n5" && rail.bar.includes("Notice fire"), `${w}: Right now has the three newest current notices, none old, replaced, lifted or in the alert bar`, rail.ids);
        if (w === 375) ok(rail.one && rail.height >= 44 && rail.height < 70, `${w}: the weather is one compact row`, JSON.stringify(rail));
        // Criterion 3: Latest is eight settled articles, the last to change first
        const feed = await p.evaluate(() => ({ ids: [...document.querySelectorAll("#feed .post-text")].map(b => b.dataset.article).join(" "), first: document.querySelector("#feed .post-at").textContent }));
        ok(feed.ids === "s9 s0 s1 s2 s3 s4 s5 s6" && feed.first.startsWith("Updated "), `${w}: Latest is at most eight settled articles, the most recently changed first`, `${feed.ids}; ${feed.first}`);
        // Criterion 4: today's events, as they are at 11 a.m.
        const t = await readToday(p);
        ok(whens(t) === "Today in Halifax: noon noon; evening 6:30 p.m.; under-way Until 4 p.m." && t.rows.every(r => r.where === "Halifax Central Library"), `${w}: today's events are those still to start, then those under way, each with its time and place`, whens(t));
        ok(t.rows.map(r => r.flags).join(" | ") === " | Full, Online | Registration required", `${w}: events say when they're full, online or need registration`, t.rows.map(r => r.flags).join(" | "));
        ok(/Halifax Public Libraries/.test(t.note) && t.rows.every(r => r.href.startsWith("https://halifax.bibliocommons.com/events/") && r.target === "_blank" && r.rel === "noopener"), `${w}: the events name the library, and open its page in a new tab`, t.note);
        // Criterion 6: the end
        const end = await p.evaluate(() => ({ head: document.getElementById("endH").textContent, links: [...document.querySelectorAll("#endSec a")].map(a => ({ go: a.dataset.go, w: a.getBoundingClientRect().width, h: a.getBoundingClientRect().height })), last: document.querySelector(".home-main").lastElementChild.id }));
        ok(end.head === "You're caught up" && end.links.map(a => a.go).join(" ") === "articles notices events transit" && end.links.every(a => a.w >= 44 && a.h >= 44) && end.last === "endSec", `${w}: Home ends with You're caught up and four 44px links`, JSON.stringify(end));
        const why2 = (await tryClick(p, '#todaySec a.more[data-go="events"]')) || await until(p, () => document.getElementById("events")?.hidden === false);
        ok(!why2, `${w}: All events opens the Events tab`, why2);
        // Criterion 5: all day on the Events tab, closed and open
        await until(p, () => !!document.querySelector('#events .ev-line[data-open^="all-day"]'));
        const day = await p.evaluate(() => {
          const line = () => document.querySelector('#events .ev-line[data-open^="all-day"]');
          const closed = line()?.querySelector(".ev-time")?.textContent ?? "";
          line()?.click();
          return { closed, open: document.querySelector("#events .ev-when")?.textContent ?? "", midnight: document.getElementById("events").textContent.includes("12 a.m.") };
        });
        ok(day.closed === "All day" && /, all day$/.test(day.open) && !day.midnight, `${w}: an all-day event says All day on the Events tab, never 12 a.m.`, JSON.stringify(day));
      }
      await p.close();
    }

    // Criterion 1: crossing 1024px moves the blocks, and what had focus keeps it. Both widths are desktop ones, as a change
    // to or from a phone's viewport reloads the page
    {
      const p = await openStub(1000);
      let why = await todayIs(p, true);
      await p.evaluate(() => document.querySelector("#todaySec a.more").focus());
      const orders = [];
      for (const w of [1280, 1000]) {
        await p.setViewport({ width: w, height: 900 });
        why = why || await until(p, n => innerWidth === n && document.getElementById("homeSide").contains(document.getElementById("todaySec")) === (n >= 1024), w);
        orders.push(`${(await layout(p)).order}${await p.evaluate(() => document.activeElement === document.querySelector("#todaySec a.more")) ? "" : " (focus lost)"}`);
      }
      ok(!why && orders.join(" | ") === `${TWO} | ${ONE}`, "Home: crossing 1024px and back puts the blocks in order and keeps focus", why || orders.join(" | "));
      await p.close();
    }

    // Criterion 1: blocks arriving one by one on a phone, with nothing developing, so Latest is on the first screen. Once
    // stories show, nothing above or among them moves, though the weather comes late and the events last
    {
      const p = await openStub(375, { ...FULL, stories: SETTLED.slice(0, 3), alerts: { after: 200, value: { items: [] } }, weather: { after: 250, value: FULL.weather }, events: { after: 1500, value: FULL.events } }, { before: () => {
        window.e2eTops = [];
        const look = () => { const f = document.getElementById("feedSec"); if (f && !f.hidden) window.e2eTops.push(Math.round(f.getBoundingClientRect().top + scrollY)); requestAnimationFrame(look); };
        requestAnimationFrame(look);
      } });
      const answered = await p.waitForResponse(r => r.url() === `${B}/api/events`, { timeout: 8000 }).then(() => "", () => "no events answer");
      await wait(400); // deliberate: time for the late events to show, if they were going to
      const got = await p.evaluate(() => ({ tops: [...new Set(window.e2eTops)], weather: !!document.querySelector("#railBody .wx-row"), today: !document.getElementById("todaySec").hidden, inView: document.getElementById("feedSec").getBoundingClientRect().top < innerHeight }));
      ok(!answered && got.tops.length === 1 && got.weather && got.inView && !got.today, "Home: on a phone, Latest never moves once it shows, while late weather and events arrive", answered || JSON.stringify(got));
      await p.evaluate(() => { location.hash = "#articles"; });
      await until(p, () => document.getElementById("articles").hidden === false);
      await p.evaluate(() => { location.hash = "#home"; });
      const why = await todayIs(p, true);
      ok(!why, "Home: events that came too late to show without moving Latest show the next time Home opens", why);
      await p.close();
    }

    // Late events while the page is out of sight: not for someone part way down, who would come back to a moved page; yes
    // for someone at the top
    {
      const p = await openStub(375, { ...FULL, stories: SETTLED, events: { after: 1500, value: FULL.events } });
      let why = await until(p, () => !document.getElementById("feedSec").hidden);
      await p.waitForResponse(r => r.url() === `${B}/api/events`, { timeout: 8000 }).catch(() => {});
      await wait(300); // deliberate: time for the late events to show, if they were going to
      const away = y => p.evaluate(top => {
        scrollTo({ top, behavior: "instant" });
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        document.dispatchEvent(new Event("visibilitychange"));
        delete document.hidden;
        return { y: scrollY, today: !document.getElementById("todaySec").hidden };
      }, y);
      const down = await away(120), top = await away(0);
      ok(!why && down.y > 0 && !down.today && top.today, "Home: late events don't move the page under someone who looked away part way down", why || JSON.stringify({ down, top }));
      await p.close();
    }

    // Coming to Home from another page that already has the stories never shows Loading, however slow the weather is
    {
      const p = await openStub(375, { ...FULL, weather: "hang", events: "hang" }, { hash: "articles" });
      let why = await until(p, () => !!document.querySelector("#artCards .card"));
      const first = await withHome(p, () => { location.hash = "#home"; return new Promise(r => addEventListener("hashchange", () => setTimeout(() => r({ pins: document.querySelectorAll("#pins .card").length, feed: !document.getElementById("feedSec").hidden })), { once: true })); });
      ok(!why && first.pins === 2 && first.feed, "Home: coming from another page, it opens at once", why || JSON.stringify(first));
      await p.close();
    }

    // Each live condition is told once: the newest outage notice, and none of our weather notices beside Environment Canada's
    {
      const stories = [notice("ns-power-outages-2026-12-17", 1), notice("ns-power-outages-2026-12-16", 3), notice("weather-yellow-warning-wind-2026-12-17", 2), notice("n5", 5)];
      for (const [what, alerts, want] of [["Environment Canada's list", FULL.alerts, "ns-power-outages-2026-12-17 n5"], ["no word from Environment Canada", "fail", "ns-power-outages-2026-12-17 weather-yellow-warning-wind-2026-12-17 n5"]]) {
        const p = await openStub(375, { ...FULL, stories, alerts });
        const why = await until(p, () => !!document.querySelector("#homeRail:not([hidden]) #railBody [data-article]"));
        const ids = await p.evaluate(() => [...document.querySelectorAll("#railBody [data-article], #abars [data-article]")].map(a => a.dataset.article).join(" "));
        ok(!why && ids === want, `Home: with ${what}, outages and weather are each told once`, why || ids);
        await p.close();
      }
    }

    // Criterion 2: nothing current, said honestly
    for (const [what, data, want] of [["nothing at all", { stories: [notice("old", 8 * 24)], alerts: { items: [] } }, "No current notices."], ["an urgent one in the bar", { stories: [notice("fire", 1, { section: "Fire and Emergency" })], alerts: { items: [] } }, "No other current notices."]]) {
      const p = await openStub(375, { ...FULL, ...data });
      const why = await until(p, () => !!document.querySelector("#railBody .msg"));
      const got = await p.evaluate(() => ({ msg: document.querySelector("#railBody .msg")?.textContent ?? "", rows: document.querySelectorAll("#railBody [data-article]").length, more: !!document.querySelector('#railBody a.more[data-go="notices"]') }));
      ok(!why && got.msg === want && got.rows === 0 && got.more, `Home: with ${what}, Right now says ${want}`, why || JSON.stringify(got));
      await p.close();
    }

    // Criterion 4: Halifax's day, not the device's: on a device set to Tokyo, then either side of Halifax midnight
    {
      const p = await openStub(375, FULL, { timezone: "Asia/Tokyo" });
      const why = await todayIs(p, true), got = [whens(await readToday(p))];
      for (const min of [12 * 60 + 58, 4]) got.push(whens(await withHome(p, `({ renderHome }) => { window.e2eSkip(${min} * 60000); renderHome(); }`).then(() => readToday(p))));
      ok(!why && got.join(" | ") === "Today in Halifax: noon noon; evening 6:30 p.m.; under-way Until 4 p.m. | Today in Halifax: all-day All day | Today in Halifax: friday 10 a.m.", "Home: today is Halifax's, wherever the device is, and changes at midnight there", why || got.join(" | "));
      await p.close();
    }

    // Criterion 4: events end while the page is open, all-day ones come last, and with none left today it says Coming up.
    // Then at most one request in 10 minutes, and only while Home shows.
    {
      const p = await openStub(375);
      let why = await todayIs(p, true);
      const at3 = await withHome(p, ({ renderHome }) => { window.e2eSkip(4 * 36e5); renderHome(); }).then(() => readToday(p));
      const at4 = await withHome(p, ({ renderHome }) => { window.e2eSkip(36e5); renderHome(); }).then(() => readToday(p));
      ok(!why && whens(at3) === "Today in Halifax: evening 6:30 p.m.; under-way Until 4 p.m.; all-day All day" && whens(at4) === "Today in Halifax: evening 6:30 p.m.; all-day All day", "Home: events that end drop off, and all-day ones come last", why || `${whens(at3)} | ${whens(at4)}`);
      const none = await withHome(p, ({ S, renderHome }) => { S.events = S.events.filter(e => e.id !== "all-day"); window.e2eSkip(4 * 36e5); renderHome(); }).then(() => readToday(p));
      ok(whens(none) === "Coming up: friday Fri, Dec. 18, 10 a.m.; saturday Sat, Dec. 19, 2 p.m.; sat-all-day Sat, Dec. 19, all day", "Home: with none left today it says Coming up, and gives each event's day", whens(none));
      const odd = await withHome(p, ({ S, renderHome }) => {
        S.events = [{ id: "x", title: "<b>x</b>", url: "javascript:alert(1)", startLocal: "2026-12-18T10:00", endLocal: "", place: '"><i>p</i>' }, { id: "y", title: "y", url: "http://example.com/", startLocal: "2026-12-18T11:00" }, null, { id: "z", title: "z" }];
        renderHome();
        return { links: [...document.querySelectorAll("#today a")].map(a => a.href), tags: document.querySelectorAll("#today b, #today i").length, title: document.querySelector("#today .tt").textContent };
      });
      ok(odd.links.length === 2 && odd.links.every(h => h.startsWith("https://halifax.bibliocommons.com/")) && odd.tags === 0 && odd.title === "<b>x</b>", "Home: an event's words are shown as text, and only https links are used", JSON.stringify(odd));
      await p.close();

      const a = await openStub(375, FULL, { hash: "articles" });
      await until(a, () => !!document.querySelector("#articles [data-article]"));
      const away = a.e2eAsked.events;
      const visit = async hash => { await a.evaluate(h => { location.hash = h; }, `#${hash}`); await until(a, h => document.getElementById(h).hidden === false, hash); };
      await visit("home"); why = await todayIs(a, true);
      await visit("articles"); await visit("home");
      const twice = a.e2eAsked.events;
      await a.evaluate(() => window.e2eSkip(11 * 60000));
      await visit("articles"); await visit("home");
      for (let i = 0; i < 20 && a.e2eAsked.events < 2; i++) await wait(100);
      ok(!why && away === 0 && twice === 1 && a.e2eAsked.events === 2, "Home: events are asked for only when Home shows, and again only after 10 minutes", why || `${away}, ${twice}, ${a.e2eAsked.events}`);
      await a.close();
    }
    for (const [what, events] of [["no events", []], ["a failed request", "fail"], ["a request never answered", "hang"]]) {
      const p = await openStub(375, { ...FULL, events });
      const why = await until(p, () => !document.getElementById("feedSec").hidden && !document.getElementById("endSec").hidden);
      ok(!why && (await readToday(p)).hidden, `Home: with ${what} the rest of Home shows and the events block stays hidden`, why);
      await p.close();
    }

    // Criterion 6: the end waits for the stories
    {
      const p = await openStub(375, { ...FULL, stories: "hang" });
      await until(p, () => !document.getElementById("hdrWx").hidden);
      const got = await p.evaluate(() => ["endSec", "homeRail", "todaySec", "feedSec"].filter(id => !document.getElementById(id).hidden));
      ok(!got.length, "Home: until stories load, You're caught up and the other blocks stay hidden", got.join(", "));
      await p.close();
    }

    // Criterion 7 (#189): the bar isn't rebuilt for nothing, and what has focus keeps it through a redraw
    {
      const p = await openStub(1280);
      let why = await todayIs(p, true);
      const got = why ? {} : await withHome(p, ({ S, renderHome, renderBanners }) => {
        const bar = document.getElementById("abars"), first = bar.firstElementChild, out = {};
        renderBanners(); renderHome();
        out.same = bar.firstElementChild === first;
        out.toggle = ["Less", "+1 more"].map(text => { const b = document.getElementById("abarMore"); b.focus(); b.click(); const n = document.activeElement; return n.id === "abarMore" && n.textContent === text; });
        const key = e => [e.className, e.dataset.article ?? e.dataset.like ?? e.dataset.keep ?? e.dataset.go].join("|");
        out.lost = ["#abars a", "#railBody .wx-row", "#railBody a:not(.wx-row)", "#railBody [data-article]", "#railBody a.more", "#pins [data-article]", "#today a", "#feed .post-text", "#feed .post-cmts", "#feed .post-more", "#feed .like"].filter(sel => {
          const was = document.querySelector(sel), k = key(was);
          was.focus();
          S.stories = S.stories.map(s => ({ ...s, headline: `${s.headline}!` })); S.events = S.events.map(e => ({ ...e, title: `${e.title}!` }));
          S.weather = { ...S.weather, condition: `${S.weather.condition}!` }; S.alerts = { items: S.alerts.items.map(a => ({ ...a, kind: `${a.kind}!` })) };
          renderHome();
          return was.isConnected || key(document.activeElement) !== k;
        });
        return out;
      });
      ok(!why && got.same, "Home: the alert bar isn't rebuilt when it says the same thing", why);
      ok(!why && got.toggle?.every(Boolean), "Home: pressing +1 more, then Less, keeps focus on the button", why || JSON.stringify(got.toggle));
      ok(!why && got.lost?.length === 0, "Home: a focused link or button keeps focus when its block is redrawn", why || got.lost?.join(", "));
      await p.close();
    }

    // Criterion 8: right after a deploy, a reader can have the page from before it with these scripts. The old page is made
    // from this one, with Home's blocks as they were before #191. (#191 was also checked against the real files from before
    // it, both ways round, when it was made.)
    {
      const OLD_GRID = `<div class="home-grid"><div class="home-main" id="homeMain">
        <section class="home-sec" id="pinsSec" hidden><div class="sec-head"><h2 class="live-h" id="pinsH">Developing</h2><span class="sec-count" id="pinsCount"></span></div><div class="cards" id="pins"></div></section>
        <section class="home-sec" id="feedSec" hidden><div class="sec-head"><h2 id="feedH">Latest</h2></div><div class="feed" id="feed"></div><a class="more" href="#articles" data-go="articles">All articles</a></section></div>
        <aside class="home-rail" id="homeRail" aria-labelledby="railH" hidden><div class="sec-head"><h2 id="railH">Right now</h2></div><div class="rail-body" id="railBody"></div></aside></div>`;
      const mixes = [];
      const page = readFileSync("public/index.html", "utf8");
      const madeOld = page.replace(/<div class="home-grid">[\s\S]*?(?=\s*<\/section>\s*<section class="view wrap" id="events")/, OLD_GRID);
      mixes.push(["the old page with the new scripts", { "/": madeOld }]);
      ok(!madeOld.includes('id="endSec"') && madeOld.includes('id="feed"'), "Home: the stand-in old page really is without the new blocks");
      for (const w of [375, 1280]) for (const [what, files] of mixes) {
        const p = await openStub(w, FULL, { files });
        const why = await until(p, () => document.querySelectorAll("#pins .card").length === 2 && document.querySelectorAll("#feed .post").length > 0);
        const wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        ok(!why && !p.e2eErrors.length && !wide, `${w}: ${what} shows Home, with no errors`, why || p.e2eErrors.join("; ") || (wide ? "it scrolls sideways" : ""));
        await p.close();
      }
    }

    // Criterion 9: offline, Home opens with the events saved on this device. The seed has none, so a saved answer is put
    // where the service worker keeps them; the network is off for the worker too (see #142 below).
    {
      const ctx = await browser.createBrowserContext();
      let worker = null, why = "", t = null;
      try {
        const p = await ctx.newPage();
        p.on("pageerror", e => errors.push(`offline Home: ${e.message}`));
        await p.setViewport({ width: 375, height: 812, isMobile: true, hasTouch: true });
        await p.evaluateOnNewDocument(fakeClock, AT);
        await p.goto(`${B}/#home`, { waitUntil: "load" });
        why = await until(p, () => !!navigator.serviceWorker?.controller);
        await p.goto(`${B}/?again#home`, { waitUntil: "load" }); // loaded through the worker, so its stories are saved
        why = why || await until(p, () => !document.getElementById("feedSec").hidden);
        await p.evaluate(async events => { await (await caches.open("th-v7-data")).put("/api/events", new Response(JSON.stringify({ events }), { headers: { "content-type": "application/json" } })); }, FULL.events);
        const target = await ctx.waitForTarget(x => x.type() === "service_worker" && x.url() === `${B}/sw.js`, { timeout: 5000 });
        worker = await target.createCDPSession();
        await worker.send("Network.enable");
        await worker.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await p.setOfflineMode(true);
        await p.goto(`${B}/?offline#home`, { waitUntil: "load" });
        why = why || await todayIs(p, true);
        t = await readToday(p);
      } catch (e) { why = why || String(e?.message ?? e).split("\n")[0]; }
      ok(!why && whens(t) === "Today in Halifax: noon noon; evening 6:30 p.m.; under-way Until 4 p.m.", "Home: offline, it opens with the stories and events saved on this device", why || whens(t));
      await worker?.detach().catch(() => {});
      await ctx.close().catch(() => {});
    }
  }

  // #142: share links (/s/<id>), story cards (/og/<id>-v<version>.png) and the Share button
  {
    const meta = (html, name) => html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)">`))?.[1] ?? "";
    const plain = async path => {
      const r = await fetch(B + path, { redirect: "manual" });
      return { status: r.status, type: r.headers.get("content-type") ?? "", location: r.headers.get("location") ?? "", body: await r.text() };
    };

    // Without JavaScript, as the sites that show link previews read it
    for (const id of ["e2e-article", "e2e-notice"]) {
      const { headline } = STORIES.find(s => s.id === id);
      const r = await plain(`/s/${id}`);
      const want = { description: "A dek", "og:type": "article", "og:site_name": "TalkHalifax", "og:url": `https://talkhalifax.ca/s/${id}`, "og:title": headline, "og:description": "A dek",
        "og:image": `https://talkhalifax.ca/og/${id}-v1.png`, "og:image:type": "image/png", "og:image:width": "1200", "og:image:height": "630", "og:image:alt": headline, "twitter:card": "summary_large_image" };
      const wrong = Object.keys(want).filter(k => meta(r.body, k) !== want[k]).map(k => `${k}: "${meta(r.body, k)}"`);
      ok(r.status === 200 && r.type.includes("text/html") && !wrong.length, `share: /s/${id} has the story's preview tags without JavaScript`, `HTTP ${r.status}${wrong.length ? `; ${wrong.join(", ")}` : ""}`);
      ok(r.body.includes(`<title>${headline} | TalkHalifax</title>`) && r.body.includes(`<link rel="canonical" href="https://talkhalifax.ca/s/${id}">`), `share: /s/${id} has the story's title and canonical link`);
    }

    // A draft answers exactly like an id that never existed
    {
      const [never, draft, noCard, draftCard] = await Promise.all(["/s/e2e-never", "/s/e2e-api-draft", "/og/e2e-never-v1.png", "/og/e2e-api-draft-v1.png"].map(plain));
      ok(never.status === 302 && never.location === `${B}/` && JSON.stringify(draft) === JSON.stringify(never), "share: a missing story and a draft both go to Home", `${never.status} ${never.location}; ${draft.status} ${draft.location}`);
      ok(noCard.status === 404 && JSON.stringify(draftCard) === JSON.stringify(noCard), "share: neither has a card", `${noCard.status}; ${draftCard.status}`);
      const old = await plain("/og/e2e-article-v7.png");
      ok(old.status === 302 && old.location === `${B}/og/e2e-article-v1.png`, "share: another version's card goes to the current one", `${old.status} ${old.location}`);
    }

    // In a browser context of its own, so its service worker and saved pages start empty
    const ctx = await browser.createBrowserContext();
    try {
      // Stand-ins for the clipboard, which can refuse, and the share sheet, which stays open until e2eCloseSheet() cancels it.
      // With no sheet, Share copies. With one, the page is told it's on a touch device.
      const standIns = sheet => {
        window.e2eCopies = [];
        window.e2eShares = [];
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async t => {
          window.e2eCopies.push(t);
          if (window.e2eRefuseCopy) throw new Error("refused");
        } } });
        Object.defineProperty(navigator, "share", { configurable: true, value: sheet ? data => new Promise((_, cancel) => {
          window.e2eShares.push(data);
          window.e2eCloseSheet = () => cancel(new DOMException("closed", "AbortError"));
        }) : undefined });
        const real = window.matchMedia.bind(window);
        if (sheet) window.matchMedia = q => real(q === "(pointer: coarse)" ? "all" : q);
      };
      // share: "copy" or "sheet" puts the stand-ins in
      const open = async (path, { width = 1280, share } = {}) => {
        const p = await ctx.newPage();
        p.on("pageerror", e => errors.push(`${path}: ${e.message}`));
        await p.setViewport({ width, height: width < 500 ? 812 : 900, isMobile: width < 500, hasTouch: width < 500 });
        if (share) await p.evaluateOnNewDocument(standIns, share === "sheet");
        const res = await p.goto(B + path, { waitUntil: "load" });
        return { p, res };
      };
      const storyShown = (p, id, headline) => p.waitForFunction((hash, t) => location.hash === hash && document.getElementById("article")?.hidden === false && document.querySelector("#article h1")?.innerText === t, { timeout: 10000 }, `#article-${id}`, headline)
        .then(() => "", () => "the story didn't open");
      const where = p => p.evaluate(() => ({ href: location.href, title: document.title, canonical: document.querySelector('link[rel="canonical"]')?.href ?? "", entries: history.length }));

      for (const id of ["e2e-article", "e2e-notice"]) {
        const { headline } = STORIES.find(s => s.id === id);
        // The same story by its usual address, for how many history entries one visit makes
        const usual = await open(`/#article-${id}`);
        const entries = (await where(usual.p)).entries;
        await usual.p.close();
        const { p } = await open(`/s/${id}`);
        const why = await storyShown(p, id, headline);
        const at = await where(p);
        ok(!why && at.href === `${B}/#article-${id}`, `share: /s/${id} opens the story and ends at /#article-${id}`, why || at.href);
        ok(!why && at.title === "TalkHalifax" && at.canonical === "https://talkhalifax.ca/" && at.entries === entries, `share: after /s/${id} opens, the title and canonical link are the site's, with no extra history entry`, why || JSON.stringify({ ...at, usual: entries }));
        await p.close();
      }

      {
        const { p } = await open("/s/e2e-never");
        const why = await p.waitForFunction(() => document.getElementById("home")?.hidden === false, { timeout: 5000 }).then(() => "", () => "Home didn't show");
        const path = await p.evaluate(() => location.pathname);
        ok(!why && path === "/", "share: a missing story's link lands on Home", why || path);
        await p.close();
      }

      const inControl = p => p.waitForFunction(() => !!navigator.serviceWorker?.controller, { timeout: 10000 }).then(() => "", () => "the service worker didn't take control");
      // With the service worker in control: a share link never replaces the saved "/" page, and cards are never saved
      {
        const { p } = await open("/");
        const controlled = () => inControl(p);
        const saved = () => p.evaluate(async () => {
          const names = await caches.keys(), shell = names.find(n => n.endsWith("-shell"));
          const hit = shell ? await (await caches.open(shell)).match("/") : null;
          const urls = [];
          for (const n of names) for (const r of await (await caches.open(n)).keys()) urls.push(new URL(r.url));
          // This site's only: Google's font files, saved too, also have addresses starting /s/
          return { page: hit ? await hit.text() : "", shared: urls.filter(u => u.origin === location.origin && /^\/(s|og)\//.test(u.pathname)).map(u => u.pathname) };
        });
        let why = await controlled();
        const before = await saved();
        const res = await p.goto(`${B}/s/e2e-notice`, { waitUntil: "load" });
        why = why || await controlled() || await storyShown(p, "e2e-notice", "A notice about a road");
        // The card, loaded as a picture in the page
        const size = await p.evaluate(src => new Promise(r => {
          const i = new Image();
          i.onload = () => r(`${i.naturalWidth}x${i.naturalHeight}`);
          i.onerror = () => r("it didn't load");
          i.src = src;
        }), "/og/e2e-notice-v1.png");
        ok(size === "1200x630", "share: the card loads as a 1200x630 picture", size);
        // A deliberate pause, not a wait for data: it gives a wrong save time to happen, so finding none proves none was made
        await wait(300);
        const after = await saved();
        ok(!why && res?.fromServiceWorker() === true && before.page.includes("<title>TalkHalifax</title>") && after.page === before.page, `share: a share link through the service worker leaves the saved "/" page alone`, why || `from the service worker: ${res?.fromServiceWorker()}; saved page ${before.page.length} then ${after.page.length} characters`);
        ok(!why && after.shared.length === 0, "share: share links and cards are never saved", why || after.shared.join(", "));
        await p.close();
      }

      // Offline, the /s/ link of a story read before opens it. Going offline takes two calls: the page's own, and one for the
      // service worker, whose requests the page's doesn't stop. Only the network's copy of /s/ has preview tags, so a page
      // without them is the saved one.
      {
        const { p } = await open("/");
        let why = await inControl(p), worker = null, tags = true;
        try {
          await p.evaluate(() => { location.hash = "#article-e2e-article"; });
          why = why || await storyShown(p, "e2e-article", "A story that has settled");
          const target = await ctx.waitForTarget(t => t.type() === "service_worker" && t.url() === `${B}/sw.js`, { timeout: 5000 });
          worker = await target.createCDPSession();
          await worker.send("Network.enable");
          await worker.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
          await p.setOfflineMode(true);
          await p.goto(`${B}/s/e2e-article`, { waitUntil: "load" });
          why = why || await storyShown(p, "e2e-article", "A story that has settled");
          tags = await p.evaluate(() => !!document.querySelector('meta[property="og:title"]'));
        } catch (e) { why = why || String(e?.message ?? e).split("\n")[0]; }
        ok(!why && !tags, "share: offline, the /s/ link of a story read before opens it", why || (tags ? "the page came from the network, so this wasn't offline" : ""));
        await p.setOfflineMode(false).catch(() => {});
        await worker?.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => {});
        await worker?.detach().catch(() => {});
        await p.close();
      }

      const saysCopied = p => p.waitForFunction(() => document.querySelector(".share-said")?.textContent === "Link copied", { timeout: 3000 }).then(() => "", () => "it didn't say Link copied");
      const refuseCopy = p => p.evaluate(() => { window.e2eRefuseCopy = true; });

      // The Share button, with no share sheet
      {
        const { p } = await open("/#article-e2e-article", { share: "copy" });
        const link = `${B}/s/e2e-article`;
        let why = await storyShown(p, "e2e-article", "A story that has settled") || await tryClick(p, '[data-share="e2e-article"]') || await saysCopied(p);
        const copied = await p.evaluate(() => window.e2eCopies.join(", "));
        ok(!why && copied === link, "share: the Share button copies the /s/ link and says so", why || copied);
        await refuseCopy(p);
        why = await tryClick(p, '[data-share="e2e-article"]');
        why = why || await p.waitForSelector("#shareUrl", { visible: true, timeout: 5000 }).then(() => "", () => "#shareUrl didn't show");
        const shown = await p.evaluate(() => document.getElementById("shareUrl")?.value ?? "");
        ok(!why && shown === link, "share: when copying fails, the link shows, to copy by hand", why || shown);
        await p.close();
      }

      // A developing story, and a redraw of it: refreshArticleInPlace, from the page's own module, is what a live update calls
      {
        const { p } = await open("/#article-e2e-developing", { share: "copy" });
        const link = `${B}/s/e2e-developing`, SHARE = '[data-share="e2e-developing"]';
        const redraw = () => p.evaluate(async () => {
          const { refreshArticleInPlace } = await import(`${location.origin}/views/article.js`);
          const before = document.querySelector("#article article");
          await refreshArticleInPlace("e2e-developing");
          const i = document.getElementById("shareUrl");
          return { redrawn: !!before && !before.isConnected && !!document.querySelector("#article article"), said: document.querySelector(".share-said")?.textContent ?? "",
            focused: !!i && document.activeElement === i, selected: i ? i.value.slice(i.selectionStart, i.selectionEnd) : "" };
        });
        // The docked chat is fixed on the right, and the article makes room for it with a .28s padding transition, so until that
        // ends Share is under the chat and moving. Wait for the article to stop moving and for Share to be what's at its centre.
        const settled = () => p.waitForFunction(sel => {
          const b = document.querySelector(sel);
          if (!b || ["article", "chat"].some(id => document.getElementById(id)?.getAnimations().length)) return false;
          b.scrollIntoView({ block: "center" });
          const r = b.getBoundingClientRect();
          return r.width > 0 && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        }, { timeout: 5000 }, SHARE).then(() => "", () => "Share didn't settle clear of the chat");
        let why = await storyShown(p, "e2e-developing", "A story still developing") || await settled() || await tryClick(p, SHARE) || await saysCopied(p);
        const copied = await p.evaluate(() => window.e2eCopies.join(", "));
        ok(!why && copied === link, "share: Share works on a developing story", why || copied);
        const said = await redraw();
        ok(!why && said.redrawn && said.said === "Link copied", "share: Link copied survives a redraw of the story", why || JSON.stringify(said));
        await refuseCopy(p);
        why = await tryClick(p, SHARE);
        why = why || await p.waitForFunction(() => document.activeElement?.id === "shareUrl", { timeout: 5000 }).then(() => "", () => "#shareUrl didn't get focus");
        const field = await redraw();
        ok(!why && field.redrawn && field.focused && field.selected === link, "share: the link to copy by hand keeps focus and its selected text through a redraw", why || JSON.stringify(field));
        await p.close();
      }

      // A share sheet that stays open: a second tap does nothing, and once the sheet is cancelled Share works again
      {
        const { p } = await open("/#article-e2e-article", { width: 375, share: "sheet" });
        const SHARE = '[data-share="e2e-article"]';
        const calls = () => p.evaluate(() => ({ shares: window.e2eShares, copies: window.e2eCopies.length, byHand: !!document.getElementById("shareUrl") }));
        let why = await storyShown(p, "e2e-article", "A story that has settled") || await tryClick(p, SHARE) || await tryClick(p, SHARE);
        // A deliberate pause, not a wait for data: it gives a second share or a copy time to happen, so seeing none proves none did
        await wait(300);
        const two = await calls();
        ok(!why && two.shares.length === 1 && two.shares[0].url === `${B}/s/e2e-article` && two.shares[0].title === "A story that has settled" && two.copies === 0, "share: two quick taps open one share sheet, with the headline and link, and copy nothing", why || JSON.stringify(two));
        await p.evaluate(() => window.e2eCloseSheet?.());
        why = why || await tryClick(p, SHARE);
        why = why || await p.waitForFunction(() => window.e2eShares.length === 2, { timeout: 5000 }).then(() => "", () => "the share sheet didn't open again");
        const again = await calls();
        ok(!why && again.shares.length === 2 && again.copies === 0 && !again.byHand, "share: after a cancelled share, Share opens the sheet again and nothing was copied", why || JSON.stringify(again));
        await p.close();
      }

      // On a phone, a notice's "Link copied" is clear of every line of the byline's text
      {
        const { p } = await open("/#article-e2e-notice", { width: 375, share: "copy" });
        const why = await storyShown(p, "e2e-notice", "A notice about a road") || await p.evaluate(() => document.fonts.ready.then(() => "")) || await tryClick(p, '[data-share="e2e-notice"]') || await saysCopied(p);
        const at = await p.evaluate(() => {
          const said = document.querySelector(".share-said")?.getBoundingClientRect(), byline = document.querySelector("#article .byline");
          if (!said || !byline) return null;
          const lines = [], walk = document.createTreeWalker(byline, NodeFilter.SHOW_TEXT);
          while (walk.nextNode()) {
            const range = document.createRange();
            range.selectNodeContents(walk.currentNode);
            lines.push(...[...range.getClientRects()].filter(r => r.width > 0 && r.height > 0));
          }
          const box = r => ({ left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) });
          return { width: said.width, said: box(said), lines: lines.length, over: lines.filter(r => r.left < said.right && r.right > said.left && r.top < said.bottom && r.bottom > said.top).map(box) };
        });
        ok(!why && !!at && at.width > 0 && at.lines > 0 && at.over.length === 0, "share: at 375px, a notice's Link copied doesn't overlap the byline", why || JSON.stringify(at));
        await p.close();
      }
    } finally { await ctx.close().catch(() => {}); }
  }

  // #196: the landing page, /welcome. A page of its own, outside the app, on styles.css with its own welcome.js: what it
  // answers without JavaScript, its sections, the live block on stubbed device feeds, its sign-up links, its width at 320 and
  // 375, and the service worker keeping the app's saved page apart from it.
  {
    const TITLE = "TalkHalifax: Halifax news from official sources, and a place to talk about it";
    const tag = (html, name) => html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)">`))?.[1] ?? "";
    const waitFor = (p, fn, ...args) => p.waitForFunction(fn, { timeout: 8000 }, ...args).then(() => "", () => "timed out waiting");

    // Without JavaScript, as a search engine or a link preview reads it
    {
      const r = await fetch(`${B}/welcome`);
      const body = await r.text();
      ok(r.status === 200 && (r.headers.get("content-type") ?? "").includes("text/html") && body.includes(`<title>${TITLE}</title>`) && body.includes('<link rel="canonical" href="https://talkhalifax.ca/welcome">'),
        "welcome: /welcome answers with its title and canonical link", `HTTP ${r.status}`);
      const want = { "og:url": "https://talkhalifax.ca/welcome", "og:type": "website", "og:site_name": "TalkHalifax", "og:image": "https://talkhalifax.ca/icons/icon-512.png", "twitter:card": "summary", "twitter:image": "https://talkhalifax.ca/icons/icon-512.png" };
      const wrong = Object.keys(want).filter(k => tag(body, k) !== want[k]).map(k => `${k}: "${tag(body, k)}"`);
      ok(!wrong.length && tag(body, "description").length > 50 && !/noindex/i.test(body) && body.includes('<link rel="manifest" href="/manifest.webmanifest">') && body.includes('rel="apple-touch-icon"'),
        "welcome: it has its description, preview tags, manifest and icons, and is indexable", wrong.join(", "));
      const scripts = body.match(/<script\b[^>]*>/gi) ?? [];
      ok(scripts.length === 1 && scripts[0] === '<script src="/welcome.js" defer>' && !/\son[a-z]+=/i.test(body) && !body.includes("/app.js"),
        "welcome: its only script is welcome.js, with no inline script or handler and none of the app's scripts", scripts.join(" "));
      ok(!r.headers.get("set-cookie"), "welcome: it sets no cookie");
    }

    const FEED = {
      v: 1, generatedAt: "2026-12-17T13:19:35-04:00",
      weather: { tempC: 3, feelsLikeC: 1, condition: "Light Rainshower", icon: "rain", night: false, observedAt: "2026-12-17T12:59:35-04:00" },
      warnings: [{ kind: "Warning", title: "Wind warning in effect", until: "2026-12-17T19:19:35-04:00" }, { kind: "Statement", title: "Special weather statement in effect", until: null }],
      notices: [
        { id: "boil-water-bedford", section: "Halifax Water", status: "", headline: "Boil water advisory <img src=x onerror=\"window.e2eRan=1\"> for part of Bedford", urgent: true, publishedAt: "2026-12-16T11:19:35-04:00", startsAt: null, endsAt: null },
        { id: "fire/1?x", section: "Fire and Emergency", status: "Evacuation order", headline: "Evacuation order for one block", urgent: true, publishedAt: "2026-12-17T13:05:00-04:00", startsAt: null, endsAt: null },
        { id: "library-hours", section: "City Hall", status: "", headline: "Library hours change for the holiday", urgent: false, publishedAt: "2026-12-17T10:00:00-04:00", startsAt: null, endsAt: null },
      ],
      events: [], updatedAt: { weather: "2026-12-17T13:10:35-04:00", warnings: "2026-12-17T13:10:35-04:00", notices: "2026-12-17T13:19:35-04:00", events: null },
    };
    const NONE = { ...FEED, warnings: [], notices: [FEED.notices[2]] };
    // A clock that e2eSkip(ms) moves on, so a test can bring the 5-minute check round at once
    // The page clock starts when FEED was made (Halifax, Dec. 17, 1:19 p.m.), so "today" is the feed day whenever this runs
    const skippable = start => {
      const Real = Date, t0 = Real.now();
      let skip = 0;
      window.e2eSkip = ms => { skip += ms; };
      const now = () => start + Real.now() - t0 + skip;
      window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } };
    };
    // /welcome with the device feed stubbed: p.e2eFeed is the answer (a feed, or "fail" for a 500). Every request off this
    // site but the fonts is listed in p.e2eOther and refused.
    const openWelcome = async (width, feed, { js = true } = {}) => {
      const p = await browser.newPage();
      p.e2eFeed = feed; p.e2eAsked = 0; p.e2eOther = [];
      p.on("pageerror", e => errors.push(`/welcome ${width}: ${e.message}`));
      await p.setViewport({ width, height: width < 500 ? 812 : 900, isMobile: width < 500, hasTouch: width < 500 });
      await p.setBypassServiceWorker(true);
      await p.setJavaScriptEnabled(js);
      if (js) await p.evaluateOnNewDocument(skippable, Date.parse("2026-12-17T13:19:40-04:00"));
      await p.setRequestInterception(true);
      p.on("request", r => {
        let u = null;
        try { u = new URL(r.url()); } catch { /* not a URL */ }
        if (!u || u.protocol === "data:") return r.continue().catch(() => {});
        if (/^https:\/\/fonts\.(googleapis|gstatic)\.com$/.test(u.origin)) return r.abort().catch(() => {}); // the site's own fonts, left out so nothing moves late
        if (u.origin !== B) { p.e2eOther.push(r.url()); return r.abort().catch(() => {}); }
        if (u.pathname === "/api/device/v1") {
          p.e2eAsked++;
          const v = p.e2eFeed;
          return r.respond(v === "fail" ? { status: 500, contentType: "application/json", body: '{"error":"Down"}' } : { status: 200, contentType: "application/json", body: JSON.stringify(v) }).catch(() => {});
        }
        r.continue().catch(() => {});
      });
      await p.goto(`${B}/welcome`, { waitUntil: "load" });
      return p;
    };
    // welcome.js has run (the block is live) and the feed's answer, or its failure, is drawn
    const answered = p => waitFor(p, () => { const l = document.getElementById("wlLive"); return l?.getAttribute("aria-live") === "polite" && !!l.textContent && !l.textContent.includes("Checking"); });
    // innerText, so each heading and line is its own words
    const readLive = p => p.evaluate(() => {
      const live = document.getElementById("wlLive"), flat = s => s.replace(/\s+/g, " ").trim();
      const row = a => ({ type: a.querySelector(".pill")?.textContent ?? "", title: a.querySelector(".tt")?.textContent ?? "", when: a.querySelector(".stamp")?.textContent ?? "", href: a.getAttribute("href") });
      return {
        aria: live.getAttribute("aria-live"), text: flat(live.innerText), heads: [...live.querySelectorAll("h3")].map(h => h.textContent),
        rows: [...live.querySelectorAll(".feed-row")].map(row), links: [...live.querySelectorAll("p a")].map(a => a.getAttribute("href")),
        markup: live.querySelectorAll("img, script, b").length, ran: !!window.e2eRan,
        checked: document.getElementById("wlChecked").textContent, wx: [...document.querySelectorAll("#wlWx .feed-row")].map(row),
      };
    });
    const rowsText = s => s.rows.map(r => `${r.type} | ${r.title} | ${r.when} | ${r.href}`).join("; ");

    // Warnings, watches and statements all show; of the notices, only the urgent ones. Text is drawn as text
    {
      const p = await openWelcome(375, FEED);
      const why = await answered(p);
      const s = await readLive(p);
      const want = [
        "Warning | Wind warning in effect, on Environment Canada | Until 7:19 p.m. | https://weather.gc.ca/",
        "Statement | Special weather statement in effect, on Environment Canada |  | https://weather.gc.ca/",
        "Halifax Water | Boil water advisory <img src=x onerror=\"window.e2eRan=1\"> for part of Bedford | Dec. 16, 11:19 a.m. | /#article-boil-water-bedford",
        "Evacuation order | Evacuation order for one block | 1:05 p.m. | /#article-fire%2F1%3Fx",
      ].join("; ");
      ok(!why && s.heads.join(", ") === "Weather warnings, Urgent notices" && rowsText(s) === want, "welcome: the live block shows the warnings and only the urgent notices, each with its kind or status and time", why || rowsText(s));
      ok(!why && s.markup === 0 && !s.ran, "welcome: feed text is drawn as text, never as markup", why || `${s.markup} elements, ran ${s.ran}`);
      ok(!why && s.aria === "polite" && s.checked === "Checked at 1:19 p.m.", "welcome: the block is a polite live region, with the time it was checked", why || `${s.aria}; ${s.checked}`);
      ok(!why && s.wx.length === 1 && s.wx[0].type === "3°C" && s.wx[0].title === "Light Rainshower, feels like 1°C" && s.wx[0].when === "12:59 p.m." && s.wx[0].href === "https://weather.gc.ca/", "welcome: the weather shows under it", why || JSON.stringify(s.wx));
      const kept = await p.evaluate(() => ({ cookie: document.cookie, local: localStorage.length, session: sessionStorage.length }));
      const cookies = await p.cookies();
      ok(!p.e2eOther.length && !kept.cookie && !kept.local && !kept.session && !cookies.length, "welcome: no requests off the site but the fonts, no cookies and nothing stored", p.e2eOther.join(", ") || JSON.stringify(kept));

      // The 5-minute check, brought round at once: the same answer at a later time redraws nothing in the live region, only
      // the time it was checked; a new warning changes it
      const recheck = () => p.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" }); // a page in the background can read as hidden
        e2eSkip(5 * 60 * 1000 + 1000);
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await p.evaluate(() => { window.e2eMuts = 0; new MutationObserver(l => { window.e2eMuts += l.length; }).observe(document.getElementById("wlLive"), { childList: true, subtree: true, characterData: true, attributes: true }); });
      p.e2eFeed = { ...FEED, generatedAt: "2026-12-17T13:24:35-04:00" };
      await recheck();
      let again = await waitFor(p, () => document.getElementById("wlChecked").textContent === "Checked at 1:24 p.m.");
      const same = await p.evaluate(() => window.e2eMuts);
      ok(!again && p.e2eAsked === 2 && same === 0, "welcome: asking again with nothing new leaves the live region alone, and updates the time", again || `asked ${p.e2eAsked}, ${same} changes`);
      p.e2eFeed = { ...FEED, generatedAt: "2026-12-17T13:29:35-04:00", warnings: [...FEED.warnings, { kind: "Watch", title: "Rainfall watch in effect", until: null }] };
      await recheck();
      again = await waitFor(p, () => document.querySelectorAll("#wlLive .feed-row").length === 5);
      ok(!again && await p.evaluate(() => window.e2eMuts) > 0, "welcome: a new warning changes the live region", again);
      await p.close();
    }

    // None, a part we don't know, and no answer at all
    {
      const cases = [
        [NONE, s => s.text === "No weather warnings or urgent notices right now." && !s.rows.length && s.checked === "Checked at 1:19 p.m.", "with none, it says so, with the time checked"],
        [{ ...FEED, warnings: null, notices: [] }, s => s.text === "Weather warnings Weather warnings couldn't be checked just now. See Environment Canada. Urgent notices No urgent notices right now."
          && s.links.join(" ") === "https://weather.gc.ca/" && !/No weather warnings/.test(s.text), "with warnings null, it says they couldn't be checked, never none"],
        [{ ...FEED, warnings: [], notices: null }, s => s.text === "Weather warnings No weather warnings right now. Urgent notices Urgent notices couldn't be checked just now. See hfxALERT."
          && s.links.join(" ") === "https://halifax.ca/hfxalert", "with notices null, it says they couldn't be checked, never none"],
        ["fail", s => s.text === "We couldn't check for weather warnings and urgent notices just now. Check Environment Canada and hfxALERT directly."
          && s.links.join(" ") === "https://weather.gc.ca/ https://halifax.ca/hfxalert" && /^Tried at /.test(s.checked) && !s.wx.length, "when the feed fails, it says so and links to Environment Canada and hfxALERT"],
      ];
      for (const [feed, good, what] of cases) {
        const p = await openWelcome(375, feed);
        const why = await answered(p);
        const s = await readLive(p);
        ok(!why && good(s), `welcome: ${what}`, why || `${s.text} | ${s.links.join(" ")} | ${s.checked}`);
        await p.close();
      }
    }

    // With scripts off, the live block says it needs JavaScript and links to the sources; the rest of the page is there
    {
      const p = await openWelcome(375, FEED, { js: false });
      const s = await p.evaluate(() => ({ text: document.getElementById("wlLive").textContent.replace(/\s+/g, " ").trim(), links: [...document.querySelectorAll("#wlLive a")].map(a => a.getAttribute("href")), h1: document.querySelector("h1")?.textContent }));
      ok(/^Live warnings need JavaScript\./.test(s.text) && s.links.join(" ") === "https://weather.gc.ca/ https://halifax.ca/hfxalert" && s.h1 === "Stay close to Halifax." && p.e2eAsked === 0,
        "welcome: with scripts off, the live block says it needs JavaScript and links to the sources", JSON.stringify(s));
      await p.close();
    }

    // The page's parts, headings and landmarks, and no sideways scroll at 320 and 375 (a long headline, and the failed case)
    for (const w of [320, 375, 1280]) for (const feed of [FEED, "fail"]) {
      const long = feed === "fail" ? feed : { ...FEED, notices: [{ ...FEED.notices[1], headline: "Evacuation order for the whole block between Spring Garden Road and Sackville Street, including the Halifax Central Library and every building beside it" }] };
      const p = await openWelcome(w, long);
      const why = await answered(p);
      const s = await p.evaluate(() => {
        const main = document.querySelector("main"), header = document.querySelector("body > header");
        const href = sel => [...document.querySelectorAll(sel)].map(a => a.getAttribute("href"));
        // Links inside a sentence (the sources named in a message) are text, not targets of their own
        const small = [...document.querySelectorAll("main a:not(.wl-msg a), header a")].filter(a => { const r = a.getBoundingClientRect(); return r.width > 0 && r.height < 44; }).map(a => a.textContent.trim());
        const h1 = document.querySelector("h1").getBoundingClientRect();
        return {
          h1s: document.querySelectorAll("h1").length, h1: document.querySelector("h1")?.textContent,
          h2s: [...main.querySelectorAll("h2")].map(h => h.textContent).join(", "),
          landmarks: !!header && !!main && !!document.querySelector("body > footer"),
          gets: main.querySelectorAll(".wl-get li").length, hows: [...main.querySelectorAll(".wl-how h3")].map(h => h.textContent).join(", "),
          create: href('a[data-wl="create"]'), signin: href('a[data-wl="signin"]'), headerSignin: href("header .wl-signin"),
          straight: [...main.querySelectorAll("a")].filter(a => a.textContent === "Or go straight to TalkHalifax").map(a => a.getAttribute("href")),
          privacy: [...document.querySelectorAll("a")].some(a => a.getAttribute("href") === "/#privacy"),
          wide: document.documentElement.scrollWidth > innerWidth, small, clear: h1.top >= header.getBoundingClientRect().bottom,
        };
      });
      const at = `welcome ${w}${feed === "fail" ? ", failed feed" : ""}`;
      if (w === 375 && feed === FEED) {
        ok(!why && s.h1s === 1 && s.h1 === "Stay close to Halifax." && s.h2s === "Right now in Halifax, What you get, How we work, Join TalkHalifax" && s.landmarks,
          "welcome: one h1, the four sections in order, and header, main and footer", why || JSON.stringify(s));
        ok(s.gets === 7 && s.hows === "Facts come from the official source, AI is labelled as AI, A person approves the news, We keep little about you" && s.privacy,
          "welcome: What you get has its seven lines, How we work its four promises, with a link to Privacy", JSON.stringify(s));
        ok(s.create.join(" ") === "/#signup /#signup" && s.signin.join(" ") === "/#profile /#profile" && s.headerSignin.join(" ") === "/#profile" && s.straight.join(" ") === "/",
          "welcome: Create an account and Sign in, at the top and again at the end, go to the profile; Or go straight to TalkHalifax goes to /", JSON.stringify(s));
      }
      ok(!why && !s.wide && s.clear, `${at}: no sideways scroll, and the header covers nothing at the top`, why || JSON.stringify({ wide: s.wide, clear: s.clear }));
      ok(!s.small.length, `${at}: every link in the header and the page is at least 44px tall`, s.small.join(", "));
      await p.close();
    }

    // A tab left open overnight that can't reach the feed keeps the last answer, and says which day it was from
    {
      const p = await openWelcome(375, FEED);
      let why = await waitFor(p, () => /^Checked at /.test(document.getElementById("wlChecked").textContent));
      p.e2eFeed = "fail";
      await p.evaluate(() => { window.e2eSkip(18 * 36e5); document.dispatchEvent(new Event("visibilitychange")); });
      why = why || await waitFor(p, () => /Couldn't check again/.test(document.getElementById("wlChecked").textContent));
      const t = await p.evaluate(() => ({ checked: document.getElementById("wlChecked").textContent, rows: document.getElementById("wlLive").textContent.includes("Wind warning") }));
      ok(!why && /^Checked at [A-Z][a-z]+\.? \d+, .+\. Couldn't check again/.test(t.checked) && t.rows, "welcome: after a night with no answer, the last warnings stay, dated", why || JSON.stringify(t));
      await p.close();
    }

    // On a phone the warnings come before the first sign-up; from 1024px they sit beside it
    for (const w of [375, 1280]) {
      const p = await openWelcome(w, NONE);
      const o = await p.evaluate(() => { const top = s => document.querySelector(s).getBoundingClientRect(); return { now: top("#wlNow").top, join: top(".wl-join-top").top, nowLeft: top("#wlNow").left, joinLeft: top(".wl-join-top").left, dom: !!(document.getElementById("wlNow").compareDocumentPosition(document.querySelector(".wl-join-top")) & Node.DOCUMENT_POSITION_FOLLOWING) }; });
      ok(o.dom && (w < 1024 ? o.now < o.join : o.nowLeft > o.joinLeft), `welcome: at ${w}px the warnings come ${w < 1024 ? "before" : "beside"} the first sign-up`, JSON.stringify(o));
      await p.close();
    }

    // Sign in lands on the profile's Sign in tab, and Create an account on its Create account tab (#signup)
    for (const which of ["signin", "create"]) {
      const p = await openWelcome(375, NONE);
      let why = await tryClick(p, `.wl-join-top a[data-wl="${which}"]`);
      why = why || await waitFor(p, () => location.pathname === "/" && location.hash === "#profile" && document.getElementById("profile")?.hidden === false && !!document.querySelector('#profile [data-mode="login"]'));
      const want = which === "signin" ? "login:true signup:false" : "login:false signup:true";
      const tabs = await p.evaluate(() => [...document.querySelectorAll("#profile [data-mode]")].map(b => `${b.dataset.mode}:${b.getAttribute("aria-selected")}`).join(" "));
      ok(!why && tabs === want, `welcome: ${which === "signin" ? "Sign in lands on the profile's Sign in tab" : "Create an account lands on the profile's Create account tab"}`, why || tabs);
      await p.close();
    }

    // The service worker: a visit to /welcome is saved under its own name and leaves the app's saved "/" alone. Offline, each
    // opens as itself: /welcome as the landing page (its live block says it couldn't check), / as the app
    {
      const ctx = await browser.createBrowserContext();
      let worker = null;
      try {
        const p = await ctx.newPage();
        p.on("pageerror", e => errors.push(`/welcome through the service worker: ${e.message}`));
        await p.setViewport({ width: 375, height: 812, isMobile: true, hasTouch: true });
        await p.goto(`${B}/`, { waitUntil: "load" });
        let why = await waitFor(p, () => !!navigator.serviceWorker?.controller);
        await p.goto(`${B}/?again`, { waitUntil: "load" }); // through the worker, so "/" is saved
        const saved = () => p.evaluate(async () => {
          const shell = (await caches.keys()).find(n => n.endsWith("-shell"));
          const c = shell ? await caches.open(shell) : null;
          const text = async k => { const r = c ? await c.match(k) : null; return r ? await r.text() : ""; };
          return { shell, app: await text("/"), welcome: await text("/welcome") };
        });
        const before = await saved();
        const res = await p.goto(`${B}/welcome`, { waitUntil: "load" });
        why = why || await waitFor(p, () => document.querySelector("h1")?.textContent === "Stay close to Halifax.");
        // A deliberate pause, not a wait for data: it gives a wrong save time to happen, so finding none proves none was made
        await wait(300);
        const after = await saved();
        ok(!why && res?.fromServiceWorker() === true && /^th-v10-/.test(after.shell ?? "") && before.app.includes("<title>TalkHalifax</title>") && after.app === before.app && after.welcome.includes(`<title>${TITLE}</title>`),
          "welcome: through the service worker, /welcome is saved under its own name and the app's saved page is untouched", why || `${after.shell}; app ${before.app.length} then ${after.app.length}; welcome ${after.welcome.length}`);

        const target = await ctx.waitForTarget(t => t.type() === "service_worker" && t.url() === `${B}/sw.js`, { timeout: 5000 });
        worker = await target.createCDPSession();
        await worker.send("Network.enable");
        await worker.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await p.setOfflineMode(true);
        await p.goto(`${B}/welcome?offline`, { waitUntil: "load" });
        let off = await waitFor(p, () => document.querySelector("h1")?.textContent === "Stay close to Halifax." && /couldn't check/.test(document.getElementById("wlLive")?.textContent ?? ""));
        ok(!off && !await p.evaluate(() => !!document.getElementById("home")), "welcome: offline, /welcome opens as the landing page, saying it couldn't check", off);
        await p.goto(`${B}/?offline`, { waitUntil: "load" });
        off = await waitFor(p, () => !!document.getElementById("home") && !document.getElementById("wlLive"));
        ok(!off, "welcome: offline after visiting /welcome, / still opens as the app", off);
      } catch (e) { ok(false, "welcome: the service worker checks ran", String(e?.message ?? e).split("\n")[0]); }
      await worker?.detach().catch(() => {});
      await ctx.close().catch(() => {});
    }
  }

  ok(!errors.length, "no script errors", errors.slice(0, 5).join("; "));

  // An open page reports its anonymous counts
  {
    const p = await browser.newPage();
    const report = p.waitForResponse(r => r.url().endsWith("/api/stats"), { timeout: 8000 }).catch(() => null);
    await p.goto(`${B}/#home`, { waitUntil: "load" });
    const r = await report;
    ok(r?.status() === 204, "an open page reports its anonymous counts", r ? `HTTP ${r.status()}` : "no report");
    const stored = await p.evaluate(() => JSON.stringify({ ...localStorage }) + document.cookie);
    ok(!/[a-f0-9]{24}/.test(stored), "the counting id isn't saved in the browser");
    await p.close();
  }

  // A reset link checks its token without putting it in a URL
  {
    const p = await browser.newPage();
    const urls = [];
    p.on("request", r => urls.push(r.url().split("#")[0])); // The part after # is never sent to the server
    await p.goto(`${B}/#reset-e2e-bad-token`, { waitUntil: "load" });
    await p.waitForFunction(() => /expired or was already used/.test(document.querySelector("#reset")?.innerText || ""), { timeout: 8000 }).catch(() => {});
    ok(/expired or was already used/.test(await p.evaluate(() => document.querySelector("#reset")?.innerText || "")), "a bad reset link says so");
    ok(!urls.some(u => u.includes("e2e-bad-token")), "a reset token never appears in a request's URL");
    await p.close();
  }

  // The API by plain requests, on its own throwaway rows: what each route answers today, signed out, as a member and as a
  // moderator. Read-only checks first, then the ones that change things, account deletion last. Labels never carry a session or a reset link.
  {
    const call = (method, path, { as, origin = B, json: body, ct = body !== undefined ? "application/json" : undefined } = {}) => fetch(B + path, { method, headers: { ...(origin ? { origin } : {}), ...(ct ? { "content-type": ct } : {}), ...(as ? { cookie: `th_session=${as}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const api = async (method, path, opts) => { const r = await call(method, path, opts); return { status: r.status, cookie: r.headers.get("set-cookie") || "", body: await r.json().catch(() => null) }; };
    const http = r => `HTTP ${r.status}`;
    const MOD = "s_e2e_mod", MEMBER = "s_e2e_member", GONE = "s_e2e_delete";
    let r;

    r = await api("GET", "/api/nope");
    ok(r.status === 404 && r.body?.error === "Not found", "api: an unknown /api/ path is 404", http(r));
    // AdminApi has no public address: every guess at one is 404 on the main Worker, read or write
    for (const path of ["/internal/x", "/internal/summary", "/admin-api", "/admin-api/summary", "/api/admin", "/api/admin/summary", "/api/adminx", "/api/admin-api/jobs"]) for (const method of ["GET", "POST"]) {
      r = await api(method, path, method === "POST" ? { json: {} } : {});
      ok(r.status === 404, `api: ${method} ${path} is 404 (no public path reaches AdminApi)`, http(r));
    }

    // Who's signed in
    r = await api("GET", "/api/me");
    ok(r.status === 200 && r.body?.user === null && r.body?.providers?.password === true, "api: /api/me signed out has no user, and offers password sign-in", http(r));
    r = await api("GET", "/api/me", { as: MEMBER });
    const me = r.body?.user;
    ok(r.status === 200 && me?.id === "u_e2e_member" && me.role === "member" && me.banned === false && me.password === true && me.name === "E2E Member" && typeof me.avatarUrl === "string", "api: /api/me as a member", http(r));
    r = await api("GET", "/api/me", { as: MOD });
    ok(r.status === 200 && r.body?.user?.role === "moderator", "api: /api/me as a moderator", http(r));
    r = await api("GET", "/api/me", { as: "s_e2e_expired" });
    ok(r.status === 200 && r.body?.user === null, "api: an expired session is signed out", http(r));
    r = await api("PUT", "/api/me", { as: MEMBER, json: {} });
    ok(r.status === 404, "api: PUT /api/me (today: 404, not 405, JOB-10 may change)", http(r));

    r = await api("GET", "/api/me/messages");
    ok(r.status === 401, "api: /api/me/messages signed out is 401", http(r));
    r = await api("GET", "/api/me/messages", { as: MEMBER });
    const msg = r.body?.messages?.find(m => m.id === "m_e2e_mine");
    ok(r.status === 200 && msg?.storyId === "e2e-developing" && msg.headline === "A story still developing" && !r.body.messages.some(m => m.id === "m_e2e_other"), "api: /api/me/messages lists a member's own messages, with the story", http(r));
    ok(r.body?.stats?.messages === 1 && r.body?.stats?.rooms === 1, "api: and counts them", JSON.stringify(r.body?.stats));
    r = await api("POST", "/api/me/messages", { as: MEMBER });
    ok(r.status === 200, "api: POST /api/me/messages (today: 200, no method check, JOB-10 may change)", http(r));

    // Stories
    r = await api("GET", "/api/stories");
    const ids = (r.body?.stories || []).map(s => s.id);
    ok(r.status === 200 && ["e2e-developing", "e2e-article", "e2e-api-archived"].every(id => ids.includes(id)), "api: /api/stories lists developing and archived stories", http(r));
    ok(!ids.includes("e2e-api-draft"), "api: /api/stories leaves out drafts");
    // #215: a notice we've stopped updating (archived) says so, whatever its saved label and schedule; a current one is untouched
    const timed = r.body?.stories?.find(s => s.id === "e2e-notice-superseded"), untimed = r.body?.stories?.find(s => s.id === "e2e-notice");
    ok(timed?.stage === "archived" && timed.statusLabel === "No longer updated" && timed.startsAt === hoursBefore(5) && timed.endsAt === hoursBefore(1), "api: an archived notice says No longer updated, with its times", JSON.stringify([timed?.statusLabel, timed?.startsAt, timed?.endsAt]));
    ok(untimed?.statusLabel === "" && untimed.startsAt === null && untimed.endsAt === null, "api: a notice without times keeps its label, with null times", JSON.stringify([untimed?.statusLabel, untimed?.startsAt, untimed?.endsAt]));
    r = await api("POST", "/api/stories");
    ok(r.status === 200, "api: POST /api/stories (today: 200, no method check, JOB-10 may change)", http(r));
    r = await api("GET", "/api/stories/e2e-article");
    const one = r.body?.story;
    ok(r.status === 200 && one?.id === "e2e-article" && one.stage === "archived" && ["body", "facts", "means", "actions"].every(k => Array.isArray(one[k])), "api: one story comes with its body, facts, points and actions", http(r));
    r = await api("GET", "/api/stories/e2e-nope");
    ok(r.status === 404, "api: an unknown story is 404", http(r));
    r = await api("GET", "/api/stories/e2e-api-draft");
    ok(r.status === 404, "api: a draft is 404 to readers", http(r));
    r = await api("POST", "/api/stories/e2e-article");
    ok(r.status === 200, "api: POST /api/stories/:id (today: 200, no method check, JOB-10 may change)", http(r));

    // Likes: reading. e2e-api-archived is an article with one seeded like, by u_e2e_other
    const LIKED = "e2e-api-archived";
    const likesIn = (body, id) => (body?.stories || []).find(s => s.id === id)?.likes;
    r = await api("GET", "/api/stories");
    const allLikes = (r.body?.stories || []).map(s => s.likes);
    ok(r.status === 200 && allLikes.length > 0 && allLikes.every(l => Number.isInteger(l?.count) && l.mine === false), "api: signed out, every story in /api/stories has likes, none of them mine", http(r));
    ok(JSON.stringify(likesIn(r.body, LIKED)) === '{"count":1,"mine":false}', "api: /api/stories counts the seeded like", JSON.stringify(likesIn(r.body, LIKED)));
    r = await api("GET", "/api/stories", { as: MEMBER });
    ok(r.status === 200 && JSON.stringify(likesIn(r.body, LIKED)) === '{"count":1,"mine":false}', "api: as a member who hasn't liked it, mine is false", JSON.stringify(likesIn(r.body, LIKED)));
    r = await api("GET", "/api/stories", { as: "s_e2e_other" });
    ok(r.status === 200 && JSON.stringify(likesIn(r.body, LIKED)) === '{"count":1,"mine":true}', "api: as the reader who liked it, mine is true", JSON.stringify(likesIn(r.body, LIKED)));
    r = await api("GET", `/api/stories/${LIKED}`);
    ok(r.status === 200 && JSON.stringify(r.body?.story?.likes) === '{"count":1,"mine":false}', "api: one story has its likes, signed out", JSON.stringify(r.body?.story?.likes));
    r = await api("GET", `/api/stories/${LIKED}`, { as: MEMBER });
    ok(r.status === 200 && JSON.stringify(r.body?.story?.likes) === '{"count":1,"mine":false}', "api: one story as a member who hasn't liked it", JSON.stringify(r.body?.story?.likes));
    r = await api("GET", `/api/stories/${LIKED}`, { as: "s_e2e_other" });
    ok(r.status === 200 && JSON.stringify(r.body?.story?.likes) === '{"count":1,"mine":true}', "api: one story as the reader who liked it", JSON.stringify(r.body?.story?.likes));

    // Public profiles
    r = await api("GET", "/api/users/u_e2e_member");
    const pu = r.body;
    ok(r.status === 200 && pu?.user?.id === "u_e2e_member" && pu.user.role === "member" && pu.user.ai === false && typeof pu.stats?.messages === "number" && typeof pu.stats?.rooms === "number"
      && Array.isArray(pu.stories) && pu.stories.length === 0 && pu.mod === null, "api: a public profile, signed out, has no moderator tools", http(r));
    r = await api("GET", "/api/users/u_e2e_member", { as: MOD });
    ok(r.status === 200 && r.body?.mod?.banned === false && r.body.mod.password === true, "api: a moderator also sees ban and password status", http(r));
    r = await api("GET", "/api/users/u_e2e_member", { as: MEMBER });
    ok(r.status === 200 && r.body?.mod === null, "api: a member viewing their own profile gets no moderator tools", http(r));
    r = await api("GET", "/api/users/u_e2e_nope");
    ok(r.status === 404, "api: an unknown user is 404", http(r));
    r = await api("POST", "/api/users/u_e2e_member");
    ok(r.status === 200, "api: POST /api/users/:id (today: 200, no method check, JOB-10 may change)", http(r));

    // Anonymous counts (few calls: the limit is 60 a minute, and over it looks like success)
    const STATS = { sid: "0123456789abcdef", shown: ["e2e-developing"], opened: [] };
    r = await api("POST", "/api/stats", { json: STATS });
    ok(r.status === 204, "api: /api/stats takes a same-origin JSON report", http(r));
    r = await api("POST", "/api/stats", { json: STATS, origin: null });
    ok(r.status === 400, "api: /api/stats refuses a report without an origin", http(r));
    r = await api("POST", "/api/stats", { json: STATS, ct: "text/plain" });
    ok(r.status === 400, "api: /api/stats refuses a report that isn't JSON", http(r));
    r = await api("POST", "/api/stats", { json: { sid: "x" } });
    ok(r.status === 400, "api: /api/stats refuses a bad counting id", http(r));
    r = await api("GET", "/api/stats");
    ok(r.status === 404, "api: GET /api/stats (today: 404, not 405, JOB-10 may change)", http(r));

    // Routes handed off to other modules, one smoke check each
    r = await api("GET", "/api/weather");
    ok(r.status === 200 && !!r.body?.weather && typeof r.body.weather === "object", "api: /api/weather answers with the weather", http(r));
    r = await api("GET", "/api/alerts");
    ok(r.status === 200 && !!r.body && "alerts" in r.body, "api: /api/alerts answers", http(r));
    r = await api("GET", "/api/transit/nope");
    ok(r.status === 404, "api: an unknown transit feed is 404", http(r));
    r = await api("GET", "/api/transit");
    ok(r.status === 404, "api: /api/transit without a slash (today: 404, JOB-10 may change)", http(r));
    r = await api("GET", "/api/events");
    ok(r.status === 503, "api: GET /api/events with no events (today: 503)", http(r));
    r = await api("GET", "/api/events/ingest");
    ok(r.status === 405, "api: GET /api/events/ingest (today: 405, as is a wrong method on /api/stories/:id/like)", http(r));
    r = await api("POST", "/api/events/ingest", { json: {} });
    ok(r.status === 401, "api: /api/events/ingest without its token is 401", http(r));
    // #192: the device feed. Every documented key and no other, at every level; events are null because this run has none
    {
      const get = (method, headers = {}) => fetch(`${B}/api/device/v1`, { method, headers });
      const keys = o => Object.keys(o ?? {}).join(" ");
      const first = await get("GET"), tag = first.headers.get("etag") ?? "", d = await first.json().catch(() => null);
      ok(first.status === 200 && first.headers.get("access-control-allow-origin") === "*" && first.headers.get("access-control-expose-headers") === "etag" && first.headers.get("cache-control") === "public, max-age=15" && !first.headers.get("set-cookie"), "api: /api/device/v1 answers, for any page, cacheable for 15 seconds since a part (events) is missing", `${http(first)} ${first.headers.get("cache-control")}`);
      ok(d?.v === 1 && keys(d) === "v generatedAt weather warnings notices events updatedAt" && keys(d.updatedAt) === "weather warnings notices events"
        && keys(d.weather) === "tempC feelsLikeC condition icon night observedAt"
        && d.warnings?.length === 2 && d.warnings.every(w => keys(w) === "kind title until")
        && d.notices?.length > 0 && d.notices.length <= 8 && d.notices.every(n => keys(n) === "id section status headline urgent publishedAt startsAt endsAt"), "api: /api/device/v1 has exactly the documented keys", JSON.stringify(d));
      ok(d?.events === null && d.updatedAt?.events === null && d.notices?.[0]?.id === "hw-e2e-boil" && d.notices[0].urgent === true && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d-0[34]:00$/.test(d.generatedAt), "api: the device feed says null for events it never had, puts the urgent notice first, and uses Halifax time", JSON.stringify([d?.events, d?.notices?.[0], d?.generatedAt]));
      const again = await get("GET", { "if-none-match": `"other", ${tag}` });
      ok(/^W\/"[0-9a-f]+"$/.test(tag) && again.status === 304 && await again.text() === "" && again.headers.get("etag") === tag, "api: the device feed revalidates with an empty 304", `${http(again)} ${tag}`);
      const post = await get("POST");
      ok(post.status === 405 && post.headers.get("allow") === "GET, HEAD", "api: the device feed refuses POST, and says what it allows", http(post));
    }
    r = await api("GET", "/api/push");
    ok(r.status === 200 && typeof r.body?.enabled === "boolean" && r.body?.kinds?.length === 6, "api: /api/push gives its switch and six kinds", http(r));
    r = await api("POST", "/api/push/subscribe", { json: {}, origin: null });
    ok(r.status === 400, "api: /api/push/subscribe refuses a request without an origin", http(r));
    r = await api("GET", "/api/push");
    ok(r.status === 200 && r.body?.enabled === false, "api: the e2e Worker runs with alerts switched off (no VAPID keys)", http(r));
    r = await api("POST", "/api/push/unsubscribe", { json: { endpoint: "https://fcm.googleapis.com/fcm/send/e2e-not-subscribed" } });
    ok(r.status === 200 && JSON.stringify(r.body) === '{"ok":true}', "api: /api/push/unsubscribe with alerts switched off answers 200 {ok:true}, for an endpoint that isn't subscribed", http(r));
    r = await api("POST", "/api/push/unsubscribe", { json: null });
    ok(r.status === 200 && JSON.stringify(r.body) === '{"ok":true}', "api: /api/push/unsubscribe treats a JSON null body as {} (200 {ok:true})", http(r));
    r = await api("PUT", "/api/newsroom/stories/e2e-nope", { json: {} });
    ok(r.status === 401 && r.body?.error === "Unauthorized", "api: the newsroom API without its token is 401", http(r));

    // Comments: reading
    const COMMENTS = "/api/stories/e2e-api-archived/comments";
    r = await api("GET", COMMENTS);
    const seeded = r.body?.comments?.find(c => c.id === "c_e2e_mine");
    ok(r.status === 200 && !!seeded && ["id", "parentId", "uid", "text", "at", "name"].every(k => k in seeded), "api: an archived story lists its comments", http(r));
    r = await api("GET", "/api/stories/e2e-nope/comments");
    ok(r.status === 200 && Array.isArray(r.body?.comments) && r.body.comments.length === 0, "api: GET comments for unknown story (today: 200 empty, not 404, JOB-10 may change)", http(r));

    // Comments: posting
    r = await api("PUT", COMMENTS, { as: MEMBER, json: { text: "A put." } });
    ok(r.status === 400, "api: PUT on /api/stories/:id/comments (today: 400, not 405, JOB-10 may change)", http(r));
    r = await api("POST", COMMENTS, { as: MEMBER, json: { text: "No origin." }, origin: null });
    ok(r.status === 400, "api: a comment without an origin is refused", http(r));
    r = await api("POST", COMMENTS, { json: { text: "Signed out." } });
    ok(r.status === 401, "api: a comment signed out is 401", http(r));
    r = await api("POST", "/api/stories/e2e-developing/comments", { as: MEMBER, json: { text: "Too early." } });
    ok(r.status === 409, "api: a developing story takes no comments", http(r));
    r = await api("POST", "/api/stories/e2e-notice/comments", { as: MEMBER, json: { text: "On a notice." } });
    ok(r.status === 404, "api: a notice takes no comments", http(r));
    r = await api("POST", "/api/stories/e2e-nope/comments", { as: MEMBER, json: { text: "Nowhere." } });
    ok(r.status === 404, "api: a comment on an unknown story is 404", http(r));
    r = await api("POST", COMMENTS, { as: MEMBER, json: { text: "" } });
    ok(r.status === 400, "api: an empty comment is refused", http(r));
    r = await api("POST", COMMENTS, { as: MEMBER, json: { text: "A plain e2e comment." } });
    const posted = r.body?.comment;
    ok(r.status === 200 && /^c_/.test(posted?.id || "") && posted.uid === "u_e2e_member" && posted.text === "A plain e2e comment.", "api: a member comments on an archived story", http(r));

    // Comments: deleting
    r = await api("DELETE", "/api/comments/c_e2e_mine", { as: MEMBER, origin: null });
    ok(r.status === 400, "api: deleting a comment without an origin is refused", http(r));
    r = await api("DELETE", "/api/comments/c_e2e_mine");
    ok(r.status === 401, "api: DELETE /api/comments/:id without content-type passes the origin check (originMatches)", http(r));
    r = await api("DELETE", "/api/comments/c_nope", { as: MEMBER });
    ok(r.status === 404, "api: deleting an unknown comment is 404", http(r));
    r = await api("DELETE", "/api/comments/c_e2e_other", { as: MEMBER });
    ok(r.status === 403, "api: a member can't delete someone else's comment", http(r));
    r = await api("DELETE", "/api/comments/c_e2e_mine", { as: MEMBER });
    ok(r.status === 200 && r.body?.ok === true, "api: a member deletes their own comment", http(r));
    r = await api("GET", COMMENTS);
    ok(r.status === 200 && Array.isArray(r.body?.comments) && !r.body.comments.some(c => c.id === "c_e2e_mine"), "api: and it's no longer listed", http(r));
    r = await api("DELETE", "/api/comments/c_e2e_other", { as: MOD });
    ok(r.status === 200 && r.body?.ok === true, "api: a moderator deletes anyone's comment", http(r));
    r = await api("GET", "/api/comments/c_e2e_other");
    ok(r.status === 404, "api: GET /api/comments/:id (today: 404, not 405, JOB-10 may change)", http(r));

    // Likes: liking and taking it back, on the archived API article (one seeded like by u_e2e_other). No body, so no content type
    const LIKE = id => `/api/stories/${id}/like`;
    const likesAre = (want) => JSON.stringify(r.body) === JSON.stringify({ likes: want });
    r = await api("GET", LIKE(LIKED), { as: MEMBER });
    ok(r.status === 405 && r.body?.error === "Method not allowed", "api: GET on /api/stories/:id/like is 405", http(r));
    r = await api("PUT", LIKE(LIKED), { as: MEMBER, origin: null });
    ok(r.status === 400 && r.body?.error === "Bad request", "api: a like without an origin is refused", http(r));
    r = await api("PUT", LIKE(LIKED));
    ok(r.status === 401 && r.body?.error === "Sign in to like stories.", "api: a like signed out is 401", http(r));
    r = await api("PUT", LIKE(LIKED), { as: "s_e2e_likeban" });
    ok(r.status === 403 && r.body?.error === "Your account can't like stories right now.", "api: a banned account can't like", http(r));
    r = await api("PUT", LIKE("e2e-nope"), { as: MEMBER });
    ok(r.status === 404 && r.body?.error === "Story not found.", "api: a like on an unknown story is 404", http(r));
    r = await api("PUT", LIKE("e2e-api-draft"), { as: MEMBER });
    ok(r.status === 404 && r.body?.error === "Story not found.", "api: a like on a draft is 404", http(r));
    r = await api("PUT", LIKE("e2e-notice"), { as: MEMBER });
    ok(r.status === 404 && r.body?.error === "Story not found.", "api: a notice can't be liked (404), only articles", http(r));
    r = await api("PUT", LIKE(LIKED), { as: MEMBER });
    ok(r.status === 200 && likesAre({ count: 2, mine: true }), "api: a member likes an article, and gets the new count", `${http(r)} ${JSON.stringify(r.body)}`);
    r = await api("PUT", LIKE(LIKED), { as: MEMBER });
    ok(r.status === 200 && likesAre({ count: 2, mine: true }), "api: liking it again changes nothing", `${http(r)} ${JSON.stringify(r.body)}`);
    r = await api("GET", "/api/stories", { as: MEMBER });
    ok(r.status === 200 && JSON.stringify(likesIn(r.body, LIKED)) === '{"count":2,"mine":true}', "api: and /api/stories shows the like as the member's", JSON.stringify(likesIn(r.body, LIKED)));
    r = await api("DELETE", LIKE(LIKED), { as: MEMBER });
    ok(r.status === 200 && likesAre({ count: 1, mine: false }), "api: a member takes the like back", `${http(r)} ${JSON.stringify(r.body)}`);
    r = await api("DELETE", LIKE(LIKED), { as: MEMBER });
    ok(r.status === 200 && likesAre({ count: 1, mine: false }), "api: taking it back again changes nothing", `${http(r)} ${JSON.stringify(r.body)}`);
    r = await api("DELETE", LIKE(LIKED), { as: MEMBER, origin: null });
    ok(r.status === 400 && r.body?.error === "Bad request", "api: taking a like back without an origin is refused", http(r));
    r = await api("DELETE", LIKE(LIKED));
    ok(r.status === 401 && r.body?.error === "Sign in to like stories.", "api: DELETE /api/stories/:id/like signed out, with no content-type, passes the origin check and is 401", http(r));

    // Reports: filing
    r = await api("POST", "/api/reports", { as: MEMBER, json: { kind: "message", id: "m_e2e_other" }, origin: null });
    ok(r.status === 400, "api: a report without an origin is refused", http(r));
    r = await api("POST", "/api/reports", { json: { kind: "message", id: "m_e2e_other" } });
    ok(r.status === 401, "api: a report signed out is 401", http(r));
    r = await api("POST", "/api/reports", { as: MEMBER, json: { kind: "bogus", id: "x" } });
    ok(r.status === 400, "api: a report of an unknown kind is refused", http(r));
    r = await api("POST", "/api/reports", { as: MEMBER, json: { kind: "comment", id: "c_nope" } });
    ok(r.status === 404, "api: a report of an unknown comment is 404", http(r));
    r = await api("POST", "/api/reports", { as: MEMBER, json: { kind: "message", id: "m_e2e_mine" } });
    ok(r.status === 400, "api: a member can't report their own message", http(r));
    r = await api("POST", "/api/reports", { as: MEMBER, json: { kind: "message", id: "m_e2e_other" } });
    ok(r.status === 200 && r.body?.ok === true, "api: a member reports someone else's message", http(r));

    // Reports: the moderators' list
    r = await api("GET", "/api/reports");
    ok(r.status === 403, "api: signed out on GET /api/reports (today: 403, not 401, JOB-9 or JOB-10 may change)", http(r));
    r = await api("GET", "/api/reports", { as: MEMBER });
    ok(r.status === 403, "api: a member can't list reports", http(r));
    r = await api("GET", "/api/reports", { as: MOD });
    const reported = (r.body?.reports || []).map(x => x.id);
    ok(r.status === 200 && reported.includes("c_e2e_seeded") && reported.includes("m_e2e_other"), "api: a moderator lists open reports by reported item", http(r));
    r = await api("DELETE", "/api/reports", { as: MOD });
    ok(r.status === 200 && Array.isArray(r.body?.reports), "api: DELETE /api/reports as moderator (today: 200 list, no method check, JOB-10 may change)", http(r));

    // Reports: acting on one
    r = await api("POST", "/api/reports/c_e2e_seeded", { as: MOD, json: { action: "dismiss" }, origin: null });
    ok(r.status === 400, "api: acting on a report without an origin is refused", http(r));
    r = await api("POST", "/api/reports/c_e2e_seeded", { as: MEMBER, json: { action: "dismiss" } });
    ok(r.status === 403, "api: a member can't act on a report", http(r));
    r = await api("POST", "/api/reports/c_e2e_seeded", { json: { action: "dismiss" } });
    ok(r.status === 403, "api: signed out on POST /api/reports/:id (today: 403, not 401, JOB-9 or JOB-10 may change)", http(r));
    r = await api("POST", "/api/reports/c_e2e_seeded", { as: MOD, json: { action: "nope" } });
    ok(r.status === 400, "api: an unknown report action is refused", http(r));
    r = await api("POST", "/api/reports/r_e2e_1", { as: MOD, json: { action: "dismiss" } });
    ok(r.status === 409, "api: /api/reports/:id takes the reported item's id, not the report's (today: report id gives 409)", http(r));
    r = await api("POST", "/api/reports/c_e2e_seeded", { as: MOD, json: { action: "dismiss" } });
    ok(r.status === 200 && r.body?.ok === true, "api: a moderator dismisses a report", http(r));
    r = await api("POST", "/api/reports/c_e2e_seeded", { as: MOD, json: { action: "dismiss" } });
    ok(r.status === 409, "api: a report already handled is 409", http(r));
    r = await api("POST", "/api/reports/m_e2e_other", { as: MOD, json: { action: "remove" } });
    ok(r.status === 200 && r.body?.ok === true, "api: a moderator removes a reported message", http(r));
    r = await api("POST", "/api/reports/x_nope", { as: MOD, json: { action: "dismiss" } });
    ok(r.status === 409, "api: unknown report target (today: 409, not 404, JOB-10 may change)", http(r));
    r = await api("GET", "/api/reports/c_e2e_seeded", { as: MOD });
    ok(r.status === 404, "api: GET /api/reports/:id (today: 404, not 405, JOB-10 may change)", http(r));

    // Review: drafts the newsroom held back
    r = await api("GET", "/api/review");
    ok(r.status === 403, "api: signed out on GET /api/review (today: 403, not 401, JOB-9 or JOB-10 may change)", http(r));
    r = await api("GET", "/api/review", { as: MEMBER });
    ok(r.status === 403, "api: a member can't see drafts", http(r));
    r = await api("GET", "/api/review", { as: MOD });
    const draft = r.body?.drafts?.find(d => d.id === "e2e-api-draft");
    ok(r.status === 200 && Array.isArray(draft?.facts) && Array.isArray(draft?.body), "api: a moderator sees drafts, with facts and body", http(r));
    r = await api("POST", "/api/review", { as: MOD });
    ok(r.status === 200, "api: POST /api/review as moderator (today: 200, no method check, JOB-10 may change)", http(r));
    const REVIEW = id => `/api/stories/${id}/review`;
    r = await api("POST", REVIEW("e2e-api-draft"), { as: MOD, json: { action: "approve" }, origin: null });
    ok(r.status === 400, "api: reviewing without an origin is refused", http(r));
    r = await api("POST", REVIEW("e2e-api-draft"), { as: MEMBER, json: { action: "approve" } });
    ok(r.status === 403, "api: a member can't review", http(r));
    r = await api("POST", REVIEW("e2e-api-draft"), { json: { action: "approve" } });
    ok(r.status === 403, "api: signed out on POST /api/stories/:id/review (today: 403, not 401, JOB-9 or JOB-10 may change)", http(r));
    r = await api("POST", REVIEW("e2e-api-draft"), { as: MOD, json: { action: "nope" } });
    ok(r.status === 400, "api: an unknown review action is refused", http(r));
    r = await api("POST", REVIEW("e2e-nope"), { as: MOD, json: { action: "approve" } });
    ok(r.status === 409, "api: unknown draft on review (today: 409, not 404, JOB-10 may change)", http(r));
    r = await api("POST", REVIEW("e2e-api-draft"), { as: MOD, json: { action: "approve" } });
    ok(r.status === 200 && r.body?.ok === true, "api: a moderator approves a draft", http(r));
    r = await api("GET", "/api/stories/e2e-api-draft");
    ok(r.status === 200 && r.body?.story?.stage === "developing", "api: and it's published as developing", http(r));
    r = await api("POST", REVIEW("e2e-api-draft"), { as: MOD, json: { action: "approve" } });
    ok(r.status === 409, "api: a draft already approved is 409", http(r));
    r = await api("POST", REVIEW("e2e-api-draft2"), { as: MOD, json: { action: "discard" } });
    ok(r.status === 200 && r.body?.ok === true, "api: a moderator discards a draft", http(r));
    r = await api("GET", "/api/stories/e2e-api-draft2");
    ok(r.status === 404, "api: and readers never see it", http(r));
    r = await api("GET", REVIEW("e2e-api-draft"), { as: MOD });
    ok(r.status === 404, "api: GET /api/stories/:id/review (today: 404, not 405, JOB-10 may change)", http(r));

    // Stage: moving a story between Developing and Articles by hand
    const STAGE = id => `/api/stories/${id}/stage`;
    r = await api("POST", STAGE("e2e-api-archived"), { as: MOD, json: { stage: "developing" }, origin: null });
    ok(r.status === 400, "api: changing a stage without an origin is refused", http(r));
    r = await api("POST", STAGE("e2e-api-archived"), { as: MEMBER, json: { stage: "developing" } });
    ok(r.status === 403, "api: a member can't change a stage", http(r));
    r = await api("POST", STAGE("e2e-api-archived"), { json: { stage: "developing" } });
    ok(r.status === 403, "api: signed out on POST /api/stories/:id/stage (today: 403, not 401, JOB-9 or JOB-10 may change)", http(r));
    r = await api("POST", STAGE("e2e-api-archived"), { as: MOD, json: { stage: "nope" } });
    ok(r.status === 409, "api: bad stage on stage (today: 409, not 400, JOB-10 may change)", http(r));
    r = await api("POST", STAGE("e2e-nope"), { as: MOD, json: { stage: "developing" } });
    ok(r.status === 409, "api: unknown story on stage (today: 409, not 404, JOB-10 may change)", http(r));
    r = await api("POST", STAGE("e2e-api-archived"), { as: MOD, json: { stage: "developing" } });
    ok(r.status === 200 && r.body?.ok === true, "api: a moderator moves an article back to developing", http(r));
    r = await api("GET", "/api/stories/e2e-api-archived");
    ok(r.status === 200 && r.body?.story?.stage === "developing", "api: and it shows as developing", http(r));
    r = await api("POST", STAGE("e2e-api-archived"), { as: MOD, json: { stage: "developing" } });
    ok(r.status === 409, "api: moving a story to the stage it's in is 409", http(r));
    r = await api("POST", STAGE("e2e-api-archived"), { as: MOD, json: { stage: "archived" } });
    ok(r.status === 200 && r.body?.ok === true, "api: a moderator moves it down to Articles", http(r));
    r = await api("GET", "/api/stories/e2e-api-archived");
    ok(r.status === 200 && r.body?.story?.stage === "archived", "api: and it shows as archived", http(r));
    // #215: a notice too, there and back, so it ends as the seed had it
    const noticeNow = async () => { const s = (await api("GET", "/api/stories/e2e-notice-ended")).body?.story; return `${s?.stage}: ${s?.statusLabel}`; };
    r = await api("POST", STAGE("e2e-notice-ended"), { as: MEMBER, json: { stage: "developing" } });
    ok(r.status === 403 && await noticeNow() === "archived: No longer updated", "api: a member can't reopen a notice", http(r));
    r = await api("POST", STAGE("e2e-notice-ended"), { as: MOD, json: { stage: "developing" } });
    ok(r.status === 200 && await noticeNow() === "developing: ", "api: a moderator reopens a notice, with its own label back", http(r));
    r = await api("POST", STAGE("e2e-notice-ended"), { as: MOD, json: { stage: "archived" } });
    ok(r.status === 200 && await noticeNow() === "archived: No longer updated", "api: and closes it again", http(r));
    r = await api("GET", STAGE("e2e-api-archived"), { as: MOD });
    ok(r.status === 404, "api: GET /api/stories/:id/stage (today: 404, not 405, JOB-10 may change)", http(r));

    // Bans
    const BAN = id => `/api/users/${id}/ban`;
    r = await api("POST", BAN("u_e2e_ban"), { as: MOD, json: { banned: true }, origin: null });
    ok(r.status === 400, "api: banning without an origin is refused", http(r));
    r = await api("POST", BAN("u_e2e_ban"), { as: MEMBER, json: { banned: true } });
    ok(r.status === 403, "api: a member can't ban", http(r));
    r = await api("POST", BAN("u_e2e_ban"), { json: { banned: true } });
    ok(r.status === 403, "api: signed out on POST /api/users/:id/ban (today: 403, not 401, JOB-9 or JOB-10 may change)", http(r));
    r = await api("POST", BAN("u_e2e_nope"), { as: MOD, json: { banned: true } });
    ok(r.status === 404, "api: banning an unknown user is 404", http(r));
    r = await api("POST", BAN("u_e2e_mod"), { as: MOD, json: { banned: true } });
    ok(r.status === 400, "api: a moderator can't be banned", http(r));
    r = await api("POST", BAN("u_e2e_ban"), { as: MOD, json: { banned: true } });
    ok(r.status === 200 && r.body?.ok === true && r.body.banned === true, "api: a moderator bans a member", http(r));
    r = await api("GET", "/api/users/u_e2e_ban", { as: MOD });
    ok(r.status === 200 && r.body?.mod?.banned === true, "api: and the profile shows it to moderators", http(r));
    r = await api("POST", BAN("u_e2e_ban"), { as: MOD, json: { banned: false } });
    ok(r.status === 200 && r.body?.ok === true && r.body.banned === false, "api: a moderator lifts the ban", http(r));
    r = await api("GET", BAN("u_e2e_ban"), { as: MOD });
    ok(r.status === 404, "api: GET /api/users/:id/ban (today: 404, not 405, JOB-10 may change)", http(r));

    // Password reset links
    const RESET = id => `/api/users/${id}/reset`;
    r = await api("POST", RESET("u_e2e_reset"), { as: MOD, json: {}, origin: null });
    ok(r.status === 400, "api: a reset link without an origin is refused", http(r));
    r = await api("POST", RESET("u_e2e_reset"), { as: MEMBER, json: {} });
    ok(r.status === 403, "api: a member can't make a reset link", http(r));
    r = await api("POST", RESET("u_e2e_reset"), { json: {} });
    ok(r.status === 403, "api: signed out on POST /api/users/:id/reset (today: 403, not 401, JOB-9 or JOB-10 may change)", http(r));
    r = await api("POST", RESET("u_e2e_reset"), { as: MOD, json: {} });
    ok(r.status === 200 && typeof r.body?.url === "string" && r.body.url.startsWith(`${B}/#reset-`) && r.body.expiresIn === "1 hour", "api: a moderator makes a one-hour reset link for a password account", http(r));
    r = await api("POST", RESET("u_e2e_google"), { as: MOD, json: {} });
    ok(r.status === 400, "api: a Google account gets no reset link", http(r));
    r = await api("POST", RESET("u_e2e_nope"), { as: MOD, json: {} });
    ok(r.status === 400, "api: reset for unknown user (today: 400, not 404, JOB-10 may change)", http(r));
    r = await api("GET", RESET("u_e2e_reset"), { as: MOD });
    ok(r.status === 404, "api: GET /api/users/:id/reset (today: 404, not 405, JOB-10 may change)", http(r));

    // Deleting your own account, last
    r = await api("DELETE", "/api/me", { as: GONE, origin: null });
    ok(r.status === 400, "api: deleting an account without an origin is refused", http(r));
    r = await api("DELETE", "/api/me", { as: GONE, origin: "http://evil.example" });
    ok(r.status === 400, "api: deleting an account from another site is refused", http(r));
    r = await api("DELETE", "/api/me");
    ok(r.status === 401, "api: DELETE /api/me without content-type passes the origin check (originMatches)", http(r));
    r = await api("DELETE", "/api/me", { as: GONE });
    ok(r.status === 200 && r.body?.ok === true && r.cookie.includes("th_session=;") && r.cookie.includes("Max-Age=0") && !r.cookie.includes("Secure"), "api: a member deletes their account, and the session cookie is cleared with Max-Age=0 and no Secure on local http", http(r));
    r = await api("GET", "/api/me", { as: GONE });
    ok(r.status === 200 && r.body?.user === null, "api: the deleted account's session no longer works", http(r));
    r = await api("GET", "/api/users/u_e2e_delete");
    ok(r.status === 200 && r.body?.user?.name === "Deleted account", "api: the profile says Deleted account", http(r));
  }
} catch (e) {
  if (!(e instanceof StartupError)) throw e;
  console.error(e.message); // no Worker of this run's to check: the browser and API checks never ran, so never "All passed"
  startFailed = true;
} finally {
  await browser?.close().catch(() => {});
  stopServer();
  await waitExit();
  removeData();
}
if (startFailed) process.exit(1);
console.log(fails ? `\n${fails} failed` : "\nAll passed");
process.exit(fails ? 1 : 0);
