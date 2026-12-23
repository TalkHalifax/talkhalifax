import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../../src/env";
import worker from "../../src/index";
import { CACHE_KEY, type DeviceFeed, deviceFeed, feedTag, halifaxIso, onAlertBar, saysOver, text } from "../../src/routes/device";
import { env, DAY, HOUR } from "./helpers";

// The site's own rules, run from its source: importing the files would start the whole page (app.js), which needs a browser.
const source = import.meta.glob("../../public/views/*.js", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
/** What `start` (a line's first words) begins in a file, up to the next line that begins with `end`, the end included. */
function cut(file: string, start: string, end: string) {
  const code = source[`../../public/views/${file}`], from = code.indexOf(`\n${start}`), to = code.indexOf(`\n${end}`, from);
  if (from < 0 || to < 0) throw new Error(`${file} no longer has "${start}": point this test at what replaced it`);
  return code.slice(from, to + end.length + 1);
}
const { noticeType, noticeSeverity } = new Function(`${cut("notices.js", "function noticeType(", "}")}
  ${cut("notices.js", "const RESOLVED =", "function noticeSeverity(").replace(/function noticeSeverity\($/, "")}
  ${cut("notices.js", "function noticeSeverity(", "}")}
  return { noticeType, noticeSeverity };`)() as { noticeType(n: object): string; noticeSeverity(n: object, type: string): string };
/** Home's Today block, as the titles it would list if it had room for `max`. */
const homeEvents = new Function("events", "max", `const TODAY_MAX = max;
  ${cut("home.js", "const LOCAL =", "function nextEvents(").replace(/function nextEvents\($/, "")}
  ${cut("home.js", "function nextEvents(", "}")}
  return nextEvents(events, { clock: String, shortDay: String }).rows.map(r => r.e.title);`) as (events: unknown[], max: number) => string[];

const NOW = Date.parse("2026-12-17T17:10:00Z"); // 1:10 p.m. in Halifax, a Thursday
const MIN = 60_000, TODAY = "2026-12-17";
const utc = (t: number) => new Date(t).toISOString().replace(/\.\d+Z$/, "Z");

// ---------- what's stored ----------

const WEATHER = { tempC: 3, feelsLikeC: -1, condition: "Light Rainshower", icon: "rain", night: false, observedAt: utc(NOW - 10 * MIN), station: "Halifax", url: "https://weather.gc.ca/" };
const store = (name: string, body: unknown, at = NOW - 5 * MIN) =>
  env.DB.prepare("INSERT INTO feeds (name, body, updated_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at")
    .bind(name, typeof body === "string" ? body : JSON.stringify(body), utc(at)).run();
const alert = (kind: string, title: string, over: Record<string, unknown> = {}) =>
  ({ cat: "Weather", kind, title, detail: "", until: "", url: "https://weather.gc.ca/", publishedAt: utc(NOW - HOUR), ...over });
const event = (title: string, startLocal: unknown, endLocal: unknown = "", over: Record<string, unknown> = {}) =>
  ({ id: title, title, url: "https://halifax.bibliocommons.com/events/x", start: "", end: "", startLocal, endLocal, place: "Central Library", cancelled: false, summary: "Not for the screen", ...over });
const storeEvents = (events: unknown[], to = "2026-12-31", at?: number) => store("events", { events, from: TODAY, to }, at);

/** A published notice, an hour old unless told otherwise. */
async function notice(id: string, cols: Record<string, unknown> = {}) {
  const at = utc(NOW - HOUR);
  const row = { id, kind: "notice", stage: "developing", section: "City Hall", headline: `Headline ${id}`, dek: "A dek", source_url: "https://www.halifax.ca/", published_at: at, updated_at: at, status_label: "", ...cols };
  await env.DB.prepare(`INSERT INTO stories (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).bind(...Object.values(row)).run();
}
async function storeAll() {
  await store("weather", WEATHER);
  await store("alerts", { items: [alert("Warning", "Wind warning", { until: utc(NOW + 6 * HOUR) })] });
  await storeEvents([event("Story time", `${TODAY}T14:00`, `${TODAY}T15:00`)]);
  await notice("road");
}

const feed = (now = NOW, e: Env = env) => deviceFeed(e, now);
const ids = async (now = NOW) => (await feed(now)).notices!.map(n => n.id);
const titles = async (now = NOW) => (await feed(now)).events?.map(e => e.title);

/** The bindings with any query matching `bad` failing, and every query asked kept in `asked`. */
function watched(bad: RegExp = /(?!)/) {
  const asked: string[] = [];
  const DB = new Proxy(env.DB, { get(db, prop) {
    if (prop === "prepare") return (sql: string) => { asked.push(sql); if (bad.test(sql)) return failing; return db.prepare(sql); };
    const v = Reflect.get(db, prop);
    return typeof v === "function" ? v.bind(db) : v;
  } });
  const failing = { bind: () => failing, all: () => Promise.reject(new Error("down")) };
  return { env: { ...env, DB } as Env, asked };
}

const URL_ = "https://talkhalifax.ca/api/device/v1";
/** One request through the whole Worker, waiting for what it keeps in the shared cache. */
async function ask(init: RequestInit = {}, e: Env = env, url = URL_) {
  const ctx = createExecutionContext();
  const r = await worker.fetch(new Request(url, init), e, ctx);
  await waitOnExecutionContext(ctx);
  return r;
}
const at = (t: number) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(t); };

beforeEach(async () => {
  await caches.default.delete(CACHE_KEY);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

// ---------- the contract ----------

describe("the shape", () => {
  it("is exactly the documented one", async () => {
    await storeAll();
    await notice("timed", { status_label: "Upcoming", starts_at: utc(NOW + HOUR), ends_at: utc(NOW + 2 * HOUR), published_at: utc(NOW - 2 * HOUR) });
    expect(await feed()).toEqual({
      v: 1,
      generatedAt: "2026-12-17T13:10:00-04:00",
      weather: { tempC: 3, feelsLikeC: -1, condition: "Light Rainshower", icon: "rain", night: false, observedAt: "2026-12-17T13:00:00-04:00" },
      warnings: [{ kind: "Warning", title: "Wind warning", until: "2026-12-17T19:10:00-04:00" }],
      notices: [
        { id: "road", section: "City Hall", status: "", headline: "Headline road", urgent: false, publishedAt: "2026-12-17T12:10:00-04:00", startsAt: null, endsAt: null },
        { id: "timed", section: "City Hall", status: "Upcoming", headline: "Headline timed", urgent: false, publishedAt: "2026-12-17T11:10:00-04:00", startsAt: "2026-12-17T14:10:00-04:00", endsAt: "2026-12-17T15:10:00-04:00" },
      ],
      events: [{ title: "Story time", startsAt: "2026-12-17T14:00:00-04:00", endsAt: "2026-12-17T15:00:00-04:00", allDay: false, place: "Central Library" }],
      updatedAt: { weather: "2026-12-17T13:05:00-04:00", warnings: "2026-12-17T13:05:00-04:00", notices: "2026-12-17T13:10:00-04:00", events: "2026-12-17T13:05:00-04:00" },
    });
  });
  it("gives text unescaped, and whole up to 300 characters", async () => {
    const start = `<b>Fish & "chips"</b> 'é' 🐟 `, odd = start + "x".repeat(300 - start.length);
    await store("alerts", { items: [alert("Watch", odd)] });
    await store("weather", { ...WEATHER, condition: odd });
    await storeEvents([event(odd, `${TODAY}T14:00`, "", { place: odd })]);
    await notice("odd", { headline: odd, section: odd });
    const f = await (await (at(NOW), ask())).json<DeviceFeed>();
    expect([f.weather!.condition, f.warnings![0].title, f.events![0].title, f.events![0].place, f.notices![0].headline, f.notices![0].section]).toEqual(Array(6).fill(odd));
  });
  it("stays under 8 KB with 8 long notices and 8 long events, and is small on an ordinary day", async () => {
    await storeAll();
    expect(JSON.stringify(await feed()).length).toBeLessThan(2000);
    for (let i = 0; i < 12; i++) await notice(`${i}-${"long-release-slug-".repeat(4)}`, { section: "Transportation and public works", status_label: "Final reminder of the season", headline: "É".repeat(10) + "x".repeat(190), starts_at: utc(NOW), ends_at: utc(NOW + DAY) });
    await storeEvents(Array.from({ length: 12 }, (_, i) => event("É".repeat(10) + "x".repeat(140) + i, `${TODAY}T14:00`, `${TODAY}T15:00`, { place: "Keshen Goodman Public Library, the community room" })));
    const f = await feed();
    expect([f.notices!.length, f.events!.length]).toEqual([8, 8]);
    expect(new TextEncoder().encode(JSON.stringify(f)).length).toBeLessThan(8192);
  });
});

describe("long text", () => {
  it("is cut at a word, ending in …, at 300 characters or under", () => {
    expect(text("x".repeat(300))).toBe("x".repeat(300));
    expect(text("abcd ".repeat(100))).toBe(`${"abcd ".repeat(59)}abcd…`); // 299 letters and spaces, then the …
    expect(text(`${"x".repeat(200)} ${"y".repeat(200)}`)).toBe(`${"x".repeat(200)}…`);
    expect(text(`${"x".repeat(299)} more`)).toBe(`${"x".repeat(299)}…`);
  });
  it("is cut inside a word when there's no space, or only one near the start", () => {
    expect(text("x".repeat(301))).toBe(`${"x".repeat(299)}…`);
    expect(text(`a ${"x".repeat(400)}`)).toBe(`a ${"x".repeat(297)}…`);
  });
  it("never splits a character made of two units, and replaces a half one", () => {
    expect(text("🐟".repeat(200))).toBe(`${"🐟".repeat(149)}…`);
    expect(text(`x${"🐟".repeat(200)}`)).toBe(`x${"🐟".repeat(149)}…`);
    expect(text("a\uD83Db")).toBe("a�b");
    expect(text(`\uDC1F${"x".repeat(400)}`)).toBe(`�${"x".repeat(298)}…`);
  });
  it("is judged whole: an urgent or ended word past the cut still counts", async () => {
    const long = "x ".repeat(200);
    await notice("urgent", { headline: `${long}evacuation` });
    await notice("over", { headline: `${long}reopened` });
    const n = (await feed()).notices!;
    expect(n.map(x => [x.id, x.urgent])).toEqual([["urgent", true]]);
    expect(n[0].headline).toHaveLength(300);
  });
});

describe("the size, whatever a source sends", () => {
  /** 500 warnings, and every text over 300 characters, the first of each list `length` long (a database row holds 2 MB, so
   *  they can't all be). Through the whole Worker; gives the answer's size in bytes. */
  async function sizeWith(unit: string, length: number) {
    const long = (i = 0) => unit.repeat(i ? 400 : length);
    await store("weather", { ...WEATHER, condition: long(), icon: long() });
    await store("alerts", { items: Array.from({ length: 500 }, (_, i) => alert("Warning", long(i), { until: utc(NOW + HOUR) })) });
    await storeEvents(Array.from({ length: 12 }, (_, i) => event(long(i), `${TODAY}T14:00`, `${TODAY}T15:00`, { id: "", place: long(i) })));
    for (let i = 0; i < 12; i++) await notice(`${i}-`.padEnd(200, "i"), { section: long(i), status_label: long(i), headline: long(i), starts_at: utc(NOW), ends_at: utc(NOW + DAY), published_at: utc(NOW - HOUR - i * MIN) });
    const r = await (at(NOW), ask()), bytes = (await r.clone().arrayBuffer()).byteLength, f = await r.json<DeviceFeed>();
    expect([f.warnings!.length, f.notices!.length, f.events!.length]).toEqual([20, 8, 8]);
    for (const t of [f.weather!.condition, f.weather!.icon, ...f.warnings!.map(w => w.title), ...f.notices!.flatMap(n => [n.section, n.status, n.headline]), ...f.events!.flatMap(e => [e.title, e.place])]) expect(t.length).toBeLessThanOrEqual(300);
    return bytes;
  }
  it("stays under 40 KB with titles of 500 KB and 500 warnings", async () => {
    expect(await sizeWith("x", 500_000)).toBeLessThan(40_000);
  });
  it("is at most about 62 KB, when every character takes three bytes", async () => {
    const worst = await sizeWith("漢", 1000);
    expect(worst).toBeGreaterThan(50_000);
    expect(worst).toBeLessThan(70_000);
  });
  it("turns control characters, which JSON writes as six, into spaces", async () => {
    expect(await sizeWith("\u0001", 1000)).toBeLessThan(40_000);
    expect(text("One\r\nline\tand\u0000more")).toBe("One line and more");
    expect(text("Road \u202eclosed\u2069")).toBe("Road closed");
  });
});

describe("Halifax time", () => {
  it.each([
    ["2026-12-17T17:10:00Z", "2026-12-17T13:10:00-04:00"], ["2026-07-15T12:00:00Z", "2026-07-15T09:00:00-03:00"],
    // The clocks go forward on March 8, 2026, at 2 a.m., and back on Nov. 1, 2026, at 2 a.m.
    ["2026-03-08T05:59:59Z", "2026-03-08T01:59:59-04:00"], ["2026-03-08T06:00:00Z", "2026-03-08T03:00:00-03:00"],
    ["2026-11-01T04:59:59Z", "2026-11-01T01:59:59-03:00"], ["2026-11-01T05:00:00Z", "2026-11-01T01:00:00-04:00"],
    // Midnight, and the second before
    ["2026-12-18T04:00:00Z", "2026-12-18T00:00:00-04:00"], ["2026-12-18T03:59:59.999Z", "2026-12-17T23:59:59-04:00"],
  ])("%s is %s", (t, want) => {
    expect(halifaxIso(Date.parse(t))).toBe(want);
    expect(Date.parse(want)).toBe(Math.floor(Date.parse(t) / 1000) * 1000);
  });
  it.each([
    ["2026-03-07T10:00", "2026-03-07T10:00:00-04:00"], ["2026-03-08T01:30", "2026-03-08T01:30:00-04:00"], ["2026-03-08T10:00", "2026-03-08T10:00:00-03:00"],
    ["2026-10-31T10:00", "2026-10-31T10:00:00-03:00"], ["2026-11-01T00:30", "2026-11-01T00:30:00-03:00"], ["2026-11-01T10:00", "2026-11-01T10:00:00-04:00"],
    // The hour that never was moves on; the hour that comes twice is the first unless the feed's UTC time says otherwise
    ["2026-03-08T02:30", "2026-03-08T03:30:00-03:00"], ["2026-11-01T01:30", "2026-11-01T01:30:00-03:00"],
  ])("an event at %s on the library's clock is %s", async (local, want) => {
    await storeEvents([event("e", local, local)]);
    expect((await feed(Date.parse(`${local.slice(0, 10)}T03:00:00Z`))).events![0]).toMatchObject({ startsAt: want, endsAt: want });
  });
  it("settles the hour that comes twice by the feed's UTC time", async () => {
    await storeEvents([event("e", "2026-11-01T01:30", "", { start: "2026-11-01T05:30:00Z" })]);
    expect((await feed(Date.parse("2026-11-01T03:30:00Z"))).events![0].startsAt).toBe("2026-11-01T01:30:00-04:00");
  });
  it("is null when it can't be read", async () => {
    await store("alerts", { items: ["soon", "", null, 5, "2026-99-99T00:00:00Z"].map((until, i) => alert("Watch", `w${i}`, { until })) });
    await notice("n", { starts_at: "whenever", ends_at: "later" });
    const f = await feed();
    expect(f.warnings!.map(w => w.until)).toEqual(Array(5).fill(null));
    expect(f.notices![0]).toMatchObject({ startsAt: null, endsAt: null });
  });
});

// ---------- unknown, or none ----------

describe("null means unknown and [] means none", () => {
  const nothing = { weather: null, warnings: null, notices: null, events: null };
  it("is null for what was never stored, while no notices is a known none", async () => {
    expect(await feed()).toMatchObject({ weather: null, warnings: null, notices: [], events: null, updatedAt: { weather: null, warnings: null, notices: halifaxIso(NOW), events: null } });
  });
  it("is [] for lists that are known to be empty", async () => {
    await store("alerts", { items: [] });
    await storeEvents([]);
    expect(await feed()).toMatchObject({ warnings: [], notices: [], events: [] });
  });
  it("answers 200 with nulls when the database is down", async () => {
    await storeAll();
    const r = await ask({}, watched(/./).env);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ v: 1, ...nothing, updatedAt: nothing });
  });
  it("loses only the notices when only their query fails, and the rest when only the feeds' does", async () => {
    await storeAll();
    const full = await feed();
    expect(await feed(NOW, watched(/FROM stories/).env)).toEqual({ ...full, notices: null, updatedAt: { ...full.updatedAt, notices: null } });
    const noFeeds = await feed(NOW, watched(/FROM feeds/).env);
    expect(noFeeds).toEqual({ ...full, ...nothing, notices: full.notices, updatedAt: { ...nothing, notices: full.generatedAt } });
  });
  it.each([["weather", "weather"], ["alerts", "warnings"], ["events", "events"]] as const)("loses only its own part when the stored %s can't be read", async (name, key) => {
    await storeAll();
    const full = await feed();
    for (const broken of ["{not json", "null", "{}", "[]", '"text"', '{"items":{},"events":"none"}']) {
      await store(name, broken);
      expect(await feed(), broken).toEqual({ ...full, [key]: null });
    }
  });
});

describe("too old to trust", () => {
  it("drops weather observed over 3 hours ago, however lately it was fetched", async () => {
    await store("weather", { ...WEATHER, observedAt: utc(NOW - 3 * HOUR) });
    expect((await feed()).weather).not.toBeNull();
    const later = await feed(NOW + 1000);
    expect(later.weather).toBeNull();
    expect(later.updatedAt.weather).toBe("2026-12-17T13:05:00-04:00");
  });
  it("drops weather without a readable time or temperature", async () => {
    for (const bad of [{ observedAt: "" }, { observedAt: "lately" }, { tempC: null }, { tempC: "3" }]) {
      await store("weather", { ...WEATHER, ...bad });
      expect((await feed()).weather, JSON.stringify(bad)).toBeNull();
    }
  });
  it("drops a warnings list not refreshed for over 3 hours, even an empty one", async () => {
    for (const items of [[], [alert("Warning", "Wind warning")]]) {
      await store("alerts", { items }, NOW - 3 * HOUR);
      expect((await feed()).warnings).toHaveLength(items.length);
      const later = await feed(NOW + 1000);
      expect(later.warnings).toBeNull();
      expect(later.updatedAt.warnings).toBe("2026-12-17T10:10:00-04:00");
    }
  });
  it("doesn't call it a quiet day when the events list has run out", async () => {
    await storeEvents([event("Last week", "2026-12-10T10:00", "2026-12-10T11:00")], "2026-12-16");
    expect((await feed()).events).toBeNull();
    await storeEvents([event("This morning", `${TODAY}T10:00`, `${TODAY}T11:00`)], TODAY);
    expect((await feed()).events).toEqual([]);
  });
});

describe("warnings", () => {
  it("keeps one whose until has passed, since it may have been extended", async () => {
    await store("alerts", { items: [alert("Warning", "Wind warning", { until: utc(NOW - HOUR) })] });
    expect((await feed()).warnings).toEqual([{ kind: "Warning", title: "Wind warning", until: "2026-12-17T12:10:00-04:00" }]);
  });
  it("gives at most 20, dropping statements before any warning", async () => {
    await store("alerts", { items: [...Array.from({ length: 30 }, (_, i) => alert("Statement", `s${i}`)), alert("Watch", "watch"), alert("Warning", "warning")] });
    const w = (await feed()).warnings!;
    expect(w).toHaveLength(20);
    expect(w.slice(0, 3).map(x => x.title)).toEqual(["warning", "watch", "s0"]);
  });
  it("puts warnings first, then watches, then statements, each newest first", async () => {
    const old = { publishedAt: utc(NOW - 5 * HOUR) };
    await store("alerts", { items: [alert("Statement", "s"), alert("Watch", "old watch", old), alert("Warning", "old warning", old), alert("Watch", "new watch"), alert("Warning", "new warning"), { ...alert("Warning", "not weather"), cat: "Traffic" }] });
    expect((await feed()).warnings!.map(w => `${w.kind}: ${w.title}`)).toEqual(["Warning: new warning", "Warning: old warning", "Watch: new watch", "Watch: old watch", "Statement: s"]);
  });
});

// ---------- notices ----------

describe("which notices", () => {
  it("are developing notices only", async () => {
    await notice("yes");
    for (const stage of ["draft", "archived", "discarded"]) await notice(stage, { stage });
    for (const kind of ["article", "skip"]) await notice(kind, { kind });
    expect(await ids()).toEqual(["yes"]);
  });
  it("never include one we've stopped updating, even an urgent, weather or outage one still inside the week", async () => {
    await notice("fire", { stage: "archived", headline: "Fire on Barrington Street" });
    await notice("weather-wind-warning-2026-12-17", { stage: "archived", status_label: "Ongoing" });
    await notice("ns-power-outages-2026-12-17", { stage: "archived", status_label: "Ongoing" });
    expect(await ids()).toEqual([]);
  });
  it("are from the last 7 days, to the second, whatever offset their time is stored with", async () => {
    await notice("edge", { published_at: utc(NOW - 7 * DAY) });
    await notice("old", { published_at: utc(NOW - 7 * DAY - 1000) });
    // The same two moments written in other zones, where the text alone sorts on the wrong side
    await notice("edge-west", { published_at: "2026-12-10T05:10:00-12:00" });
    await notice("old-east", { published_at: "2026-12-11T07:09:59+14:00" });
    await notice("unreadable", { published_at: "recently" });
    expect((await ids()).sort()).toEqual(["edge", "edge-west"]);
  });
  it("aren't superseded, or over by their label or headline", async () => {
    await notice("yes");
    await notice("superseded", { superseded_by: "yes" });
    await notice("lifted", { status_label: "Lifted" });
    await notice("reopened", { headline: "Robie Street reopened" });
    expect(await ids()).toEqual(["yes"]);
  });
  it("go at their end time", async () => {
    await notice("plain", { ends_at: utc(NOW) });
    expect(await ids(NOW - 1000)).toEqual(["plain"]);
    expect(await ids(NOW)).toEqual([]);
  });
  it("go once their status says Restored or Completed, but not for those words in a headline", async () => {
    await notice("restored", { status_label: "Restored" });
    await notice("completed", { status_label: "Completed early" });
    await notice("partly", { headline: "Power restored to some of Bedford" });
    expect(await ids()).toEqual(["partly"]);
  });
  it("stay when they're urgent and the status says Restored or Completed, which needn't mean it's safe", async () => {
    await notice("evac", { status_label: "Evacuation completed", headline: "Evacuation of two streets" });
    await notice("boil", { status_label: "Water restored", headline: "Boil-water advisory for Bedford", published_at: utc(NOW - 2 * HOUR) });
    expect(await ids()).toEqual(["evac", "boil"]);
  });
  it("carry the label readers see now", async () => {
    await notice("n", { status_label: "Upcoming", starts_at: utc(NOW), ends_at: utc(NOW + HOUR) });
    expect((await feed(NOW - 1000)).notices![0].status).toBe("Upcoming");
    expect((await feed(NOW)).notices![0].status).toBe("Scheduled");
  });
  it("are at most 8, urgent first, then newest first", async () => {
    for (let i = 1; i <= 9; i++) await notice(`n${i}`, { published_at: utc(NOW - i * HOUR) });
    await notice("boil", { headline: "Boil-water advisory for Bedford", published_at: utc(NOW - 6 * DAY) });
    await notice("fire", { headline: "Fire on Barrington Street", published_at: utc(NOW - 5 * DAY) });
    expect(await ids()).toEqual(["fire", "boil", "n1", "n2", "n3", "n4", "n5", "n6"]);
    expect((await feed()).notices!.map(n => n.urgent)).toEqual([true, true, false, false, false, false, false, false]);
  });
  it("are the newest 8 when more than 8 are urgent", async () => {
    for (let i = 1; i <= 10; i++) await notice(`fire${i}`, { headline: "Fire on Barrington Street", published_at: utc(NOW - i * HOUR) });
    await notice("road", { published_at: utc(NOW) });
    expect(await ids()).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map(i => `fire${i}`));
  });
});

describe("nothing is told twice", () => {
  it("keeps only the newest outage notice", async () => {
    await notice("ns-power-outages-2026-12-16", { published_at: utc(NOW - DAY) });
    await notice("ns-power-outages-2026-12-17");
    await notice("road", { published_at: utc(NOW - 2 * DAY) });
    expect(await ids()).toEqual(["ns-power-outages-2026-12-17", "road"]);
  });
  it.each(["Ended", "Restored", "Completed"])("doesn't bring back yesterday's outage notice once the newest is %s", async status_label => {
    await notice("ns-power-outages-2026-12-16", { published_at: utc(NOW - DAY) });
    await notice("ns-power-outages-2026-12-17", { status_label });
    expect(await ids()).toEqual([]);
  });
  it("never drops an urgent notice still in effect, whatever its id, whether or not the warnings list is known", async () => {
    await notice("ns-power-outages-2026-12-17");
    await notice("ns-power-outages-2026-12-16", { headline: "Outage: shelter in place in Dartmouth", published_at: utc(NOW - DAY) });
    await notice("weather-surge-2026-12-15", { headline: "Storm surge: evacuation of two streets", published_at: utc(NOW - 2 * DAY) });
    await notice("weather-fire-2026-12-14", { headline: "Fire weather", status_label: "Ended", published_at: utc(NOW - 3 * DAY) });
    const want = ["ns-power-outages-2026-12-16", "weather-surge-2026-12-15", "ns-power-outages-2026-12-17"];
    expect(await ids()).toEqual(want);
    await store("alerts", { items: [] });
    expect(await ids()).toEqual(want);
  });
  it("keeps a weather notice published since the warnings list was refreshed, which can't know about it", async () => {
    await store("alerts", { items: [] }, NOW - 20 * MIN);
    await notice("weather-before", { published_at: utc(NOW - 21 * MIN) });
    await notice("weather-same", { published_at: utc(NOW - 20 * MIN) });
    await notice("weather-since", { published_at: utc(NOW - 19 * MIN) });
    for (let i = 0; i < 8; i++) await notice(`road${i}`, { published_at: utc(NOW - MIN) });
    const n = (await feed()).notices!;
    expect(n.map(x => x.id)).toEqual(["weather-since", "road0", "road1", "road2", "road3", "road4", "road5", "road6"]);
    expect(n[0].urgent).toBe(false);
    // Issued before the refresh but posted after it: the list can't be relied on to have it
    await notice("weather-late", { published_at: utc(NOW - 22 * MIN), developing_since: utc(NOW - 10 * MIN) });
    expect((await ids()).slice(0, 2)).toEqual(["weather-since", "weather-late"]);
    // The next refresh covers both
    await store("alerts", { items: [] }, NOW - 5 * MIN);
    expect((await ids())[0]).toBe("road0");
  });
  it("puts the weather notice straight after the urgent ones when the warnings list isn't known, so newer ones can't push it out", async () => {
    await notice("weather-wind-2026-12-16", { headline: "Wind warning in effect", published_at: utc(NOW - DAY) });
    await notice("fire", { headline: "Fire on Barrington Street", published_at: utc(NOW - 2 * DAY) });
    for (let i = 0; i < 9; i++) await notice(`road${i}`);
    const n = (await feed()).notices!;
    expect(n.map(x => x.id)).toEqual(["fire", "weather-wind-2026-12-16", "road0", "road1", "road2", "road3", "road4", "road5"]);
    expect(n.map(x => x.urgent).slice(0, 3)).toEqual([true, false, false]);
  });
  it("leaves weather notices to the warnings list while it's known, even when empty", async () => {
    await notice("weather-wind-2026-12-17");
    await notice("road", { published_at: utc(NOW - 2 * HOUR) });
    await store("alerts", { items: [] });
    expect(await ids()).toEqual(["road"]);
  });
  it("keeps every weather notice still in effect when the warnings list isn't known", async () => {
    await notice("weather-rain-2026-12-15", { published_at: utc(NOW - 2 * DAY) });
    await notice("weather-snow-2026-12-16", { published_at: utc(NOW - DAY) });
    await notice("weather-wind-2026-12-17", { status_label: "Ended" });
    const want = ["weather-snow-2026-12-16", "weather-rain-2026-12-15"];
    expect(await ids()).toEqual(want);
    await store("alerts", { items: [] }, NOW - 4 * HOUR);
    expect(await ids()).toEqual(want);
  });
});

describe("urgent and over, the same as the site's alert bar", () => {
  const SECTIONS = ["City Hall", "Halifax Water", "halifax water", "Fire and emergency", "Emergency management", "Police", "Road closures", "Transportation", "Winter operations", "Water", "Halifax Transit", "Province", "Campfire permits", ""];
  const HEADLINES = ["Boil water advisory for Bedford", "BOIL-WATER notice", "Boil order for one street", "Boiler replacement closes the pool", "Water quality advisory", "One Street - Emergency Water Service Shut Down",
    "Police look for missing man", "Missing youth located", "Dismissing a rumour", "Evacuation of two streets", "Residents evacuated", "Re-evacuated area", "Shelter in place in Dartmouth", "Shelter in place lifted",
    "Fire on Barrington Street", "Firefighters recruiting", "Shots fired at a Williamswood home", "Firearm charges laid", "Fireworks at the waterfront", "House fire on Main Street", "Fires in two buildings", "Fire-damaged home", "Firefighting crews on scene", "Wildfire near Tantallon", "Wildfires burning in two counties", "Campfire Lane closed for paving", "Fire hydrant flushing in Bedford", "Hazmat crews on scene", "Non-emergency line is down", "Emergencyline test", "Emergency alert test",
    "Overnight parking ban in effect", "Snow clearing on Main Street", "Water main work on Quinpool Road", "Ferry cancelled", "Ferry canceled", "Lane closure on Robie Street", "Bridge reopened", "Overnight work", "Work is over",
    "Robie Street closure ended", "Homicide arrest, suspect charged", "9,884 customers without power", "Wind warning in effect", "City offices closed", "Final update: road flooding", "Resolved: outage", "Power restored to some of Bedford", "Paving completed on one street", ""];
  const LABELS = ["", "Ongoing", "Upcoming", "Scheduled", "Scheduled time over", "Lifted", "Final update", "Resolved", "Reopened", "Located", "Cancelled", "Canceled", "Ended", "Restored", "Completed", "Update"];
  // The one deliberate difference: these statuses are over here unless it's urgent, while the site still lists the notice
  const STRICTER = ["Restored", "Completed"];
  it("calls a fire or wildfire urgent, but not shots fired, firearms or fireworks (#198)", () => {
    const site = (headline: string) => { const n = { section: "Police", headline, statusLabel: "" }; return noticeSeverity(n, noticeType(n)); };
    for (const h of ["Two men arrested and charged after shots fired at a Williamswood home", "Firearm charges laid", "Fireworks at the waterfront"]) {
      expect(onAlertBar("Police", h), h).toBe(false);
      expect(site(h), h).not.toBe("urgent");
    }
    for (const h of ["House fire on Main Street", "Fires in two buildings", "Fire-damaged home", "Firefighters battle a blaze", "Wildfire near Tantallon"]) {
      expect(onAlertBar("Police", h), h).toBe(true);
      expect(site(h), h).toBe("urgent");
    }
  });
  it("agrees with notices.js on every mix of section, headline and label, but for the statuses Restored and Completed", () => {
    const seen = new Set<string>();
    for (const section of SECTIONS) for (const headline of HEADLINES) for (const statusLabel of LABELS) {
      const n = { section, headline, statusLabel }, site = noticeSeverity(n, noticeType(n));
      const urgent = onAlertBar(section, headline), over = saysOver(statusLabel, headline, urgent);
      const what = JSON.stringify(n);
      expect(over, what).toBe(site === "resolved" || (site !== "urgent" && STRICTER.includes(statusLabel)));
      if (site !== "resolved") expect(urgent, what).toBe(site === "urgent");
      seen.add(`${site} ${urgent}`);
    }
    // The mix really has every answer in it
    expect([...seen].sort()).toEqual(["disruption false", "info false", "resolved false", "resolved true", "urgent true"]);
  });
});

// ---------- events ----------

describe("which events, in Home's order", () => {
  it("puts those to start first, then under way, then all day, then later days by day", async () => {
    await storeEvents([
      event("all day", TODAY, TODAY), event("under way", `${TODAY}T10:00`, `${TODAY}T16:00`), event("under way first", `${TODAY}T09:00`, `${TODAY}T14:00`),
      event("evening", `${TODAY}T18:30`, `${TODAY}T19:30`), event("afternoon", `${TODAY}T14:00`, `${TODAY}T15:00`),
      event("sat all day", "2026-12-19", "2026-12-19"), event("sat", "2026-12-19T20:00", "2026-12-19T21:00"), event("fri", "2026-12-18T10:00", "2026-12-18T11:00"), event("sun", "2026-12-20T10:00"),
    ]);
    expect(await titles()).toEqual(["afternoon", "evening", "under way first", "under way", "all day", "fri", "sat", "sat all day"]);
  });
  it("leaves out cancelled, ended, untitled and unreadable ones, and keeps the rest", async () => {
    await storeEvents([
      event("cancelled", `${TODAY}T15:00`, "", { cancelled: true }), event("over", `${TODAY}T10:00`, `${TODAY}T13:10`), event("started, no end", `${TODAY}T13:00`), event("", `${TODAY}T15:00`),
      ...[undefined, null, "", "soon", 5, "2026-13-40T10:00", "2026-12-32", "2026-02-30T10:00", "2027-02-30", "2026-12-18T25:00"].map(bad => event("unreadable", bad)), null, "text",
      event("kept", `${TODAY}T13:11`),
    ]);
    expect(await titles()).toEqual(["kept"]);
  });
  it("gives all-day events plain dates, and no end that isn't known", async () => {
    await storeEvents([event("a", TODAY, "2026-12-19"), event("b", TODAY), event("c", `${TODAY}T15:00`, "later"), event("d", `${TODAY}T16:00`, "2026-12-18")]);
    expect((await feed()).events!.map(e => [e.title, e.startsAt, e.endsAt, e.allDay])).toEqual([
      ["c", "2026-12-17T15:00:00-04:00", null, false], ["d", "2026-12-17T16:00:00-04:00", null, false],
      ["a", TODAY, "2026-12-19", true], ["b", TODAY, null, true],
    ]);
  });
  it("agrees with Home's own code through a whole day, for today's events and for the first ones after it", async () => {
    const list = [
      event("all day", TODAY, TODAY), event("three days", "2026-12-16", "2026-12-18"), event("ended all day", "2026-12-15", TODAY), event("overnight", "2026-12-16T22:00", `${TODAY}T02:00`),
      event("morning", `${TODAY}T09:00`, `${TODAY}T11:00`), event("long", `${TODAY}T08:00`, `${TODAY}T20:00`), event("no end", `${TODAY}T12:00`), event("day end", `${TODAY}T07:00`, TODAY), event("cancelled", `${TODAY}T15:00`, "", { cancelled: true }),
      event("evening", `${TODAY}T18:30`, `${TODAY}T19:30`), event("sat all day", "2026-12-19", "2026-12-19"), event("sat", "2026-12-19T20:00"), event("sun", "2026-12-20T10:00"),
    ];
    await storeEvents(list);
    for (let t = Date.parse("2026-12-17T03:30:00Z"); t < Date.parse("2026-12-19T06:00:00Z"); t += 30 * MIN) {
      at(t);
      const home = homeEvents(list, 8);
      expect(home.length, utc(t)).toBeGreaterThan(0);
      expect((await titles(t))!.slice(0, home.length), utc(t)).toEqual(home);
    }
  });
  it("changes day at midnight in Halifax, not in UTC", async () => {
    await storeEvents([event("today", TODAY), event("late", `${TODAY}T23:00`, "2026-12-18T01:00"), event("tomorrow", "2026-12-18"), event("morning", "2026-12-18T09:00")]);
    const midnight = Date.parse("2026-12-18T04:00:00Z");
    expect(await titles(midnight - 1000)).toEqual(["late", "today", "morning", "tomorrow"]);
    expect(await titles(midnight)).toEqual(["morning", "late", "tomorrow"]);
  });
});

// ---------- over HTTP ----------

describe("GET /api/device/v1", () => {
  it("is public, cacheable, readable from any page, and the same for everyone", async () => {
    await storeAll();
    at(NOW);
    const w = watched();
    const r = await ask({ headers: { cookie: "th_session=s_someone", authorization: "Bearer x" } }, w.env);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(r.headers.get("cache-control")).toBe("public, max-age=60");
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    expect(r.headers.get("access-control-expose-headers")).toBe("etag");
    expect(r.headers.get("set-cookie")).toBeNull();
    expect(await r.json()).toEqual(await feed());
    // Two queries, neither about a person
    expect(w.asked).toHaveLength(2);
    expect(w.asked.join(" ")).not.toMatch(/users|sessions|room_stats|comments|author|\*/i);
  });
  it("answers HEAD with the same headers and no body", async () => {
    await storeAll();
    at(NOW);
    const get = await ask(), head = await ask({ method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    for (const h of ["etag", "cache-control", "content-type", "access-control-allow-origin", "access-control-expose-headers"]) expect(head.headers.get(h), h).toBe(get.headers.get(h));
  });
  it("refuses every other method without asking the database", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      const w = watched(), r = await ask({ method }, w.env);
      expect(r.status, method).toBe(405);
      expect(r.headers.get("allow"), method).toBe("GET, HEAD");
      expect(w.asked, method).toEqual([]);
    }
  });
  it("opens no other address, and lets pages elsewhere read no other route", async () => {
    for (const path of ["/api/device", "/api/device/v1/", "/api/device/v2"]) expect((await ask({}, env, `https://talkhalifax.ca${path}`)).status, path).toBe(404);
    for (const path of ["/api/stories", "/api/events"]) expect((await ask({}, env, `https://talkhalifax.ca${path}`)).headers.get("access-control-allow-origin"), path).toBeNull();
  });
  it("sends nothing to Environment Canada or anyone else", async () => {
    const out = vi.fn(async () => new Response("no", { status: 500 }));
    vi.stubGlobal("fetch", out);
    await ask();
    expect(out).not.toHaveBeenCalled();
  });
});

