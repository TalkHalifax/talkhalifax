import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../../src/index";
import { mcp } from "../../src/mcp";
import { contentArgs, contentData } from "../../src/routes/admin-api";
import { labelNow } from "../../src/routes/story-rows";
import { NewsroomError, isUrgent, reviewUpdate, saveStory } from "../../src/stories";
import { halifaxTime, sendDraft, sendUpdate } from "../../src/telegram";
import { env, makeStory, storyInput, storyRow, withTelegram } from "./helpers";

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const START = "2026-12-20T13:00:00Z", END = "2026-12-20T21:00:00Z";
const start = Date.parse(START), end = Date.parse(END);
const notice = (over: Record<string, unknown> = {}) => ({ kind: "notice", statusLabel: "Upcoming", ...over });
const update = (id: string, changes: Record<string, unknown>) => saveStory(env, id, changes, { mode: "update" });
const times = async (id: string) => { const s = await storyRow(id); return [s!.starts_at, s!.ends_at]; };
const setClock = (t: number) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(t); };
type Out = Record<string, unknown>;
const read = async (path: string) => (await worker.fetch(new Request(`https://site.test${path}`), env, ctx)).json<{ story: Out; stories: Out[] }>();
/** The bindings with Telegram on, and the text of each message sent to the editor. */
function telegramTexts() {
  const tg = withTelegram(), texts: string[] = [], reply = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => { texts.push(JSON.parse(String(init?.body)).text); return reply(url, init); });
  return { tg, texts };
}

afterEach(() => { vi.useRealTimers(); });

describe("the label readers see", () => {
  it("follows the clock, changing exactly at the start and the end", () => {
    expect(labelNow("Upcoming", START, END, start - 1)).toBe("Upcoming");
    expect(labelNow("Upcoming", START, END, start)).toBe("Scheduled");
    expect(labelNow("Upcoming", START, END, end - 1)).toBe("Scheduled");
    expect(labelNow("Upcoming", START, END, end)).toBe("Scheduled time over");
  });
  it("takes Upcoming in any case", () => {
    for (const l of ["upcoming", "UPCOMING"]) expect(labelNow(l, START, END, start)).toBe("Scheduled");
  });
  it("keeps any other label until the end passes", () => {
    for (const l of ["Ongoing", "Update", ""]) {
      expect(labelNow(l, START, END, start)).toBe(l);
      expect(labelNow(l, START, END, end)).toBe("Scheduled time over");
    }
  });
  it("works with only an end", () => {
    expect(labelNow("Upcoming", null, END, end - 1)).toBe("Upcoming");
    expect(labelNow("Upcoming", null, END, end)).toBe("Scheduled time over");
  });
  it("never replaces a label that says how it ended", () => {
    // Every word in notices.js's RESOLVED and mcp.ts's LIVE_SQL
    for (const l of ["Lifted", "Final update", "Resolved", "Reopened", "Located", "Cancelled", "Canceled", "Ended", "Over", "Restored", "Completed", "completed early"])
      expect(labelNow(l, START, END, end + 1)).toBe(l);
  });
  it("ignores a missing or unparseable time", () => {
    for (const bad of [null, undefined, "", "soon"]) {
      expect(labelNow("Upcoming", bad, bad, end + 1)).toBe("Upcoming");
      expect(labelNow("Upcoming", START, bad, end + 1)).toBe("Upcoming");
      expect(labelNow("Upcoming", bad, END, start)).toBe("Upcoming");
    }
  });
});

