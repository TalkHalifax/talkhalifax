// GET /api/device/v1: the small public feed for home screens, such as Stardust. The contract:
// - Within v1, fields are only ever added. None is renamed, removed or given another meaning.
// - weather, warnings, notices and events are each null when we don't know (the source failed, was never stored, or is too
//   old to trust), and [] when we know there are none. One part failing never fails the others.
// - updatedAt says when each source was last refreshed, null when that isn't known. A source can be too old to trust and
//   still have a time here. For notices, which come straight from the database, it is when the list was read.
// - Times are ISO 8601 to the second with Halifax's own offset at that moment. An all-day event (allDay: true) has plain
//   dates (YYYY-MM-DD) instead, as the library gives them: it doesn't say whether endsAt is the last day or the one after.
// - Text is plain, whole and NOT HTML-escaped. Draw it as text, never as markup.
// - The ETag changes when the content does. Send it back in If-None-Match and a 304 means what you have is still right.
// It holds nothing about any person or reader, never reads a cookie, takes no options, and doesn't record who asked.
import { Env, json, SITE } from "../env";
import { labelNow } from "./story-rows";

const HOUR = 36e5, DAY = 24 * HOUR, WEEK = 7 * DAY;
const MAX_AGE = 3 * HOUR; // for weather as in public/app.js (WX_MAX_AGE), and for the warnings list
const MAX_ITEMS = 8;

interface Weather { tempC: number; feelsLikeC: number; condition: string; icon: string; night: boolean; observedAt: string }
interface Warning { kind: "Warning" | "Watch" | "Statement"; title: string; until: string | null }
interface Notice { id: string; section: string; status: string; headline: string; urgent: boolean; publishedAt: string; startsAt: string | null; endsAt: string | null }
interface DeviceEvent { title: string; startsAt: string; endsAt: string | null; allDay: boolean; place: string }
export interface DeviceFeed {
  v: 1;
  generatedAt: string;
  weather: Weather | null;
  warnings: Warning[] | null;
  notices: Notice[] | null;
  events: DeviceEvent[] | null;
  updatedAt: { weather: string | null; warnings: string | null; notices: string | null; events: string | null };
}

// ---------- times ----------

const zone = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Halifax", timeZoneName: "longOffset" });
/** A moment in Halifax time, e.g. 2026-12-17T13:10:00-04:00. */
export function halifaxIso(ms: number): string {
  const offset = zone.format(ms).match(/[+-]\d{2}:\d{2}/)![0];
  return new Date(ms + Number(offset.slice(0, 3)) * HOUR).toISOString().slice(0, 19) + offset;
}
/** A stored time as ms, or NaN, which fails every comparison below. */
const ms = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(v) : NaN);
const timeOrNull = (v: unknown) => { const t = ms(v); return Number.isNaN(t) ? null : halifaxIso(t); };
const text = (v: unknown) => (typeof v === "string" ? v : "");

// ---------- weather and warnings ----------

function weatherNow(w: any, now: number): Weather | null {
  const observed = ms(w?.observedAt);
  if (!(now - observed <= MAX_AGE) || !Number.isFinite(w.tempC)) return null;
  return {
    tempC: w.tempC, feelsLikeC: Number.isFinite(w.feelsLikeC) ? w.feelsLikeC : w.tempC,
    condition: text(w.condition), icon: text(w.icon), night: w.night === true, observedAt: halifaxIso(observed),
  };
}

const KINDS = ["Warning", "Watch", "Statement"] as const;
/** Every current warning, then watches, then statements, each newest first. */
function warningsNow(body: any, refreshed: number, now: number): Warning[] | null {
  if (!(now - refreshed <= MAX_AGE) || !Array.isArray(body?.items)) return null;
  const rank = (a: any) => { const i = KINDS.indexOf(a.kind); return i < 0 ? 2 : i; };
  return body.items.filter((a: any) => a?.cat === "Weather")
    .sort((a: any, b: any) => rank(a) - rank(b) || (ms(b.publishedAt) || 0) - (ms(a.publishedAt) || 0))
    .map((a: any) => ({ kind: KINDS[rank(a)], title: text(a.title) || "Weather alert", until: timeOrNull(a.until) }));
}

// ---------- notices ----------

// The site's alert bar, from noticeType and noticeSeverity in public/views/notices.js, without the types a screen doesn't
// need. That file runs only in a browser, and isUrgent in src/stories.ts is wider on purpose (it decides what may have an
// end time: every outage and weather notice, and any Halifax Water "emergency"). device.test.ts runs both over many
// headlines, so a change to one without the other fails.
const RESOLVED = /\b(lifted|final update|resolved|reopened|located|cancell?ed|ended|over)\b/i;
export const saysOver = (status: string, headline: string) => RESOLVED.test(status) || RESOLVED.test(headline);
export function onAlertBar(section: string, headline: string): boolean {
  if (/boil[- ]water|missing|evacuat|shelter in place/i.test(headline)) return true;
  return section.toLowerCase() !== "halifax water" && (/fire|emergenc/i.test(section) || /\b(fire|evacuat|emergency|hazmat)/i.test(headline));
}

