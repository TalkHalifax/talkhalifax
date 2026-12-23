// Retiring old notices. Runs on the cron (src/routes/cron-jobs.ts). A retired notice is stage 'archived': still readable,
// labelled "No longer updated", and out of the check-in queue, the device feed and push alerts.
//
// Two rules sit above the rest:
// - When unsure, keep. A source we couldn't read is never a sign that nothing changed, or that something ended.
// - Retiring says only that we've stopped updating the notice. Nothing here may say a thing was fixed, reopened, found or
//   restored.
import { readWarnings } from "./alerts";
import type { Env } from "./env";
import { type WaterListing, readWaterListing, waterId } from "./halifax-water";
import { addDays, halifaxDate, lastListed, listedDates } from "./notice-dates";
import { dangerEnded, personLocated, saysEnded, squash, warnsOfDanger } from "./notice-words";
import { customersOut, powerSummary, slugify } from "./sources";
import { LIVE_NOTICE, endLiveNotice, isUrgent } from "./stories";
import { tellEditor } from "./telegram";

const HOUR = 36e5, DAY = 24 * HOUR;
export const RETIRE_RULES = {
  ENDED_MS: DAY,               // after the last update to a notice that says it ended, or was replaced
  WATER_QUIET_MS: 3 * DAY,     // Halifax Water: nothing new from us or from them
  QUIET_MS: 14 * DAY,          // police notices, and any other without a date we can go by
  READS_APART_MS: 20 * 60_000, // between the two reads in a row that end a weather or outage notice
  OUTAGES_UNDER: 500,          // customers without power across the province
  WAITING_MS: 7 * DAY,         // an update this new, waiting for the editor, keeps its notice up
  MAX_ENDINGS: 100,            // weather and outage notices ended or replaced in one run; the next run does the rest
};

export interface NoticeRow {
  id: string; section: string; headline: string; dek: string; facts: string; body: string; actions: string; status_label: string;
  superseded_by: string | null; published_at: string; developing_since: string | null; last_newsroom_update: string | null;
  last_checkin_at: string | null; ends_at: string | null; version: number;
}

// ---------- what a notice is about ----------