describe("saving a notice's times", () => {
  it("stores them in UTC, with a version snapshot", async () => {
    await makeStory("n", notice({ startsAt: "2026-12-20T09:00:00-04:00", endsAt: "2026-12-20T21:00:00.000Z" }));
    expect(await times("n")).toEqual([START, END]);
    const v = await env.DB.prepare("SELECT snapshot FROM story_versions WHERE story_id = 'n' AND version = 1").first<{ snapshot: string }>();
    expect(JSON.parse(v!.snapshot)).toMatchObject({ starts_at: START, ends_at: END });
  });
  it("changes one and leaves the other, and clears with null", async () => {
    await makeStory("n", notice({ startsAt: START, endsAt: END }));
    await update("n", { endsAt: "2026-12-21T21:00:00Z" });
    expect(await times("n")).toEqual([START, "2026-12-21T21:00:00Z"]);
    await update("n", { headline: "Same times" });
    expect(await times("n")).toEqual([START, "2026-12-21T21:00:00Z"]);
    await update("n", { startsAt: null });
    expect(await times("n")).toEqual([null, "2026-12-21T21:00:00Z"]);
    await update("n", { endsAt: null });
    expect(await times("n")).toEqual([null, null]);
  });
  it("takes an end alone, and an end equal to the start", async () => {
    await makeStory("alone", notice({ endsAt: END }));
    expect(await times("alone")).toEqual([null, END]);
    await makeStory("same", notice({ startsAt: START, endsAt: START }));
    expect(await times("same")).toEqual([START, START]);
  });
  it("refuses anything but a full date and time with a zone", async () => {
    for (const endsAt of ["", "Friday", "2026-12-20", "2026-12-20T21:00:00", "2026-02-30T21:00:00Z", "2026-13-01T21:00:00Z", "2026-12-20T25:00:00Z", 1797800400000, true, {}]) {
      const err = await saveStory(env, "bad", storyInput(notice({ endsAt })), { mode: "create" }).then(() => null, e => e);
      expect(err, JSON.stringify(endsAt)).toBeInstanceOf(NewsroomError);
      expect(err.message).toMatch(/^endsAt must be an ISO 8601/);
    }
    await expect(saveStory(env, "bad", storyInput(notice({ startsAt: "noon", endsAt: END })), { mode: "create" })).rejects.toThrow(/^startsAt must be an ISO 8601/);
    expect(await storyRow("bad")).toBeNull();
  });
  it("refuses a start with no end, and an end before the start", async () => {
    await expect(saveStory(env, "bad", storyInput(notice({ startsAt: START })), { mode: "create" })).rejects.toThrow(/needs an endsAt/);
    await expect(saveStory(env, "bad", storyInput(notice({ startsAt: END, endsAt: START })), { mode: "create" })).rejects.toThrow(/before startsAt/);
  });
  it("checks a changed time against the stored other one", async () => {
    await makeStory("n", notice({ startsAt: START, endsAt: END }));
    await expect(update("n", { startsAt: "2026-12-21T13:00:00Z" })).rejects.toThrow(/before startsAt/);
    await expect(update("n", { endsAt: "2026-12-19T21:00:00Z" })).rejects.toThrow(/before startsAt/);
    await expect(update("n", { endsAt: null })).rejects.toThrow(/needs an endsAt/);
    expect(await times("n")).toEqual([START, END]);
  });
  it("is for notices only, judged on what the story will be", async () => {
    await expect(saveStory(env, "bad", storyInput({ endsAt: END }), { mode: "create" })).rejects.toThrow(/only for notices/);
    await makeStory("a");
    await expect(update("a", { endsAt: END })).rejects.toThrow(/only for notices/);
    await update("a", { kind: "notice", endsAt: END });
    expect(await times("a")).toEqual([null, END]);
    await expect(update("a", { kind: "article" })).rejects.toThrow(/only for notices/);
    await update("a", { kind: "article", endsAt: null });
    expect(await storyRow("a")).toMatchObject({ kind: "article", ends_at: null });
  });
});