interface NoticeRow { id: string; section: string; status_label: string; headline: string; published_at: string; starts_at: string | null; ends_at: string | null; superseded_by: string | null }
// The stories_published index gives both the range and the order, so this walks the last eight days' stories newest first
// and no others, with no sort. The extra day is because published_at is compared as text and may carry an offset; the
// exact week is checked below. 200 is as many stories as the site itself loads, so no urgent notice there is missed here.
const NOTICES_SQL = `SELECT id, section, status_label, headline, published_at, starts_at, ends_at, superseded_by FROM stories
  WHERE published_at >= ? AND kind = 'notice' AND stage = 'developing' ORDER BY published_at DESC LIMIT 200`;

const OUTAGES = /^ns-power-outages-/, WEATHER = /^weather-/;

function noticesNow(rows: NoticeRow[], warningsKnown: boolean, now: number): Notice[] {
  const week = rows.map(r => ({ ...r, at: ms(r.published_at), status: labelNow(r.status_label, r.starts_at, r.ends_at, now) }))
    .filter(n => now - n.at <= WEEK).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
  const current = week.filter(n => !n.superseded_by && !saysOver(n.status, n.headline) && !(now >= ms(n.ends_at)));
  // Each day's outage notice replaces the last, so once the newest is over an older one isn't news again. Weather notices
  // can be about different things, so there it's the newest still in effect, and only while we can't list the warnings.
  const outages = week.find(n => OUTAGES.test(n.id)), weather = warningsKnown ? undefined : current.find(n => WEATHER.test(n.id));
  return current.filter(n => (OUTAGES.test(n.id) ? n === outages : WEATHER.test(n.id) ? n === weather : true))
    .map(n => ({
      id: n.id, section: n.section, status: n.status, headline: n.headline, urgent: onAlertBar(n.section, n.headline),
      publishedAt: halifaxIso(n.at), startsAt: timeOrNull(n.starts_at), endsAt: timeOrNull(n.ends_at),
    }))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent)) // a stable sort: still newest first within each
    .slice(0, MAX_ITEMS);
}

// ---------- events ----------

/** The library's Halifax time as YYYY-MM-DDTHH:MM, or YYYY-MM-DD for all day. "" when it's missing or isn't a real time. */
function local(v: unknown): string {
  const s = text(v).match(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}|$)/)?.[0] ?? "";
  const t = s.length > 10 ? Date.parse(`${s}:00Z`) : Date.parse(s);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s) ? s : "";
}
/** A Halifax wall-clock time as a moment. The hour that happens twice in November is settled by the feed's UTC time, or is
 *  the first; the hour skipped in March moves on an hour. */
function moment(wall: string, utc: unknown): number {
  const both = ["-03:00", "-04:00"].map(offset => Date.parse(`${wall}:00${offset}`));
  const real = both.filter(t => halifaxIso(t).startsWith(wall));
  return real.find(t => t === ms(utc)) ?? real[0] ?? both[1];
}

/** In the order of Home's Today block (nextEvents in public/views/home.js): today's still to start, those under way, then
 *  all-day ones. Home shows later days only when today has none; here they fill what is left. */
function eventsNow(body: any, now: number): DeviceEvent[] | null {
  if (!Array.isArray(body?.events)) return null;
  const clock = halifaxIso(now).slice(0, 16), today = clock.slice(0, 10);
  type Row = { e: any; start: string; end: string; at: string };
  const soon: Row[] = [], underWay: Row[] = [], allDay: Row[] = [], later: Row[] = [];
  for (const e of body.events) {
    const start = local(e?.startLocal);
    if (!start || e.cancelled || !text(e.title)) continue;
    const end = local(e.endLocal), until = end || start, timed = start.length > 10, day = start.slice(0, 10);
    const row = { e, start, end, at: start };
    if (day > today) later.push(timed ? row : { ...row, at: `${day}U` }); // after that day's timed events
    else if (!timed) { if (day === today || today < until.slice(0, 10)) allDay.push(row); }
    else if (start > clock) soon.push(row);
    else if (until.length > 10 ? until > clock : until >= today) underWay.push(row);
  }
  const rows = [soon, underWay, allDay, later].flatMap(list => list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))).slice(0, MAX_ITEMS);
  // The list covers two weeks. If it stopped arriving and has run out, we don't know what's on today
  if (!rows.length && text(body.to) && body.to < today) return null;
  return rows.map(({ e, start, end }) => {
    const base = { title: e.title as string }, place = text(e.place);
    if (start.length === 10) return { ...base, startsAt: start, endsAt: end.slice(0, 10) || null, allDay: true, place };
    return { ...base, startsAt: halifaxIso(moment(start, e.start)), endsAt: end.length > 10 ? halifaxIso(moment(end, e.end)) : null, allDay: false, place };
  });
}