describe("the ETag", () => {
  const tagAt = async (t: number) => feedTag(await feed(t));
  it("is the same a minute later when nothing has changed", async () => {
    await storeAll();
    expect((await feed(NOW + MIN)).generatedAt).not.toBe((await feed()).generatedAt);
    expect(await tagAt(NOW + MIN)).toBe(await tagAt(NOW));
  });
  it("changes when any part does", async () => {
    await storeAll();
    const tags = [await tagAt(NOW)];
    const changes = [
      () => store("weather", { ...WEATHER, tempC: 4 }), () => store("alerts", { items: [] }), () => storeEvents([]), () => notice("another"),
      () => store("alerts", { items: [] }, NOW - MIN), // only refreshed again: see feedTag
      () => env.DB.prepare("DELETE FROM feeds WHERE name = 'events'").run(), // from none to unknown
    ];
    for (const change of changes) { await change(); tags.push(await tagAt(NOW)); }
    expect(new Set(tags).size).toBe(changes.length + 1);
  });
  it("gives a 304 with no body and the same headers to anyone who has it", async () => {
    await storeAll();
    at(NOW);
    const first = await ask(), tag = first.headers.get("etag")!, strong = tag.replace("W/", "");
    expect(tag).toMatch(/^W\/"[0-9a-f]{24}"$/);
    for (const method of ["GET", "HEAD"]) for (const have of [tag, strong, "*", ` * `, `"other", ${tag}`, `W/"a,b",${strong} , "c"`]) {
      const r = await ask({ method, headers: { "if-none-match": have } });
      expect(r.status, have).toBe(304);
      expect(await r.text(), have).toBe("");
      for (const h of ["etag", "cache-control", "access-control-allow-origin", "access-control-expose-headers"]) expect(r.headers.get(h), `${h} ${have}`).toBe(first.headers.get(h));
    }
    for (const have of ['"other"', "", strong.replaceAll('"', ""), `"x${strong.slice(1)}`]) expect((await ask({ headers: { "if-none-match": have } })).status, have).toBe(200);
  });
});