describe("a change to the times on a published notice", () => {
  it("waits for the editor, named in plain words, and applies once approved", async () => {
    await makeStory("n", notice({ startsAt: START, endsAt: END }));
    const { tg, texts } = telegramTexts();
    // 5 p.m. in Halifax, sent with Toronto's offset
    const r = await saveStory(tg, "n", { startsAt: null, endsAt: "2026-12-21T16:00:00-05:00" }, { mode: "update" });
    expect(r.pending).toBeTruthy();
    expect(await times("n")).toEqual([START, END]);
    expect(texts[0]).toContain("<b>Scheduled start:</b> removed\n<b>Scheduled end:</b> Mon, Dec. 21, 2026, 5:00 p.m.\n");
    expect(await reviewUpdate(tg, Number(String(r.pending).slice(1)), "approve")).toBe(true);
    expect(await times("n")).toEqual([null, "2026-12-21T21:00:00Z"]);
  });
  it("is checked before it's held", async () => {
    await makeStory("n", notice({ startsAt: START, endsAt: END }));
    await expect(saveStory(withTelegram(), "n", { endsAt: "2026-12-19T21:00:00Z" }, { mode: "update" })).rejects.toThrow(/before startsAt/);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM pending_updates").first<{ n: number }>())!.n).toBe(0);
  });
  it("never goes out with a numbers-only update to a live-conditions notice", async () => {
    const id = "ns-power-outages-2026-12-20", headline = "42 customers without power";
    // Times can't be saved on this id, so they're seeded: clearing them is the only time change that gets past the check
    await makeStory(id, { kind: "notice", headline: "9,884 customers without power" }, { starts_at: START, ends_at: END });
    const r = await saveStory(withTelegram(), id, { headline, startsAt: null, endsAt: null }, { mode: "update" });
    expect(r.autoApplied).toBeUndefined();
    expect(r.pending).toBeTruthy();
    expect(await times(id)).toEqual([START, END]);
    expect(await reviewUpdate(withTelegram(), Number(String(r.pending).slice(1)), "approve")).toBe(true);
    expect(await storyRow(id)).toMatchObject({ headline, starts_at: null, ends_at: null });
    await expect(saveStory(withTelegram(), id, { headline: "41 customers without power", endsAt: END }, { mode: "update" })).rejects.toThrow(/urgent notice/);
    expect(await storyRow(id)).toMatchObject({ headline, ends_at: null });
  });
});

describe("an urgent notice can't have times, so it never reads as over by itself", () => {
  const URGENT = ["Boil water advisory for Bedford", "BOIL-WATER notice", "Boil order for one street", "Water Quality advisory", "One Street - Emergency Water Service Shut Down",
    "Police look for missing man", "Evacuation of two streets", "Residents evacuated", "Shelter in place in Dartmouth", "Fire on Barrington Street", "Hazmat crews on scene", "House fire on Main Street", "Fires in two buildings", "Firefighters battle a blaze", "Wildfire near Tantallon"];
  it("knows one by its id, headline or section", () => {
    for (const id of ["weather-wind-warning-2026-12-20", "ns-power-outages-2026-12-20"]) expect(isUrgent(id, "A headline", "Province"), id).toBe(true);
    for (const h of URGENT) expect(isUrgent("n", h, "City Hall"), h).toBe(true);
    for (const s of ["Fire and emergency", "Emergency management"]) expect(isUrgent("n", "A headline", s), s).toBe(true);
  });
  it("leaves scheduled work alone", () => {
    for (const h of ["Lane closure on Robie Street", "Water main work on Quinpool Road", "Boiler replacement closes the pool", "Overnight ferry changes", "Campfire Lane closed for paving", "Shots fired at a home", "Firearm charges laid", "Fireworks at the waterfront"])
      expect(isUrgent("road-work", h, "Road closures"), h).toBe(false);
    // On the site, Halifax Water's section outranks "fire" in the headline
    expect(isUrgent("hw-hydrants", "Fire hydrant flushing in Bedford", "Halifax Water")).toBe(false);
    expect(isUrgent("hw-boil", "Boil water advisory", "Halifax Water")).toBe(true);
  });
  it("is refused when created with times, and saved without them or with null", async () => {
    const cases: [string, Record<string, unknown>][] = [["weather-wind-warning-2026-12-20", {}], ["ns-power-outages-2026-12-20", {}],
      ...URGENT.map((headline, i): [string, Record<string, unknown>] => [`urgent-${i}`, { headline }]), ["fire", { section: "Fire and emergency" }]];
    for (const [id, over] of cases) {
      const err = await saveStory(env, id, storyInput(notice({ ...over, endsAt: END })), { mode: "create" }).then(() => null, e => e);
      expect(err, id).toBeInstanceOf(NewsroomError);
      expect(err.message, id).toMatch(/urgent notice.*Set both to null/);
      expect(await storyRow(id), id).toBeNull();
      await makeStory(id, notice({ ...over, startsAt: null, endsAt: null }));
      await update(id, { dek: "Another dek", endsAt: null });
      await expect(update(id, { startsAt: START, endsAt: END }), id).rejects.toThrow(/urgent notice/);
      expect(await times(id), id).toEqual([null, null]);
    }
  });
  it("is refused when a notice with times becomes urgent, until they're cleared", async () => {
    await makeStory("n", notice({ startsAt: START, endsAt: END }));
    for (const change of [{ headline: "Boil water advisory" }, { section: "Fire and emergency" }, { headline: "Boil water advisory", startsAt: null }])
      await expect(update("n", change), JSON.stringify(change)).rejects.toThrow(/urgent notice.*Set both to null/);
    expect(await storyRow("n")).toMatchObject({ headline: "A headline", section: "City Hall", starts_at: START, ends_at: END });
    await update("n", { headline: "Boil water advisory", startsAt: null, endsAt: null });
    expect(await storyRow("n")).toMatchObject({ headline: "Boil water advisory", starts_at: null, ends_at: null });
  });
  it("is refused before it's held for the editor", async () => {
    await makeStory("n", notice({ startsAt: START, endsAt: END }));
    await expect(saveStory(withTelegram(), "n", { headline: "Boil water advisory" }, { mode: "update" })).rejects.toThrow(/urgent notice/);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM pending_updates").first<{ n: number }>())!.n).toBe(0);
  });
  it("still publishes numbers-only updates at once when it has no times", async () => {
    for (const [id, headline, next] of [["ns-power-outages-2026-12-20", "9,884 customers without power", "42 customers without power"], ["weather-wind-2026-12-20", "Winds to 90 km/h", "Winds to 100 km/h"]]) {
      await makeStory(id, { kind: "notice", headline });
      expect((await saveStory(withTelegram(), id, { headline: next }, { mode: "update" })).autoApplied, id).toBeTruthy();
      expect((await storyRow(id))!.headline).toBe(next);
    }
  });
  it("treats clearing times it doesn't have as no change, so numbers still publish at once", async () => {
    await makeStory("ns-power-outages-2026-12-20", { kind: "notice", headline: "9,884 customers without power" });
    const change = { headline: "42 customers without power", startsAt: null, endsAt: null };
    expect((await saveStory(withTelegram(), "ns-power-outages-2026-12-20", change, { mode: "update" })).autoApplied).toBeTruthy();
  });
});