const list = (json: string): unknown[] => { try { const v = JSON.parse(json || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const strings = (json = "") => list(json).filter((x): x is string => typeof x === "string").map(squash);
const factLines = (json = "") => list(json).filter((f): f is { k: string; v: string } => !!f && typeof f === "object").map(f => squash(`${f.k}: ${f.v}`));
/** A notice's words, as stored. Whatever wasn't read counts as not said. */
export interface Words { id: string; headline: string; section?: string; dek?: string; facts?: string; body?: string; actions?: string }
const POLICE = /\b(police|rcmp)\b/i;
const isPolice = (s: Words) => s.id.startsWith("rcmp-") || POLICE.test(s.section ?? "");
const isWater = (s: Words) => s.id.startsWith("hw-") || s.section?.toLowerCase() === "halifax water";

// Many notices about a missing person never say "missing": "police seek help finding …, 54, last seen Nov. 20"
const PERSON = "(?:person|people|man|men|woman|women|boy|girl|teen\\w*|youth|child|children|senior|hiker|swimmer|boater|fisherman|kayaker)";
const MISSING_CLEAR = new RegExp([
  `\\bmissing\\b[^.!?]{0,40}\\b${PERSON}\\b`, `\\b${PERSON}\\b[^.!?]{0,40}\\b(?:is|was|been|went|gone|reported|still|remains?) missing\\b`,
  "(?:\\bnot|n['’]t) been (?:seen|heard from)\\b", "\\b(?:silver|amber) alert\\b", "\\bvulnerable (?:missing|person)\\b",
  "\\bconcern\\w* (?:for|about)\\b[^.!?]{0,60}\\b(?:safety|well[- ]?being|welfare)\\b",
].join("|"), "i");
const LAST_SEEN = /\blast (seen|heard from)\b/i;
// In a notice about a crime, "last seen leaving in a red vehicle" is a suspect or a victim, unless someone is being looked for
const CRIME = /\b(shoot\w*|shots?|gun\w*|handguns?|firearms?|weapons?|homicides?|murder\w*|robber\w*|robbed|assault\w*|stabb\w*|thefts?|thie(f|ves)|stolen|burglar\w*|break[- ]?ins?|break and enter|home invasion|carjack\w*|arson|fraud|hit[- ]and[- ]run|charged|charges|arrest\w*)\b/i;
const LOOKED_FOR = new RegExp(`\\b(?:disappear\\w*|abduct\\w*|kidnap\\w*)\\b|\\b(?:sought|seek\\w*|search\\w*|look(?:ing)? for|find\\w*|locat(?:e|ing))\\b[^!?]{0,80}\\b${PERSON}\\b|\\b${PERSON}\\b[^!?]{0,80}\\b(?:sought|searched for)\\b`, "i");
const SEEKING = new RegExp([
  "\\b(?:help|assist\\w*|appeal\\w*|public|information|tips)\\b[^!?]{0,80}\\b(?:find|finding|locat(?:e|ing)|search(?:ing)? for)\\b",
  `\\b(?:look|search)(?:ing|es|s)? for\\b[^!?]{0,80}(?:\\b${PERSON}\\b|,\\s*(?:aged?\\s+)?\\d{1,3}\\b|\\b\\d{1,3}[- ]year[- ]old\\b)`, "\\bwhereabouts\\b",
].join("|"), "i");
// Outside police notices the public is asked for all sorts of help, so it has to say someone, by a person word or an age
const SEEKING_SOMEONE = new RegExp(`\\b(?:find|finding|locat(?:e|ing)|(?:look|search)(?:ing|es|s)? for|whereabouts of)\\b[^!?]{0,60}(?:\\b(?!people\\b)${PERSON}\\b(?![- ]?(?:care|friendly|programs?|cent(?:re|er)s?|services?|activit\\w*|housing|jobs?|spaces?|safety|seats?)\\b)|,\\s*(?:aged?\\s+)?\\d{1,3}(?=$|[,;]|\\.\\s|\\.$|\\s+(?:last|who|was|is|has|from|of|missing)\\b)|\\b\\d{1,3}[- ]year[- ]old\\b)`, "i");
const WANTED =/\b(wanted|warrants?|suspects?|stolen|fugitive)\b/i;
// Police releases often close with "anyone with information that could help find the driver"
const NOT_A_PERSON = /\b(drivers?|vehicles?|trucks?|cars?|owners?|witness(es)?)\b/i;
const sentences = (s: string) => s.split(/(?<=[.!?])\s+(?=[A-Z])/);

/** Whether a notice is, or may be, about a missing person. Wide on purpose: a wrong yes only means it's never retired by
 *  age and is checked first. Shared by the rules here and the check-in queue. */
export function isMissingPerson(s: Words): boolean {
  if (LIVE_NOTICE.test(s.id)) return false;
  const top = squash(`${s.headline}. ${s.dek ?? ""}`), all = `${top} ${strings(s.body).join(" ")}`;
  if (/\bmissing\b/i.test(top) || LAST_SEEN.test(top) || MISSING_CLEAR.test(all)) return true;
  const crimeOnly = isPolice(s) && CRIME.test(top) && (WANTED.test(top) || !LOOKED_FOR.test(top));
  if (LAST_SEEN.test(all) && !crimeOnly) return true;
  // Outside police notices, "missing" or "help locating" deep in the text is about a sidewalk or a shut-off valve
  if (isPolice(s) && /\bmissing\b/i.test(all)) return true;
  if (WANTED.test(top)) return false;
  if (SEEKING.test(top) && (isPolice(s) || POLICE.test(s.headline) || SEEKING_SOMEONE.test(top))) return true;
  return (isPolice(s) && strings(s.body).flatMap(sentences).some(x => SEEKING.test(x) && !WANTED.test(x) && !NOT_A_PERSON.test(x)));
}

/** Boil-water, water-quality, fire, evacuation and other emergencies, wherever the notice says so. Halifax Water calls any
 *  one-street repair an "emergency", so for its notices that word alone doesn't count. */
export const isEmergency = (s: Words): boolean =>
  warnsOfDanger([s.headline, s.dek ?? ""], [...factLines(s.facts), ...strings(s.body), ...strings(s.actions)], isWater(s))
  || (!isWater(s) && isUrgent(s.id, s.headline, s.section ?? ""));

/** Whether the notice itself says it's over. Stricter where being wrong could hurt someone: an emergency needs its own
 *  order or advisory to have ended, and a missing person needs to have been located. */
export function isOver(s: Words & { status_label: string }): boolean {
  if (LIVE_NOTICE.test(s.id)) return saysEnded(s.status_label);
  if (isMissingPerson(s)) return personLocated(s.status_label, s.headline, [squash(s.dek ?? ""), ...factLines(s.facts), ...strings(s.body)]);
  return isEmergency(s) ? dangerEnded(s.status_label) : saysEnded(s.status_label);
}

/** A live notice, due a check every hour until it's over: weather, outages, and Halifax Water's advisories and emergencies. */
export const isLive = (s: Words & { kind: string; status_label: string }) =>
  s.kind === "notice" && (LIVE_NOTICE.test(s.id) || (s.id.startsWith("hw-") && (/\bemergency\b/i.test(s.headline) || isEmergency(s)))) && !isOver(s);

// ---------- the decision ----------

/** What the sources said this run. A source that wasn't read, or not fully, is null. */
export interface Sources { water: Pick<WaterListing, "unreadable"> & { changedAt: Map<string, string> } | null; waiting?: Map<string, number> }
export interface Decision { retire: boolean; why: string }
const keep = (why: string): Decision => ({ retire: false, why });
const retire = (why: string): Decision => ({ retire: true, why });
/** The latest of some stored times, or NaN when none can be read. NaN fails every comparison, so it retires nothing. */
const latest = (...times: (string | null | undefined)[]) => {
  const known = times.map(t => Date.parse(t ?? "")).filter(t => !Number.isNaN(t));
  return known.length ? Math.max(...known) : NaN;
};

/** Whether to retire one developing notice. Weather and outage notices still in effect are left to endLiveNotices. */
export function decide(n: NoticeRow, now: number, sources: Sources): Decision {
  const touched = latest(n.last_newsroom_update, n.developing_since), since = latest(n.published_at, n.last_newsroom_update, n.developing_since);
  // The editor hasn't seen the newest word on it yet
  if (now - (sources.waiting?.get(n.id) ?? -Infinity) < RETIRE_RULES.WAITING_MS) return keep("an update is waiting for the editor");
  if (n.superseded_by || isOver(n))
    return now - (Number.isNaN(touched) ? since : touched) >= RETIRE_RULES.ENDED_MS ? retire(n.superseded_by ? "replaced" : "says it ended") : keep("ended less than a day ago");
  if (LIVE_NOTICE.test(n.id)) return keep("weather and outages follow their source");
  if (isMissingPerson(n)) return keep("a missing person");
  // Before emergencies: a police release often mentions a fire or an evacuation that was over when it was written
  if (isPolice(n)) return now - since >= RETIRE_RULES.QUIET_MS ? retire("police, 14 days quiet") : keep("police, under 14 days");
  if (isEmergency(n)) return keep("an emergency");
  if (n.id.startsWith("hw-")) return decideWater(n, now, since, sources);
  return decideByDates(n, now, since) ?? (now - since >= RETIRE_RULES.QUIET_MS ? retire("no date to go by, 14 days quiet") : keep("no date to go by, under 14 days"));
}

const wordsOf = (n: NoticeRow) => [n.headline, n.dek, ...factLines(n.facts), ...strings(n.body), ...strings(n.actions)];
/** The day its schedule ends, if it has one. */
const scheduledEnd = (n: NoticeRow) => { const end = latest(n.ends_at); return Number.isNaN(end) ? null : halifaxDate(end); };
/** When it was published. `since` stands in for a time that can't be read. */
const publishedAt = (n: NoticeRow, since: number) => { const t = latest(n.published_at); return Number.isNaN(t) ? since : t; };

/** By the notice's own dates, or null when it has none that say anything about now. */
function decideByDates(n: NoticeRow, now: number, since: number): Decision | null {
  if (Number.isNaN(since)) return keep("its times can't be read");
  const end = scheduledEnd(n), dates = end ? { says: "end" as const, day: end } : listedDates(wordsOf(n), publishedAt(n, since));
  if (dates.says === "no end") return keep("no end date");
  if (dates.says === "nothing") return null;
  if (halifaxDate(now) <= dates.day) return keep(`dated to ${dates.day}`);
  // Dates already past when we last wrote it, or when someone reopened it, are history: they don't say when it's over
  return dates.day < halifaxDate(since) ? null : retire(`dated to ${dates.day}`);
}

function decideWater(n: NoticeRow, now: number, since: number, { water }: Sources): Decision {
  if (!water) return keep("Halifax Water's listing wasn't read in full");
  if (water.unreadable.has(n.id)) return keep("when Halifax Water changed it can't be read");
  const changed = water.changedAt.get(n.id), handled = latest(n.last_newsroom_update, n.last_checkin_at);
  if (changed && !(Date.parse(changed) <= (Number.isNaN(handled) ? since : handled))) return keep("Halifax Water changed it since we last looked");
  if (!(now - latest(n.published_at, n.last_newsroom_update, n.developing_since, changed) >= RETIRE_RULES.WATER_QUIET_MS)) return keep("under 3 days quiet");
  // Most repairs give only a start, or say there's no estimate, and Halifax Water rarely posts when they're done. So only a
  // date still ahead holds one up: an end until it has passed, a start until 3 full days after it
  const end = scheduledEnd(n), last = end ? { day: end, start: false } : lastListed(wordsOf(n), publishedAt(n, since));
  const until = last ? addDays(last.day, last.start ? RETIRE_RULES.WATER_QUIET_MS / DAY : 0) : "";
  return halifaxDate(now) <= until ? keep(`dated, held to ${until}`) : retire("Halifax Water, 3 days quiet");
}

// ---------- weather and outages ----------

/** When each notice was first off its source's list, by id, kept in the feeds table between runs. */
type Watch = Record<string, number>;
const WATCH = "notice-watch";

/** Whether this successful read is the second in a row, far enough from the first, to say `gone`. Updates the watch. */
export function secondRead(watch: Watch, id: string, gone: boolean, now: number, since: number): boolean {
  if (!gone) { delete watch[id]; return false; }
  // A first read from before the notice was reopened doesn't count
  if (!(watch[id] >= since)) { watch[id] = now; return false; }
  return now - watch[id] >= RETIRE_RULES.READS_APART_MS;
}

/** A weather or outage notice's kind and day, from its id. Null for an id that doesn't read that way, which is left alone. */
export function liveType(id: string): { type: string; day: string } | null {
  const m = id.match(/^(weather-.+|ns-power-outages)-(\d{4}-\d{2}-\d{2})$/);
  return m && { type: m[1], day: m[2] };
}

const NOTE_WEATHER = "Environment Canada no longer lists this.", NOTE_REPLACED = "Replaced by a newer notice.";

/** What the editor is told: headlines, and how many updates waiting for them were marked expired. */
type Told = { ended: string[]; replaced: string[]; stopped: string[]; expired: number };

async function endLiveNotices(env: Env, open: NoticeRow[], now: number, told: Told, failures: unknown[]) {
  const rows = open.filter(n => liveType(n.id) && !n.superseded_by && !saysEnded(n.status_label));
  const stored = await env.DB.prepare("SELECT body FROM feeds WHERE name = ?").bind(WATCH).first<{ body: string }>();
  let watch: Watch = {};
  try { const v = JSON.parse(stored?.body ?? "{}"); if (v && typeof v === "object" && !Array.isArray(v)) watch = v; } catch { /* start again */ }
  const before = JSON.stringify(watch);
  for (const id of Object.keys(watch)) if (!rows.some(n => n.id === id)) delete watch[id];

  if (rows.length) {
    // The newest notice of each type, whether or not it's still open
    const known = (await env.DB.prepare(
      "SELECT id, published_at FROM stories WHERE kind = 'notice' AND stage IN ('developing', 'archived') AND (id GLOB 'weather-*' OR id GLOB 'ns-power-outages-*')",
    ).all<{ id: string; published_at: string }>()).results;
    const newest = new Map<string, { id: string; day: string }>();
    for (const k of known) {
      const t = liveType(k.id), top = t && newest.get(t.type);
      // One dated ahead is a mistake, and would keep replacing the real ones until its day came
      if (t && t.day <= halifaxDate(now) && (!top || t.day > top.day)) newest.set(t.type, { id: k.id, day: t.day });
    }
    let left = RETIRE_RULES.MAX_ENDINGS;
    /** One ending. A failure is kept for the end of the run, so it stops neither the others nor the message about them. */
    const attempt = async (n: NoticeRow, into: string[], act: () => Promise<false | { expired: number }>) => {
      if (left <= 0) return;
      left--;
      try {
        const done = await act();
        if (done) { into.push(n.headline); told.expired += done.expired; delete watch[n.id]; }
      } catch (e) { failures.push(e); }
    };
    const current: NoticeRow[] = [];
    for (const n of rows) {
      const { type, day } = liveType(n.id)!, top = newest.get(type);
      if (!top || top.id === n.id || day > top.day) current.push(n);
      else await attempt(n, told.replaced, () => endLiveNotice(env, n, { superseded_by: top.id }, NOTE_REPLACED));
    }
    const weather = current.filter(n => n.id.startsWith("weather-")), outages = current.filter(n => n.id.startsWith("ns-power-outages-"));
    const since = (n: NoticeRow) => latest(n.developing_since) || 0;
    const [listed, out] = await Promise.all([
      weather.length ? readWarnings().then(w => { if (!w.whole) throw new Error("Environment Canada's list of warnings is missing or can't be read"); return new Set(w.items.map(i => `weather-${slugify(i.title)}`)); }).catch(e => { failures.push(e); return null; }) : null,
      outages.length ? powerSummary().then(p => { const n = customersOut(p); if (n === null) throw new Error("Nova Scotia Power's total is missing or isn't a number"); return n; }).catch(e => { failures.push(e); return null; }) : null,
    ]);
    if (listed) for (const n of weather) if (secondRead(watch, n.id, !listed.has(liveType(n.id)!.type), now, since(n)))
      await attempt(n, told.ended, () => endLiveNotice(env, n, { status_label: "Ended" }, NOTE_WEATHER));
    if (out !== null) for (const n of outages) if (secondRead(watch, n.id, out < RETIRE_RULES.OUTAGES_UNDER, now, since(n)))
      await attempt(n, told.stopped, async () => { const a = await archiveNotices(env, [n]); return a.ids.length > 0 && a; });
  }

  const after = JSON.stringify(watch);
  if (after !== before) await env.DB.prepare("INSERT INTO feeds (name, body, updated_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at")
    .bind(WATCH, after, new Date(now).toISOString()).run();
}

// ---------- the job ----------

/** Retires these notices in one go, each only if it's still developing and still the version we read. Returns the ids it
 *  retired, and how many waiting updates that expired. The list travels as one JSON value, so its length never meets D1's limit of 100 values to a query. */
async function archiveNotices(env: Env, notices: { id: string; version: number }[]): Promise<{ ids: string[]; expired: number }> {
  if (!notices.length) return { ids: [], expired: 0 };
  const read = JSON.stringify(notices.map(n => `${n.id} ${n.version}`)), READ = "id || ' ' || version IN (SELECT value FROM json_each(?))";
  const [res, expired] = await env.DB.batch<{ id: string }>([
    env.DB.prepare(`UPDATE stories SET stage = 'archived', archived_at = ? WHERE kind = 'notice' AND stage = 'developing' AND ${READ} RETURNING id`)
      .bind(new Date().toISOString().replace(/\.\d+Z$/, "Z"), read),
    // An old update to a weather or outage notice, approved now, would bring back numbers and labels long out of date
    env.DB.prepare(`UPDATE pending_updates SET status = 'expired', decided_at = ? WHERE status = 'waiting' AND (story_id GLOB 'weather-*' OR story_id GLOB 'ns-power-outages-*')
      AND story_id IN (SELECT id FROM stories WHERE stage = 'archived' AND ${READ})`).bind(Date.now(), read),
  ]);
  return { ids: res.results.map(r => r.id), expired: expired.meta.changes };
}

const html = (s: string) => s.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
const MAX_LINES = 10, MAX_HEADLINE = 90; // three lists of these stay under Telegram's 4,096 characters, which it counts unescaped
export function summary(told: Told): string {
  const part = (title: string, headlines: string[]) => !headlines.length ? [] : [
    `<b>${title}</b>\n${headlines.slice(0, MAX_LINES).map(h => `• ${html(h.length > MAX_HEADLINE ? `${h.slice(0, MAX_HEADLINE - 1)}…` : h)}`).join("\n")}${headlines.length > MAX_LINES ? `\nand ${headlines.length - MAX_LINES} more` : ""}`,
  ];
  const parts = [
    ...part("Marked Ended: Environment Canada no longer lists them", told.ended),
    ...part("Replaced by a newer notice of the same kind", told.replaced),
    ...part(`No longer updated: under ${RETIRE_RULES.OUTAGES_UNDER} customers without power across the province, twice in a row`, told.stopped),
    ...(told.expired ? [`${told.expired} ${told.expired === 1 ? "update" : "updates"} waiting for you on closed notices can't be approved any more.`] : []),
  ];
  return parts.length ? `🗂 <b>Weather and outage notices closed without approval</b>\n\n${parts.join("\n\n")}` : "";
}

/** Runs on the cron. Sources that failed, and writes that did, are thrown at the end, once everything else is done. */
export async function retireNotices(env: Env) {
  const now = Date.now(), failures: unknown[] = [];
  const [notices, updates] = await env.DB.batch([
    env.DB.prepare(`SELECT id, section, headline, dek, facts, body, actions, status_label, superseded_by, published_at, developing_since, last_newsroom_update, last_checkin_at, ends_at, version
      FROM stories WHERE kind = 'notice' AND stage = 'developing'`),
    env.DB.prepare("SELECT story_id, MAX(created_at) AS at FROM pending_updates WHERE status = 'waiting' GROUP BY story_id"),
  ]);
  const open = notices.results as unknown as NoticeRow[];
  const waiting = new Map((updates.results as { story_id: string; at: number }[]).map(u => [u.story_id, u.at]));

  // Retired by age first, on what was read above: a source that fails below can't hold these up
  let water: Sources["water"] = null;
  if (open.some(n => n.id.startsWith("hw-"))) {
    const l = await readWaterListing().catch(e => { failures.push(e); return null; });
    if (l?.complete) water = { changedAt: new Map(l.items.map(i => [waterId(i.path), i.changedAt])), unreadable: l.unreadable };
    else if (l) failures.push(new Error("Halifax Water's listing pages couldn't all be read"));
  }
  const old = open.filter(n => decide(n, now, { water, waiting }).retire);
  const retired = await archiveNotices(env, old).catch(e => { failures.push(e); return { ids: [] as string[], expired: 0 }; });

  const told: Told = { ended: [], replaced: [], stopped: [], expired: retired.expired };
  const gone = new Set(old.map(n => n.id));
  await endLiveNotices(env, open.filter(n => !gone.has(n.id)), now, told, failures).catch(e => { failures.push(e); });
  const text = summary(told);
  if (text) await tellEditor(env, text);
  if (failures.length) throw new Error(failures.map(e => (e as Error)?.message ?? String(e)).join("; ").slice(0, 500));
  return { retired: retired.ids, ...told };
}