describe("the shared copy", () => {
  it("answers the next screen without the database, whatever its query string", async () => {
    await storeAll();
    at(NOW);
    const first = await ask(), w = watched(/./), second = await ask({}, w.env, `${URL_}?x=1`);
    expect(w.asked).toEqual([]);
    expect(await second.json()).toEqual(await first.json());
    expect(second.headers.get("etag")).toBe(first.headers.get("etag"));
    expect((await ask({ headers: { "if-none-match": first.headers.get("etag")! } }, w.env)).status).toBe(304);
  });
  it("is kept for 60 seconds when whole, and 15 with a part missing, here and on the screen", async () => {
    await storeAll();
    at(NOW);
    for (const [bad, age] of [[/(?!)/, 60], [/FROM stories/, 15], [/FROM feeds/, 15]] as const) {
      await caches.default.delete(CACHE_KEY);
      const first = await ask({}, watched(bad).env), tag = first.headers.get("etag")!, w = watched();
      expect((await caches.default.match(CACHE_KEY))!.headers.get("cache-control"), String(bad)).toBe(`public, max-age=${age}`);
      // The next screen gets the same answer and the same age, as a 200 or a 304, without the database
      const next = await ask({}, w.env), same = await ask({ headers: { "if-none-match": tag } }, w.env);
      expect(await next.json(), String(bad)).toEqual(await first.json());
      expect([next.status, same.status]).toEqual([200, 304]);
      for (const r of [first, next, same]) expect(r.headers.get("cache-control"), String(bad)).toBe(`public, max-age=${age}`);
      expect(w.asked).toEqual([]);
    }
  });
  it("is asked for again when the one kept has no ETag, and replaced", async () => {
    await storeAll();
    at(NOW);
    await caches.default.put(CACHE_KEY, new Response('{"v":0}', { headers: { "cache-control": "public, max-age=60" } }));
    const r = await ask();
    expect(r.headers.get("etag")).toMatch(/^W\/"/);
    expect(await r.json()).toMatchObject({ v: 1 });
    expect((await caches.default.match(CACHE_KEY))!.headers.get("etag")).toBe(r.headers.get("etag"));
  });
});

describe("the notices query", () => {
  it("walks the published index for the range and the order, with no sort and no full scan", async () => {
    const w = watched();
    await feed(NOW, w.env);
    const plan = await env.DB.prepare(`EXPLAIN QUERY PLAN ${w.asked.find(q => q.includes("FROM stories"))}`).bind(utc(NOW)).all<{ detail: string }>();
    expect(plan.results.map(r => r.detail)).toEqual(["SEARCH stories USING INDEX stories_published (published_at>?)"]);
  });
});