describe("the schedule in the editor's Telegram messages", () => {
  const draft = async (over: Record<string, unknown>, id = "d") => {
    const { tg, texts } = telegramTexts();
    await saveStory(tg, id, storyInput(over), { mode: "create", review: true });
    return texts[0];
  };
  it("is in Halifax time, standard and daylight, whatever offset it came with", () => {
    for (const same of ["2026-12-16T13:00:00Z", "2026-12-16T09:00:00-04:00", "2026-12-16T22:00:00+09:00"]) expect(halifaxTime(same)).toBe("Wed, Dec. 16, 2026, 9:00 a.m.");
    expect(halifaxTime("2026-07-15T12:00:00Z")).toBe("Wed, July 15, 2026, 9:00 a.m.");
    // The hour before and after the clocks go back on Nov. 1, 2026
    expect(halifaxTime("2026-11-01T04:30:00Z")).toBe("Sun, Nov. 1, 2026, 1:30 a.m.");
    expect(halifaxTime("2026-11-01T05:30:00Z")).toBe("Sun, Nov. 1, 2026, 1:30 a.m.");
    // Midnight and noon, and the evening before in Halifax
    expect(halifaxTime("2026-12-16T04:00:00Z")).toBe("Wed, Dec. 16, 2026, 12:00 a.m.");
    expect(halifaxTime("2026-12-16T16:05:00Z")).toBe("Wed, Dec. 16, 2026, 12:05 p.m.");
    expect(halifaxTime("2026-12-16T03:59:00Z")).toBe("Tue, Dec. 15, 2026, 11:59 p.m.");
  });
  it("shows on a draft notice, with its status", async () => {
    expect(await draft(notice({ startsAt: START, endsAt: END })))
      .toContain("City Hall · Halifax\n<b>Status:</b> Upcoming\n<b>Scheduled start:</b> Sun, Dec. 20, 2026, 9:00 a.m.\n<b>Scheduled end:</b> Sun, Dec. 20, 2026, 5:00 p.m.\n\n");
  });
  it("shows only what's set", async () => {
    const text = await draft({ kind: "notice", endsAt: END });
    expect(text).toContain("City Hall · Halifax\n<b>Scheduled end:</b> Sun, Dec. 20, 2026, 5:00 p.m.\n\n");
    expect(text).not.toMatch(/Status:|Scheduled start:/);
  });
  it("adds nothing to a notice without any, or to an article", async () => {
    for (const text of [await draft({ kind: "notice" }), await draft({ statusLabel: "Upcoming" }, "article")]) {
      expect(text).toContain("City Hall · Halifax\n\nA sentence.");
      expect(text).not.toMatch(/Status:|Scheduled/);
    }
  });
  it("shows an unreadable time escaped, as it is", async () => {
    await makeStory("d", notice(), { stage: "draft", starts_at: "<soon> & later", ends_at: END });
    const { tg, texts } = telegramTexts();
    expect(await sendDraft(tg, "d")).toBe("sent");
    expect(texts[0]).toContain("<b>Scheduled start:</b> &lt;soon&gt; &amp; later\n<b>Scheduled end:</b> Sun, Dec. 20, 2026, 5:00 p.m.");
    const p = await env.DB.prepare("INSERT INTO pending_updates (story_id, input, author, created_at) VALUES ('d', ?, '', 0)").bind(JSON.stringify({ endsAt: "<never>" })).run();
    expect(await sendUpdate(tg, Number(p.meta.last_row_id))).toBe("sent");
    expect(texts[1]).toContain("<b>Scheduled end:</b> &lt;never&gt;");
  });
  it("stays when a long body is trimmed to fit", async () => {
    const body = Array.from({ length: 30 }, (_, i) => `${i} ${"x".repeat(300)}`);
    const text = await draft(notice({ startsAt: START, endsAt: END, body }));
    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text).toContain("<b>Scheduled end:</b> Sun, Dec. 20, 2026, 5:00 p.m.");
    expect(text).toContain("\n…\n");
    expect(text).toContain("Source: <a href=");
  });
});