// ---------- the feed ----------

/** What `read` gives, or null if it throws. */
function part<T>(name: string, read: () => T): T | null {
  try { return read(); } catch (e) { console.error(`device feed, ${name}:`, e); return null; }
}

/** Only what's stored: unlike /api/weather and /api/alerts, asking for this never sends a request to anyone else. */
export async function deviceFeed(env: Env, now: number): Promise<DeviceFeed> {
  const [feeds, stories] = await Promise.allSettled([
    env.DB.prepare("SELECT name, body, updated_at FROM feeds WHERE name IN ('weather', 'alerts', 'events')").all<{ name: string; body: string; updated_at: string }>(),
    env.DB.prepare(NOTICES_SQL).bind(new Date(now - WEEK - DAY).toISOString()).all<NoticeRow>(),
  ]);
  const rows = <T>(r: PromiseSettledResult<D1Result<T>>) => { if (r.status === "rejected") throw r.reason; return r.value.results; };
  const stored = part("feeds", () => rows(feeds)) ?? [];
  const row = (name: string) => stored.find(f => f.name === name);
  const body = (name: string) => JSON.parse(row(name)?.body ?? "null");

  const weather = part("weather", () => weatherNow(body("weather"), now));
  const warnings = part("warnings", () => warningsNow(body("alerts"), ms(row("alerts")?.updated_at), now));
  const notices = part("notices", () => noticesNow(rows(stories), warnings !== null, now));
  const events = part("events", () => eventsNow(body("events"), now));
  const at = halifaxIso(now), refreshed = (name: string) => timeOrNull(row(name)?.updated_at);
  return {
    v: 1, generatedAt: at, weather, warnings, notices, events,
    updatedAt: { weather: refreshed("weather"), warnings: refreshed("alerts"), notices: notices && at, events: refreshed("events") },
  };
}

/** A tag for what the feed says. It leaves out generatedAt, and updatedAt.notices, which is the same moment again. The other
 *  updatedAt times count, so a 304 never leaves a screen calling a source old when it has been refreshed. Weak, because two
 *  answers with one tag can differ in those two times. */
export async function feedTag({ generatedAt: _, ...feed }: DeviceFeed): Promise<string> {
  const said = JSON.stringify({ ...feed, updatedAt: { ...feed.updatedAt, notices: null } });
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(said)));
  return `W/"${[...hash.slice(0, 12)].map(b => b.toString(16).padStart(2, "0")).join("")}"`;
}

/** If-None-Match: a list of tags, or *. Weak and strong tags compare alike, since a proxy that compresses can weaken one. */
function matches(header: string | null, tag: string): boolean {
  if (!header) return false;
  const bare = (t: string) => t.replace(/^W\//, "");
  return header.trim() === "*" || (header.match(/(W\/)?"[^"]*"/g) ?? []).some(t => bare(t) === bare(tag));
}

const CACHE_CONTROL = "public, max-age=60";
/** Where the shared copy is kept. One address for everyone, so a query string can't get round it. */
export const CACHE_KEY = `${SITE}/api/device/v1`;

/** The feed is the same for everyone, so each data centre keeps it for a minute: many screens cost two small queries and one
 *  parse of the whole events list a minute, not one each. Only a whole answer is kept, so a failure is retried. */
export async function device(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") return json({ error: "Method not allowed" }, { status: 405, headers: { allow: "GET, HEAD" } });
  const kept = await caches.default.match(CACHE_KEY).catch(() => undefined);
  let body: string, etag: string;
  if (kept) { body = await kept.text(); etag = kept.headers.get("etag")!; }
  else {
    const feed = await deviceFeed(env, Date.now());
    body = JSON.stringify(feed); etag = await feedTag(feed);
    if (feed.weather && feed.warnings && feed.notices && feed.events) {
      const copy = new Response(body, { headers: { "content-type": "application/json", "cache-control": CACHE_CONTROL, etag } });
      ctx.waitUntil(caches.default.put(CACHE_KEY, copy).catch(e => console.error("device feed cache:", e)));
    }
  }
  // Any page may read it: it holds only public data, and a preview of the screen runs in a browser
  const headers = { etag, "cache-control": CACHE_CONTROL, "access-control-allow-origin": "*" };
  if (matches(req.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers });
  return new Response(req.method === "HEAD" ? null : body, { headers: { ...headers, "content-type": "application/json; charset=utf-8" } });
}