describe("what each reader of a notice gets", () => {
  it("readers and admin see the label move on with the clock, with nothing saved in between", async () => {
    setClock(start - 1000);
    await makeStory("n", notice({ startsAt: START, endsAt: END }));
    const before = await storyRow("n");
    for (const [at, label] of [[start - 1000, "Upcoming"], [start, "Scheduled"], [end - 1000, "Scheduled"], [end, "Scheduled time over"]] as const) {
      setClock(at);
      const want = { statusLabel: label, startsAt: START, endsAt: END };
      expect((await read("/api/stories/n")).story).toMatchObject(want);
      expect((await read("/api/stories")).stories[0]).toMatchObject(want);
      expect((await contentData(env, contentArgs({})!, at)).items[0].label).toBe(label);
    }
    expect(await storyRow("n")).toEqual(before);
  });
  it("the newsroom's get_story keeps the saved label and the raw times", async () => {
    await makeStory("n", notice({ startsAt: START, endsAt: END }));
    setClock(end + 1000);
    const r = await mcp(new Request("https://site/mcp", {
      method: "POST", headers: { authorization: "Bearer test-token", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_story", arguments: { id: "n" } } }),
    }), { ...env, NEWSROOM_TOKEN: "test-token" });
    const d = await r.json<{ result: { content: { text: string }[] } }>();
    expect(JSON.parse(d.result.content[0].text).story).toMatchObject({ status_label: "Upcoming", starts_at: START, ends_at: END });
  });
  it("a notice without times keeps its label, however old", async () => {
    await makeStory("n", notice());
    setClock(Date.now() + 365 * 864e5);
    expect((await read("/api/stories/n")).story).toMatchObject({ statusLabel: "Upcoming", startsAt: null, endsAt: null });
    expect((await contentData(env, contentArgs({})!, Date.now())).items[0].label).toBe("Upcoming");
  });
});
