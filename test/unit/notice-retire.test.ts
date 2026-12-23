import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../../src/env";
import worker from "../../src/index";
import { mcp } from "../../src/mcp";
import { halifaxDate, lastListed, listedDates } from "../../src/notice-dates";
import { type NoticeRow, RETIRE_RULES, type Sources, decide, isEmergency, isLive, isMissingPerson, liveType, retireNotices, secondRead, summary } from "../../src/notice-retire";
import { CRON_JOBS } from "../../src/routes/cron-jobs";
import { RETIRED_LABEL, labelNow, saysEnded } from "../../src/routes/story-rows";
import { customersOut } from "../../src/sources";
import { archiveStory, endLiveNotice, reopenStory, reviewUpdate, saveStory } from "../../src/stories";
import { DAY, HOUR, env, makeUser, storyRow, withTelegram } from "./helpers";

const MIN = 60_000;
const NOW = Date.parse("2026-12-17T17:10:00Z"); // 1:10 p.m. in Halifax, a Thursday
const utc = (t: number) => new Date(t).toISOString().replace(/\.\d+Z$/, "Z");
const ago = (ms: number) => utc(NOW - ms);
const T = (s: string) => Date.parse(s);
/** Midnight in Halifax at the start of a winter day. */
const midnight = (day: string) => T(`${day}T04:00:00Z`);

/** A notice as the job reads it: a city one, posted Dec. 1, unless told otherwise. */
const row = (over: Partial<NoticeRow> = {}): NoticeRow => {
  const at = over.published_at ?? "2026-12-01T15:00:00Z";
  return {
    id: "a-notice", section: "Road closures", headline: "A notice", dek: "", facts: "[]", body: "[]", actions: "[]", status_label: "", superseded_by: null,
    published_at: at, developing_since: at, last_newsroom_update: at, last_checkin_at: null, ends_at: null, version: 1, ...over,
  };
};
const quietWater: Sources = { water: { changedAt: new Map(), unreadable: new Set() } };
const retires = (n: NoticeRow, now: number, sources: Sources = quietWater) => decide(n, now, sources).retire;
/** Kept a second before the moment, retired at it. */
function turnsAt(n: NoticeRow, moment: number, sources: Sources = quietWater) {
  expect(decide(n, moment - 1000, sources), `${n.headline}, just before`).toMatchObject({ retire: false });
  expect(decide(n, moment, sources), n.headline).toMatchObject({ retire: true });
}
const YEARS = NOW + 3 * 365 * DAY;

// ---------- dates in the text ----------

describe("the last date a notice lists", () => {
  const read = (text: string, published = "2026-11-24T15:00:00Z") => listedDates([text], T(published));
  it.each([
    ["Dec. 16 to 18, 9 a.m. to 4 p.m.", "2026-12-18"],
    ["Nov. 30 and Dec. 1", "2026-12-01"],
    ["Nov. 25 to 29", "2026-11-29"],
    ["Dec. 15, 2026 to April 15, 2027", "2027-04-15"],
    ["Monday, Nov. 30 to Saturday, Dec. 5", "2026-12-05"],
    ["from 9 p.m. Thursday, Dec. 10 to 3 a.m. Friday", "2026-12-11"],
    ["Closed Thursday, Dec. 10, from 9 p.m. to 3 a.m.", "2026-12-11"],
    ["Lane closed Dec. 10, 9 p.m. to 3 a.m. the next day", "2026-12-11"],
    ["9 p.m. Dec. 10 until 5 a.m. Monday", "2026-12-14"],
    ["Dec. 16, 17 and 18", "2026-12-18"],
    ["December 16th – 18th", "2026-12-18"],
    ["Dec. 5, 9 to 11 a.m.", "2026-12-05"],
    ["Dec. 5 at 9 a.m. to Dec. 7 at 4:30 p.m.", "2026-12-07"],
    ["16 December 2026", "2026-12-16"],
    ["2026-12-16", "2026-12-16"],
    ["The lane is closed until the end of January", "2027-01-31"],
    ["The bridge is closed until April 2027", "2027-04-30"],
    ["Work continues until spring 2027", "2027-06-30"],
    ["Closed the week of Dec. 7", "2026-12-13"],
    ["Starting Monday, Nov. 30 until Dec. 4", "2026-12-04"],
    ["Construction starts Nov. 30. It is expected to be completed by Dec. 20.", "2026-12-20"],
    ["Closed Wednesday, Dec. 9. The street reopens Friday.", "2026-12-11"],
    ["The street is closed Dec. 9 and reopens at 6 a.m. on Friday, Dec. 11", "2026-12-11"],
    ["Starts: Dec. 7. Ends: Dec. 9", "2026-12-09"],
    ["Bridge closed overnight Sunday, Dec. 6 to Thursday, Dec. 10, 7 p.m. to 5:30 a.m.", "2026-12-11"],
    ["Nov. 30–Dec. 4", "2026-12-04"],
    ["Dec. 12-13", "2026-12-13"],
    ["Wednesday, Dec. 9, to Friday, Dec. 11", "2026-12-11"],
    ["between 9 a.m. Monday, Dec. 7, and 4 p.m. Friday, Dec. 11", "2026-12-11"],
    ["starting at 7 a.m. on Dec. 9 until 5 p.m. on Dec. 10", "2026-12-10"],
    ["Open house Dec. 9 from 6 to 8 p.m.", "2026-12-09"],
    ["Parking ban enforced 1-6 a.m. Wednesday, Dec. 9", "2026-12-09"],
    ["Closed Dec. 9, 2026, at 6 p.m. to Dec. 10", "2026-12-10"],
    ["Paving on Dec. 7 (weather permitting)", "2026-12-07"],
    ["December 7 through December 11", "2026-12-11"],
  ])("%s: %s", (text, day) => expect(read(text)).toEqual({ says: "end", day }));
  it.each([
    "Construction starts the week of Nov. 30", "Work begins on Robie Street on Monday, Nov. 30", "On Monday, Nov. 30, construction will begin on Robie Street",
    "Closed from Nov. 30", "Effective Dec. 1, the lane is closed", "Dec. 1 onward", "The bridge closes Dec. 1",
    "Starting Dec. 9, the lane will be closed for about three days","Repairs start Dec. 9 at 8 a.m. and should take about a week",
    "Closed Dec. 10 until further notice", "Closed indefinitely as of Dec. 1", "Closed Dec. 1. The city gives no end date.", "Closed from Dec. 1 until spring",
    "Closed Nov. 28 to 31", // an end we can't read
  ])("claims no end: %s", text => expect(read(text).says).toBe("no end"));
  it("can still give the latest day listed when there's no end, and whether it's a start", () => {
    const last = (text: string) => lastListed([text], T("2026-11-24T15:00:00Z"));
    expect(last("Repairs start Dec. 9")).toEqual({ day: "2026-12-09", start: true });
    expect(last("Closed Dec. 9 and 10, then until further notice")).toEqual({ day: "2026-12-10", start: false });
    expect(last("Closed until further notice")).toBeNull();
  });
  it.each(["Closed Monday to Friday", "Crews may 5 times a day close a lane", "Feb. 30", "Posted Nov. 24", "Route 16, 9 a.m. to 4 p.m.", "Expect delays", ""])(
    "finds none: %s", text => expect(read(text)).toEqual({ says: "nothing" }));
  it("takes the latest of everything listed, and a start that's also listed plainly stays a start", () => {
    const at = T("2026-11-24T15:00:00Z");
    expect(listedDates(["Closed Dec. 3", "Dates: Dec. 1 to 5", "Meeting Dec. 2"], at)).toEqual({ says: "end", day: "2026-12-05" });
    expect(listedDates(["Construction starts Nov. 30", "When: Nov. 30"], at).says).toBe("no end");
    expect(listedDates(["Construction starts Nov. 30", "End date: Jan. 8"], at)).toEqual({ says: "end", day: "2027-01-08" });
  });
  it("works out the year across December and January", () => {
    expect(read("Dec. 28 to Jan. 5", "2026-12-20T15:00:00Z")).toEqual({ says: "end", day: "2027-01-05" });
    expect(read("Jan. 5", "2026-12-20T15:00:00Z")).toEqual({ says: "end", day: "2027-01-05" });
    expect(read("Dec. 30", "2027-01-03T15:00:00Z")).toEqual({ says: "end", day: "2026-12-30" });
    expect(read("Nov. 1, 2027 to Feb. 5", "2026-12-20T15:00:00Z")).toEqual({ says: "end", day: "2028-02-05" });
    // Dec. 31 in Halifax, already Jan. 1 in UTC
    expect(read("Dec. 31", "2027-01-01T02:00:00Z")).toEqual({ says: "end", day: "2026-12-31" });
  });
  it("knows a leap day only in a leap year", () => {
    expect(read("Feb. 29", "2027-02-01T15:00:00Z")).toEqual({ says: "nothing" });
    expect(read("Feb. 29", "2028-02-01T15:00:00Z")).toEqual({ says: "end", day: "2028-02-29" });
  });
  it("names the day in Halifax, in summer and in winter", () => {
    expect(halifaxDate(T("2026-12-18T03:59:59Z"))).toBe("2026-12-17");
    expect(halifaxDate(T("2026-12-18T04:00:00Z"))).toBe("2026-12-18");
    expect(halifaxDate(T("2026-07-15T02:59:59Z"))).toBe("2026-07-14");
    expect(halifaxDate(T("2026-07-15T03:00:00Z"))).toBe("2026-07-15");
  });
});

// ---------- who and what a notice is about ----------

describe("knowing a missing person", () => {
  const police = (headline: string, body: string[] = [], section = "Police") => ({ id: "n", section, headline, dek: "", body: JSON.stringify(body) });
  it.each([
    "Halifax police seek help finding Warren Tilley, 54, last seen Nov. 20", "RCMP asking for help to find Marcus Dale Everly, 48", "Police look for missing man", "Missing youth: Bedford",
    "Police concerned for the well-being of a Dartmouth woman", "Police searching for 15-year-old girl", "Police are looking for Priya Lakeman, 31", "Woman hasn't been seen since Friday",
    "Public's assistance sought in locating Dana Whitcomb", "Missing police-issued portable radio",
  ])("%s", h => {
    expect(isMissingPerson(police(h))).toBe(true);
    // Whatever the section is, but for a bare name nothing else explains
    if (!/radio|Whitcomb/.test(h)) expect(isMissingPerson(police(h, [], "City Hall"))).toBe(true);
  });
  it("reads the body too", () => {
    expect(isMissingPerson(police("Police ask for help in Sackville", ["Tom Ferrier, 71, was last seen on Main Street."]))).toBe(true);
    expect(isMissingPerson(police("Update from RCMP", ["Officers ask for the public's help locating Ann Marsh."]))).toBe(true);
  });
  it("doesn't take a crime's \"last seen\" in the body for a missing person, unless the top says someone is looked for", () => {
    const body = ["Officers learned a man had been shot and was last seen leaving in a red vehicle."];
    for (const h of ["Police investigate shooting on Tamsin Lane", "Homicide on Alder Crescent", "Robbery at a Dartmouth store", "Man assaulted on Tamsin Lane", "Suspect sought after theft", "Police investigate weapons incident"])
      expect(isMissingPerson(police(h, body)), h).toBe(false);
    for (const h of ["Police ask for help on Tamsin Lane", "Police seek woman after shooting on Tamsin Lane", "Boy abducted, man charged", "Man last seen after shooting on Tamsin Lane", "Missing man's friend charged with assault"])
      expect(isMissingPerson(police(h, body)), h).toBe(true);
    // The body can still say it outright
    expect(isMissingPerson(police("Police investigate shooting on Tamsin Lane", ["Orla Fenwick, 33, has been missing since Tuesday."]))).toBe(true);
    expect(isMissingPerson({ ...police("Police investigate shooting"), dek: "Orla Fenwick was last seen Tuesday." })).toBe(true);
  });
  it("isn't fooled by ordinary police work or a word deep in a city notice", () => {
    expect(isMissingPerson(police("Man charged after robbery on Robie Street", ["Anyone with information that could help find the driver is asked to call."]))).toBe(false);
    expect(isMissingPerson(police("RCMP seek help finding man wanted on a provincewide warrant"))).toBe(false);
    expect(isMissingPerson(police("Sidewalk work on Robie Street", ["Crews will fill in a missing link in the sidewalk."], "Road closures"))).toBe(false);
    expect(isMissingPerson(police("Water main repair", ["Call if you need help locating your shut-off valve."], "Halifax Water"))).toBe(false);
  });
});

describe("knowing an emergency", () => {
  it.each([["Boil water advisory for Bedford", "City Hall"], ["Fire on Barrington Street", "City Hall"], ["Evacuation of two streets", "Province"], ["Shelter-in-place in Dartmouth", "City Hall"], ["An update", "Fire and emergency"], ["Emergency alert", "City Hall"]])(
    "%s (%s)", (headline, section) => expect(isEmergency({ id: "n", section, headline, dek: "" })).toBe(true));
  it("takes Halifax Water's emergency repairs as ordinary, but never its advisories", () => {
    const water = (headline: string, dek = "") => isEmergency({ id: "hw-x", section: "Halifax Water", headline, dek });
    for (const h of ["Boil Water Advisory for Pockwock", "Water Quality Advisory"]) expect(water(h), h).toBe(true);
    expect(water("Advisory for Bedford", "Boil water for one minute before drinking.")).toBe(true);
    for (const h of ["One Street - Emergency Water Service Shut Down", "Emergency repair on Quinpool Road", "Boiler room valve repair", "Fire hydrant flushing"]) expect(water(h), h).toBe(false);
  });
});

// ---------- the rules, one by one ----------

describe("1. missing people", () => {
  const n = row({ id: "rcmp-1", section: "RCMP", headline: "RCMP asking for help to find Marcus Dale Everly, 48", dek: "Last seen Nov. 20" });
  it("never retire by age, whatever the section", () => {
    for (const section of ["RCMP", "Police", "City Hall", "Halifax Water"]) for (const id of ["rcmp-1", "n", "hw-n"]) expect(retires({ ...n, id, section }, YEARS), `${id} ${section}`).toBe(false);
  });
  it("retire a day after they say it ended", () => {
    for (const status_label of ["Located", "Final update", "Resolved", "Found safe"]) turnsAt({ ...n, status_label, last_newsroom_update: ago(0) }, NOW + DAY);
    turnsAt({ ...n, headline: "Missing Dartmouth man located" }, T("2026-12-02T15:00:00Z"));
  });
  it("stay when what ended isn't the search for them", () => {
    for (const status_label of ["Search ended", "Not located", "Case reopened", "Completed", "Ongoing"]) expect(retires({ ...n, status_label }, YEARS), status_label).toBe(false);
    for (const headline of ["Missing man's vehicle located", "Missing man not yet located"]) expect(retires({ ...n, headline }, YEARS), headline).toBe(false);
  });
});

describe("2. emergencies", () => {
  const boil = row({ id: "hw-boil", section: "Halifax Water", headline: "Boil Water Advisory for Bedford", dek: "Issued Dec. 1" });
  const fire = row({ headline: "Fire on Barrington Street, closed Dec. 1", section: "City Hall" });
  it("never retire by age or by a date", () => {
    for (const n of [boil, fire, row({ headline: "Evacuation of two streets" }), row({ headline: "Shelter in place in Dartmouth" })]) expect(retires(n, YEARS), n.headline).toBe(false);
  });
  it("retire a day after their label says so, or they're replaced", () => {
    turnsAt({ ...boil, status_label: "Lifted" }, T("2026-12-02T15:00:00Z"));
    turnsAt({ ...fire, superseded_by: "newer" }, T("2026-12-02T15:00:00Z"));
  });
  it("aren't over because something was completed or restored", () => {
    for (const status_label of ["Evacuation completed", "Water restored", "Partially lifted"]) expect(retires({ ...boil, status_label }, YEARS), status_label).toBe(false);
  });
});

describe("3. roadwork, closures and events", () => {
  it("retire as the day after their last date starts in Halifax", () => {
    turnsAt(row({ headline: "Robie Street closed Dec. 16 to 18, 9 a.m. to 4 p.m." }), midnight("2026-12-19"));
    turnsAt(row({ facts: JSON.stringify([{ k: "When", v: "Dec. 7 and 8" }]) }), midnight("2026-12-09"));
    turnsAt(row({ body: JSON.stringify(["The lane is closed from 9 p.m. Thursday, Dec. 10 to 3 a.m. Friday."]) }), midnight("2026-12-12"));
    turnsAt(row({ section: "Parks", headline: "Trail closed Dec. 15, 2026 to April 15, 2027" }), T("2027-04-16T03:00:00Z")); // daylight time by then
  });
  it("retire at the right midnight on the days the clocks change", () => {
    turnsAt(row({ published_at: "2026-10-20T15:00:00Z", headline: "Closed Oct. 31" }), T("2026-11-01T03:00:00Z"));
    turnsAt(row({ published_at: "2026-10-20T15:00:00Z", headline: "Closed Nov. 1" }), T("2026-11-02T04:00:00Z"));
    turnsAt(row({ published_at: "2027-03-01T15:00:00Z", headline: "Closed March 13" }), T("2027-03-14T04:00:00Z"));
    turnsAt(row({ published_at: "2027-03-01T15:00:00Z", headline: "Closed March 14" }), T("2027-03-15T03:00:00Z"));
  });
  it("go by endsAt when it's set, whatever the text says", () => {
    turnsAt(row({ ends_at: "2026-12-10T20:00:00Z", headline: "Closed until further notice from Dec. 20" }), midnight("2026-12-11"));
    turnsAt(row({ ends_at: "2026-12-11T03:59:00Z" }), midnight("2026-12-11")); // 11:59 p.m. on the 10th in Halifax
  });
  it("stay with only a start, or no end in sight", () => {
    for (const headline of ["Construction starts the week of Nov. 30", "Lane closed Dec. 3 until further notice"]) expect(retires(row({ headline }), YEARS), headline).toBe(false);
  });
  it("retire after 14 quiet days when no date can be read", () => {
    turnsAt(row({ headline: "Lane closed Monday to Friday" }), T("2026-12-15T15:00:00Z"));
    turnsAt(row({ headline: "Lane closed", last_newsroom_update: "2026-12-05T15:00:00Z" }), T("2026-12-19T15:00:00Z"));
  });
  it("don't take a date already past when we wrote it as the end", () => {
    turnsAt(row({ section: "City Hall", headline: "Phone line down", body: JSON.stringify(["Council approved the new system Nov. 17.", "Calls failed on Nov. 28 and 29."]) }), T("2026-12-15T15:00:00Z"));
  });
  it("start again when reopened", () => {
    turnsAt(row({ headline: "Closed Dec. 3", developing_since: "2026-12-08T15:00:00Z" }), T("2026-12-22T15:00:00Z"));
  });
  it("stay when their times can't be read at all", () => {
    expect(retires(row({ published_at: "lately", developing_since: null, last_newsroom_update: null }), YEARS)).toBe(false);
  });
  it("stay for up to a week while a newer update waits for the editor", () => {
    const n = row({ headline: "Closed Dec. 3" }), waiting = new Map([[n.id, NOW]]);
    expect(retires(n, NOW + 7 * DAY - 1, { ...quietWater, waiting })).toBe(false);
    expect(retires(n, NOW + 7 * DAY, { ...quietWater, waiting })).toBe(true);
  });
});

describe("4. Halifax Water", () => {
  const n = row({ id: "hw-quinpool", section: "Halifax Water", headline: "Quinpool Road Emergency Water Main Repair" });
  const listed = (changedAt: string): Sources => ({ water: { changedAt: new Map([[n.id, changedAt]]), unreadable: new Set() } });
  const three = T("2026-12-04T15:00:00Z");
  it("retire after 3 full days with nothing new from anyone", () => {
    turnsAt(n, three);
    turnsAt(n, three, listed("2026-12-01T14:00:00Z"));
    turnsAt({ ...n, last_newsroom_update: "2026-12-02T15:00:00Z" }, three + DAY);
    turnsAt({ ...n, developing_since: "2026-12-03T15:00:00Z" }, three + 2 * DAY);
    // They changed it on Dec. 2 and we checked it on Dec. 3
    turnsAt({ ...n, last_checkin_at: "2026-12-03T15:00:00Z" }, three + DAY, listed("2026-12-02T15:00:00Z"));
  });
  it("wait for a scheduled date to pass as well", () => {
    turnsAt({ ...n, published_at: "2026-12-18T15:00:00Z", developing_since: null, last_newsroom_update: null, headline: "Water shut off Dec. 21 to 24" }, midnight("2026-12-25"));
  });
  it("aren't kept by a start or by having no end, once 3 quiet days have passed", () => {
    for (const headline of ["Water shut off near 12 Tamsin Lane from 8:30 a.m. Friday, Nov. 27", "Emergency water main repair near 40 Alder Crescent; no restoration estimate", "Water shut off on Alder Crescent until further notice", "Lane closed Nov. 27 until further notice"])
      turnsAt({ ...n, headline }, three);
  });
  it("wait out a date still ahead: a start and 3 full days after it, or an end even when it's open-ended", () => {
    turnsAt({ ...n, headline: "Water shut off on Tamsin Lane from 8:30 a.m. Monday, Dec. 7" }, midnight("2026-12-11"));
    turnsAt({ ...n, headline: "Lane closed Dec. 7 to 9, then one lane until further notice" }, midnight("2026-12-10"));
  });
  it("keep their advisories, whatever they say about dates", () => {
    expect(retires({ ...n, headline: "Boil Water Advisory for Tamsin Lane from Nov. 27 until further notice" }, YEARS)).toBe(false);
  });
  it("don't change city roadwork, which a start alone keeps", () => {
    expect(retires(row({ headline: "Alder Crescent closed from 8:30 a.m. Friday, Nov. 27" }), YEARS)).toBe(false);
  });
  it("stay when they changed it after we last looked", () => {
    expect(retires(n, YEARS, listed("2026-12-01T15:00:01Z"))).toBe(false);
    expect(retires(n, YEARS, listed("lately"))).toBe(false);
  });
  it("stay when the listing, or their line in it, couldn't be read", () => {
    expect(retires(n, YEARS, { water: null })).toBe(false);
    expect(retires(n, YEARS, { water: { changedAt: new Map(), unreadable: new Set([n.id]) } })).toBe(false);
  });
});

describe("5. police and RCMP", () => {
  it("retire after 14 quiet days, whatever dates they mention", () => {
    for (const over of [{ section: "Police" }, { section: "RCMP" }, { id: "rcmp-42", section: "City Hall" }]) {
      const n = row({ headline: "Man charged after robbery Dec. 1", ...over });
      turnsAt(n, T("2026-12-15T15:00:00Z"));
      turnsAt({ ...n, last_newsroom_update: "2026-12-03T15:00:00Z" }, T("2026-12-17T15:00:00Z"));
      turnsAt({ ...n, developing_since: "2026-12-04T15:00:00Z" }, T("2026-12-18T15:00:00Z"));
    }
  });
});

describe("5. police notices that mention an emergency", () => {
  const n = row({ section: "Police", headline: "Police investigate weapons incident on Tamsin Lane; loaded handgun seized", dek: "The man is no longer in the apartment building after it was evacuated Tuesday night." });
  it("retire after 14 quiet days all the same, while a city notice about one never does", () => {
    turnsAt(n, T("2026-12-15T15:00:00Z"));
    turnsAt({ ...n, headline: "Police investigate suspicious fire on Alder Crescent" }, T("2026-12-15T15:00:00Z"));
    expect(retires({ ...n, section: "City Hall" }, YEARS)).toBe(false);
  });
  it("retire a day after they say they're over, but not because an evacuation was completed", () => {
    turnsAt({ ...n, status_label: "Final update" }, T("2026-12-02T15:00:00Z"));
    turnsAt({ ...n, status_label: "Evacuation completed" }, T("2026-12-15T15:00:00Z"));
  });
  it("stay when they're also about a missing person", () => {
    expect(retires({ ...n, headline: "Police search for missing man after fire on Alder Crescent" }, YEARS)).toBe(false);
  });
});

describe("6. already ended or replaced", () => {
  it("retire 24 hours after the last update", () => {
    for (const status_label of ["Final update", "Reopened", "Cancelled", "Completed", "Restored"]) turnsAt(row({ status_label, headline: "Closed until further notice" }), T("2026-12-02T15:00:00Z"));
    for (const id of ["weather-wind-warning-2026-12-01", "ns-power-outages-2026-12-01"]) for (const over of [{ status_label: "Ended" }, { status_label: "Restored" }, { superseded_by: "x" }]) turnsAt(row({ id, ...over }), T("2026-12-02T15:00:00Z"));
  });
  it("don't count a label that says only part of it did", () => {
    for (const label of ["Partially reopened", "Not yet lifted", "Mostly restored to some", "Overnight", "Ongoing", ""]) expect(saysEnded(label), label).toBe(false);
  });
  it("leaves live weather and outage notices to their sources", () => {
    for (const id of ["weather-wind-warning-2026-12-01", "ns-power-outages-2026-12-01"]) expect(retires(row({ id }), YEARS), id).toBe(false);
  });
});

// ---------- the job itself ----------

/** A stored notice. Times are a month old unless told otherwise. */
const store = (id: string, cols: Record<string, unknown> = {}) => insert(id, cols).run();
/** Many at once, in one trip to the database. */
const storeMany = (ids: string[]) => env.DB.batch(ids.map(id => insert(id)));
function insert(id: string, cols: Record<string, unknown> = {}) {
  const at = ago(30 * DAY);
  const r = { id, kind: "notice", stage: "developing", section: "City Hall", headline: `Headline ${id}`, dek: "A dek", source_url: "https://www.halifax.ca/", published_at: at, developing_since: at, last_newsroom_update: at, updated_at: at, ...cols };
  return env.DB.prepare(`INSERT INTO stories (${Object.keys(r).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`).bind(...Object.values(r));
}
const setClock = (t: number) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(t); };
const pend = async (id: string, input: unknown, at = NOW - HOUR) =>
  Number((await env.DB.prepare("INSERT INTO pending_updates (story_id, input, author, created_at) VALUES (?, ?, 'test', ?)").bind(id, JSON.stringify(input), at).run()).meta.last_row_id);
const pendStatus = async (n: number) => (await env.DB.prepare("SELECT status FROM pending_updates WHERE n = ?").bind(n).first<{ status: string }>())!.status;
const stage = async (id: string) => (await storyRow(id))!.stage;

const warnings = (...titles: string[]) => () => Response.json({ features: [{ id: "ns-19", properties: { warnings: titles.map(t => ({ events: [{ type: { en: "warning" }, description: { en: t } }] })) } }] });
const total = (v: unknown) => () => Response.json({ summaryFileData: { total_cust_a: v } });
const waterRow = (slug: string, at: string) => `<a href="/notice/${slug}" hreflang="en">Work</a><time datetime="${at}">x</time>`;
const down = () => new Response("down", { status: 503 });
/** What each source answers. Telegram's messages are kept. Anything else asked for fails the test. */
let sources: { weather: () => Response; power: () => Response; water: (url: string) => Response }, texts: string[], tg: Env;
beforeEach(() => {
  setClock(NOW);
  tg = withTelegram(); texts = [];
  sources = { weather: warnings(), power: total({ val: 12 }), water: () => new Response(waterRow("other", "2026-12-10T10:00:00-04:00")) };
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const to = String(url instanceof Request ? url.url : url);
    if (to.includes("api.telegram.org")) { texts.push(JSON.parse(String(init?.body)).text); return Response.json({ ok: true, result: {} }); }
    if (to.includes("api.weather.gc.ca")) return sources.weather();
    if (to.includes("nspower.ca")) return to.endsWith("metadata.json") ? Response.json({ directory: "d" }) : sources.power();
    if (to.includes("halifaxwater.ca")) return sources.water(to);
    throw new Error(`Unexpected request to ${to}`);
  });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const run = (at = NOW) => { setClock(at); return retireNotices(tg); };

describe("retiring by age", () => {
  it("archives well over a hundred at once, changing nothing else, and says nothing about it", async () => {
    await storeMany(Array.from({ length: 150 }, (_, i) => `road-${i}`));
    await store("article", { kind: "article" });
    await store("skip", { kind: "skip" });
    await store("draft", { stage: "draft" });
    await store("fresh", { last_newsroom_update: ago(DAY) });
    const before = await storyRow("road-7");
    expect((await run()).retired).toHaveLength(150);
    expect(await storyRow("road-7")).toEqual({ ...before, stage: "archived", archived_at: utc(NOW) });
    for (const id of ["article", "skip", "fresh"]) expect(await stage(id), id).toBe("developing");
    expect(await stage("draft")).toBe("draft");
    expect(texts).toEqual([]);
    // Again: nothing left to do
    expect(await run(NOW + 30 * MIN)).toEqual({ retired: [], ended: [], replaced: [], stopped: [], expired: 0 });
    expect((await storyRow("road-7"))!.archived_at).toBe(utc(NOW));
  });
  it("lets an update that lands mid-run win", async () => {
    await store("road"); await store("hw-road", { section: "Halifax Water" });
    sources.water = () => new Response(waterRow("other", "2026-12-10T10:00:00-04:00"));
    const slow = sources.water;
    let landed: Promise<unknown> | undefined;
    vi.stubGlobal("fetch", async (url: string) => { await (landed ??= saveStory(env, "road", { headline: "New dates" }, { mode: "update" })); return slow(String(url)); });
    expect((await run()).retired).toEqual(["hw-road"]);
    expect(await storyRow("road")).toMatchObject({ stage: "developing", headline: "New dates", version: 2 });
  });
  it("leaves the chat, its index and its counts alone", async () => {
    await store("road");
    await env.DB.prepare("INSERT INTO message_index (id, story_id, user_id, text, created_at) VALUES ('m', 'road', 'u', 'hi', 1)").run();
    await env.DB.prepare("INSERT INTO room_stats (story_id, message_count, updated_at) VALUES ('road', 1, 1)").run();
    const ROOMS = { idFromName: () => { throw new Error("a room was touched"); } } as unknown as Env["ROOMS"];
    tg = { ...tg, ROOMS };
    await run();
    expect(await stage("road")).toBe("archived");
    expect(await env.DB.prepare("SELECT deleted FROM message_index").first()).toEqual({ deleted: 0 });
    expect(await env.DB.prepare("SELECT message_count FROM room_stats").first()).toEqual({ message_count: 1 });
  });
  it("is on the cron's list, after alerts and stages", () => {
    const keys = CRON_JOBS.map(j => j.key);
    expect(keys.indexOf("notices")).toBeGreaterThan(Math.max(keys.indexOf("alerts"), keys.indexOf("stages")));
    expect(CRON_JOBS.find(j => j.key === "notices")!.run).toBe(retireNotices);
  });
});

describe("Halifax Water's listing in the job", () => {
  beforeEach(async () => { await store("hw-work", { section: "Halifax Water" }); await store("road"); });
  const pages = (reply: (path: string) => Response) => { sources.water = url => reply(url.replace("https://www.halifaxwater.ca", "")); };
  const list = () => new Response(waterRow("other", "2026-12-10T10:00:00-04:00"));
  it("retires an item that's gone from it, and one that hasn't changed", async () => {
    await store("hw-listed", { section: "Halifax Water" });
    pages(() => new Response(waterRow("listed", "2026-11-01T10:00:00-04:00")));
    expect((await run()).retired.sort()).toEqual(["hw-listed", "hw-work", "road"]);
  });
  it.each([["fails", down], ["lists nothing", () => new Response("<html>Halifax Water is updating its site</html>")]])("retires no Halifax Water notice when one page %s, but does the rest and reports it", async (_, bad) => {
    pages(path => (path.includes("page=1") ? bad() : list()));
    await expect(run()).rejects.toThrow(/Halifax Water's listing/);
    expect([await stage("hw-work"), await stage("road")]).toEqual(["developing", "archived"]);
  });
  it("accepts an alerts page with no alerts, but not one that isn't Halifax Water's", async () => {
    pages(path => (path === "/alerts" ? new Response("Checking your browser") : list()));
    await expect(run()).rejects.toThrow(/Halifax Water/);
    expect(await stage("hw-work")).toBe("developing");
    pages(path => (path === "/alerts" ? new Response("<title>Alerts | Halifax Water</title>") : list()));
    await run();
    expect(await stage("hw-work")).toBe("archived");
  });
  it("keeps one that changed since, or whose time can't be read", async () => {
    pages(() => new Response(waterRow("work", ago(HOUR).replace("Z", "-00:00"))));
    await run();
    expect(await stage("hw-work")).toBe("developing");
    pages(() => new Response(`${waterRow("other", "2026-12-10T10:00:00-04:00")}<a href="/notice/work">Work</a>`));
    await run();
    expect(await stage("hw-work")).toBe("developing");
  });
});

describe("7. weather warnings", () => {
  const WIND = "weather-wind-warning-2026-12-10";
  const wind = (id = WIND, cols: Record<string, unknown> = {}) => store(id, { section: "Weather", headline: "Wind warning in effect", status_label: "Ongoing", ...cols });
  it("end after two reads in a row without them, 20 minutes apart, with a version, a snapshot and a note", async () => {
    await wind();
    const before = await storyRow(WIND);
    await run();
    expect(await storyRow(WIND)).toEqual(before);
    await run(NOW + 20 * MIN - 1000);
    expect(await storyRow(WIND)).toEqual(before);
    expect(texts).toEqual([]);
    const at = NOW + 20 * MIN;
    expect((await run(at)).ended).toEqual(["Wind warning in effect"]);
    // Nothing but the label and what every update moves
    expect(await storyRow(WIND)).toEqual({ ...before, status_label: "Ended", version: 2, updated_at: utc(at), last_newsroom_update: utc(at), update_note: "Environment Canada no longer lists this." });
    const v = await env.DB.prepare("SELECT version, note, snapshot FROM story_versions WHERE story_id = ?").bind(WIND).first<{ version: number; note: string; snapshot: string }>();
    expect(v).toMatchObject({ version: 2, note: "Environment Canada no longer lists this." });
    expect(JSON.parse(v!.snapshot)).toMatchObject({ status_label: "Ended", headline: "Wind warning in effect" });
    expect(texts).toHaveLength(1);
    // Again, and then a day later it retires with its label
    await run(at + 30 * MIN);
    expect((await storyRow(WIND))!.version).toBe(2);
    await run(at + DAY);
    expect(await storyRow(WIND)).toMatchObject({ stage: "archived", status_label: "Ended", version: 2 });
    expect(texts).toHaveLength(1);
  });
  it("stay while listed, by type and not by date, and the count starts over", async () => {
    await wind();
    await run();
    sources.weather = warnings("Wind Warning", "Rainfall warning");
    await run(NOW + 30 * MIN);
    sources.weather = warnings("Rainfall warning");
    await run(NOW + 60 * MIN);
    expect((await storyRow(WIND))!.status_label).toBe("Ongoing");
    await run(NOW + 90 * MIN);
    expect((await storyRow(WIND))!.status_label).toBe("Ended");
  });
  const bad: [string, () => Response][] = [
    ["is down", down], ["isn't JSON", () => new Response("<html>")], ["has no features", () => Response.json({ features: [] })], ["has no list of warnings", () => Response.json({ features: [{ id: "ns-19", properties: {} }] })],
    ["has a list that isn't one", () => Response.json({ features: [{ id: "ns-19", properties: { warnings: null } }] })], ["lists one it doesn't name", () => Response.json({ features: [{ id: "ns-19", properties: { warnings: [{ events: [{}] }] } }] })],
  ];
  it.each(bad)("count nothing from a read when the feed %s, either way", async (_, reply) => {
    await wind();
    sources.weather = reply;
    for (const t of [0, 30, 60]) await expect(run(NOW + t * MIN)).rejects.toThrow();
    expect((await storyRow(WIND))!.status_label).toBe("Ongoing");
    // One good read, a bad one, then the second good one
    sources.weather = warnings();
    await run(NOW + 90 * MIN);
    sources.weather = reply;
    await expect(run(NOW + 120 * MIN)).rejects.toThrow();
    expect((await storyRow(WIND))!.status_label).toBe("Ongoing");
    sources.weather = warnings();
    await run(NOW + 150 * MIN);
    expect((await storyRow(WIND))!.status_label).toBe("Ended");
  });
  it("are replaced by the newest of the same type, without asking anyone and with no change of wording", async () => {
    await wind("weather-wind-warning-2026-12-01"); await wind("weather-wind-warning-2026-12-05"); await wind();
    await wind("weather-wind-watch-2026-12-01");
    await wind("weather-wind-warning-2026-12-16", { stage: "draft" }); // no reader can see it
    sources.weather = down;
    await expect(run()).rejects.toThrow();
    for (const id of ["weather-wind-warning-2026-12-01", "weather-wind-warning-2026-12-05"])
      expect(await storyRow(id)).toMatchObject({ superseded_by: WIND, status_label: "Ongoing", headline: "Wind warning in effect", version: 2, stage: "developing" });
    for (const id of [WIND, "weather-wind-watch-2026-12-01"]) expect(await storyRow(id), id).toMatchObject({ superseded_by: null, version: 1 });
    expect(texts).toHaveLength(1);
  });
  it("need two reads of their own after being reopened", () => {
    const watch = { w: NOW };
    expect(secondRead(watch, "w", true, NOW + HOUR, NOW + 1)).toBe(false);
    expect(watch.w).toBe(NOW + HOUR);
    expect(secondRead(watch, "w", true, NOW + HOUR + 20 * MIN, NOW + 1)).toBe(true);
  });
  it("are left alone when their id doesn't give a type and a day", async () => {
    expect(liveType("weather-storm")).toBeNull();
    await wind("weather-storm");
    await run(); await run(NOW + HOUR);
    expect(await storyRow("weather-storm")).toMatchObject({ status_label: "Ongoing", stage: "developing" });
  });
});

describe("8. outages", () => {
  const OLD = "ns-power-outages-2026-12-09", NEW = "ns-power-outages-2026-12-10";
  const outage = (id: string, cols: Record<string, unknown> = {}) => store(id, { section: "Power", headline: "9,884 customers without power", status_label: "Ongoing", ...cols });
  it("are replaced by the newest, which retires after two totals under 500, with no claim about power", async () => {
    await outage(OLD); await outage(NEW);
    sources.power = total({ val: 499 });
    await run();
    expect(await storyRow(OLD)).toMatchObject({ superseded_by: NEW, status_label: "Ongoing", stage: "developing" });
    expect(await stage(NEW)).toBe("developing");
    await run(NOW + 20 * MIN);
    expect(await storyRow(NEW)).toMatchObject({ stage: "archived", status_label: "Ongoing", version: 1, update_note: "" });
    expect(texts).toHaveLength(2);
    expect(texts.join(" ")).not.toMatch(/restored|fixed|power is back|resolved/i);
  });
  it("start over when the total is back at 500", async () => {
    await outage(NEW);
    await run();
    sources.power = total(500);
    await run(NOW + 30 * MIN);
    sources.power = total("499");
    await run(NOW + 60 * MIN);
    expect(await stage(NEW)).toBe("developing");
    await run(NOW + 90 * MIN);
    expect(await stage(NEW)).toBe("archived");
  });
  it.each([["missing", undefined], ["null", { val: null }], ["empty", ""], ["words", "n/a"], ["negative", -1], ["true", true]])("never take a total that is %s as zero", async (_, v) => {
    await outage(NEW);
    sources.power = total(v);
    for (const t of [0, 30, 60]) await expect(run(NOW + t * MIN)).rejects.toThrow(/Nova Scotia Power/);
    expect(await stage(NEW)).toBe("developing");
  });
  it("reads the total as Nova Scotia Power writes it", () => {
    for (const [v, n] of [[{ val: 0 }, 0], [1234, 1234], ["1,234", 1234], [{ val: "42" }, 42], [NaN, null], [[], null]] as const) expect(customersOut({ total_cust_a: v }), JSON.stringify(v)).toBe(n);
    expect(customersOut(undefined)).toBeNull();
  });
});

describe("9. the editor's approval", () => {
  const WIND = "weather-wind-warning-2026-12-10", OUT = "ns-power-outages-2026-12-10";
  it("isn't blocked by a waiting update, which can no longer undo the ending", async () => {
    await store(WIND, { status_label: "Ongoing" }); await store(OUT, { status_label: "Ongoing" });
    const a = await pend(WIND, { statusLabel: "Ongoing", headline: "Back", note: "x" }), b = await pend(OUT, { headline: "Back", reopen: true, note: "x" });
    await run(); await run(NOW + 30 * MIN);
    expect([await pendStatus(a), await pendStatus(b)]).toEqual(["expired", "expired"]);
    for (const n of [a, b]) expect(await reviewUpdate(tg, n, "approve")).toBe(false);
    expect(await storyRow(WIND)).toMatchObject({ status_label: "Ended", headline: `Headline ${WIND}` });
    expect(await storyRow(OUT)).toMatchObject({ stage: "archived", headline: `Headline ${OUT}` });
    // The journalist hears so, and can send another
    const said = await tool("await_review", { id: `u${a}`, wait: 0 });
    expect(said).toMatchObject({ decision: "expired" });
    expect((await saveStory(tg, WIND, { statusLabel: "Ongoing", note: "x" }, { mode: "update" })).pending).toBeTruthy();
  });
  it("is still needed for the journalist's own Ended", async () => {
    await store(WIND, { status_label: "Ongoing" });
    expect((await saveStory(tg, WIND, { statusLabel: "Ended" }, { mode: "update" })).pending).toBeTruthy();
    expect((await saveStory(tg, OUT, { kind: "notice", headline: "h", source: "s", publishedAt: ago(0) }, { mode: "create" })).stage).toBe("developing");
    expect((await saveStory(tg, OUT, { supersededBy: "x" }, { mode: "update" })).pending).toBeTruthy();
  });
  it("can't be skipped for any other notice, or over a newer version", async () => {
    await store("road"); await store(WIND, { version: 3 });
    const n = await pend(WIND, {});
    await expect(endLiveNotice(env, { id: "road", version: 1 }, { status_label: "Ended" }, "x")).rejects.toThrow(/isn't a weather/);
    expect(await endLiveNotice(env, { id: WIND, version: 2 }, { status_label: "Ended" }, "x")).toBe(false);
    expect((await storyRow(WIND))!.status_label).toBe("");
    expect(await pendStatus(n)).toBe("waiting");
  });
  it("approving an old update to a retired road notice doesn't bring it back", async () => {
    await store("road");
    const n = await pend("road", { headline: "Small fix", note: "x" }, NOW - 8 * DAY);
    await run();
    expect(await reviewUpdate(tg, n, "approve")).toBe(true);
    expect(await storyRow("road")).toMatchObject({ stage: "archived", headline: "Small fix" });
  });
});

describe("10. the message to the editor", () => {
  it("is one for the whole run, escaped", async () => {
    for (const d of ["01", "02"]) await store(`weather-wind-warning-2026-12-${d}`, { headline: "Wind <b>&" });
    for (const d of ["01", "02"]) await store(`ns-power-outages-2026-12-${d}`, { headline: "Outages" });
    await run();
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("• Wind &lt;b&gt;&amp;");
    expect(texts[0]).toContain("• Outages");
  });
  it("stays within Telegram's limit, and makes no claim that anything is fixed", () => {
    const many = Array(80).fill("é".repeat(300)), text = summary({ ended: many, replaced: many, stopped: many, expired: 1000 });
    expect(text.length).toBeLessThan(4096);
    expect(text).toContain("and 70 more");
    expect(text).not.toMatch(/fixed|reopened|found|restored|resolved/i);
    expect(summary({ ended: [], replaced: [], stopped: [], expired: 0 })).toBe("");
  });
});

// ---------- what readers and the newsroom see ----------

describe("11. the label on a retired notice", () => {
  it("says No longer updated, unless it already says how it ended", () => {
    for (const l of ["", "Ongoing", "Upcoming", "Partially reopened"]) expect(labelNow(l, null, ago(DAY), NOW, true), l).toBe(RETIRED_LABEL);
    for (const l of ["Ended", "Lifted", "Restored", "Final update", "Found safe"]) expect(labelNow(l, null, ago(DAY), NOW, true), l).toBe(l);
    expect(labelNow("Ongoing", null, ago(DAY), NOW)).toBe("Scheduled time over");
  });
  it("reaches readers for notices, and never articles", async () => {
    await store("n", { stage: "archived", status_label: "Upcoming", ends_at: ago(DAY) });
    await store("a", { stage: "archived", kind: "article" });
    const { stories } = await (await worker.fetch(new Request("https://site.test/api/stories"), env, { waitUntil() {} } as unknown as ExecutionContext)).json<{ stories: { id: string; statusLabel: string }[] }>();
    expect(Object.fromEntries(stories.map(s => [s.id, s.statusLabel]))).toEqual({ n: "No longer updated", a: "" });
  });
});

async function tool(name: string, args: unknown) {
  const r = await mcp(new Request("https://site/mcp", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), { ...env, NEWSROOM_TOKEN: "t" });
  return JSON.parse((await r.json<{ result: { content: { text: string }[] } }>()).result.content[0].text);
}

describe("12. closing and reopening by hand", () => {
  const ask = async (id: string, to: string, session?: string, origin = "https://site.test") => (await worker.fetch(new Request(`https://site.test/api/stories/${id}/stage`, {
    method: "POST", headers: { origin, "content-type": "application/json", ...(session ? { cookie: `th_session=${session}` } : {}) }, body: JSON.stringify({ stage: to }),
  }), env, { waitUntil() {} } as unknown as ExecutionContext)).status;
  it("works for a moderator alone, and restarts the clock", async () => {
    await store("road");
    for (const role of ["moderator", "member"] as const) {
      await makeUser(role, { role });
      await env.DB.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(`s_${role}`, role, NOW, NOW + 90 * DAY).run();
    }
    expect([await ask("road", "archived"), await ask("road", "archived", "s_member"), await ask("road", "archived", "s_moderator", "https://evil.test")]).toEqual([403, 403, 400]);
    expect(await ask("road", "archived", "s_moderator")).toBe(200);
    expect(await ask("road", "archived", "s_moderator")).toBe(409);
    expect(await ask("road", "developing", "s_moderator")).toBe(200);
    expect(await storyRow("road")).toMatchObject({ stage: "developing", archived_at: null, developing_since: utc(NOW) });
    await run(NOW + 14 * DAY - 1000);
    expect(await stage("road")).toBe("developing");
    await run(NOW + 14 * DAY);
    expect(await stage("road")).toBe("archived");
  });
  it("leaves a notice's room, messages and counts alone, and never moves a skip", async () => {
    await store("n"); await store("s", { kind: "skip" });
    await env.DB.prepare("INSERT INTO message_index (id, story_id, user_id, text, created_at) VALUES ('m', 'n', 'u', 'hi', 1)").run();
    const noRooms = { ...env, ROOMS: { idFromName: () => { throw new Error("a room was touched"); } } } as unknown as Env;
    expect(await archiveStory(noRooms, "n", "moderator")).toBe(true);
    expect(await env.DB.prepare("SELECT deleted FROM message_index").first()).toEqual({ deleted: 0 });
    expect(await reopenStory(noRooms, "n")).toBe(true);
    expect(await archiveStory(noRooms, "s", "moderator")).toBe(false);
  });
  it("works for the journalist's reopen", async () => {
    await store("n", { stage: "archived", archived_at: ago(DAY) });
    expect(await saveStory(env, "n", { note: "New dates", reopen: true }, { mode: "update" })).toMatchObject({ reopened: true, stage: "developing" });
    expect(await storyRow("n")).toMatchObject({ stage: "developing", archived_at: null, developing_since: utc(NOW) });
  });
  it("a retired Halifax Water notice whose page changes is marked sourceChanged", async () => {
    await store("hw-work", { section: "Halifax Water", stage: "archived" });
    vi.stubGlobal("fetch", async (url: string) => new Response(String(url).includes("halifaxwater.ca") ? waterRow("work", ago(HOUR).replace("Z", "-00:00")) : ""));
    const { releases } = await tool("scan_sources", { days: 3 });
    expect(releases).toMatchObject([{ id: "hw-work", status: "story (notice, archived)", sourceChanged: true }]);
  });
});

describe("13 and 14. the check-in queue", () => {
  const due = async (limit = 50) => (await tool("checkin_queue", { limit })).due as { id: string; live: boolean; missingPerson: boolean; chatSinceCheckin: number }[];
  const missing = (id: string, hours: number | null) => store(id, { section: "Police", headline: "Police seek help finding Warren Tilley, 54", last_checkin_at: hours === null ? null : ago(hours * HOUR) });
  const live = (n: number) => store(`weather-type${n}-2026-12-10`, { last_checkin_at: ago((50 - n) * HOUR) });
  const plain = (n: number) => store(`road-${n}`, { last_checkin_at: ago((50 - n) * HOUR) });
  it("puts missing people unchecked for 24 hours first, then keeps two places in five for the rest", async () => {
    for (let i = 0; i < 7; i++) await live(i);
    for (let i = 0; i < 3; i++) await plain(i);
    await missing("late", 24.1); await missing("not-yet", 23.9); await missing("just-checked", 11);
    const list = await due(), ids = list.map(d => d.id.replace(/^weather-type(\d).*/, "w$1"));
    expect(ids).toEqual(["late", "w0", "w1", "w2", "road-0", "w3", "w4", "w5", "road-1", "road-2", "w6", "not-yet"]);
    expect(list[0]).toMatchObject({ missingPerson: true, live: false });
    expect(await due(5)).toEqual(list.slice(0, 5));
  });
  it("gives live notices three places in five when nobody's missing, and all of them when nothing else is due", async () => {
    for (let i = 0; i < 6; i++) await live(i);
    expect((await due(5)).filter(d => d.live)).toHaveLength(5);
    for (let i = 0; i < 4; i++) await plain(i);
    expect((await due(5)).map(d => d.live)).toEqual([true, true, true, false, false]);
    expect((await due(10)).filter(d => !d.live)).toHaveLength(4);
  });
  it("doesn't take ended, replaced or retired notices as live", async () => {
    const n = { id: "weather-x-2026-12-10", kind: "notice", headline: "h" };
    expect(isLive({ ...n, status_label: "Ongoing" })).toBe(true);
    for (const status_label of ["Ended", "Restored", "Power restored", "Final update"]) expect(isLive({ ...n, status_label }), status_label).toBe(false);
    await store("weather-a-2026-12-10", { stage: "archived" });
    await store("weather-b-2026-12-10", { superseded_by: "x" });
    await store("weather-c-2026-12-10", { status_label: "Restored", last_checkin_at: ago(2 * HOUR) });
    await missing("found", 48);
    await env.DB.prepare("UPDATE stories SET status_label = 'Located' WHERE id = 'found'").run();
    expect(await due()).toMatchObject([{ id: "found", missingPerson: false }]);
  });
  it("keeps what each entry holds", async () => {
    await store("n", { last_checkin_at: ago(20 * HOUR), checkin_note: "unchanged: fine" });
    for (const [id, at] of [["m1", NOW - HOUR], ["m2", NOW - 30 * HOUR]]) await env.DB.prepare("INSERT INTO message_index (id, story_id, user_id, text, created_at) VALUES (?, 'n', 'u', 'hi', ?)").bind(id, at).run();
    expect(await due()).toEqual([{ id: "n", kind: "notice", headline: "Headline n", source: "https://www.halifax.ca/", publishedAt: ago(30 * DAY), lastUpdate: ago(30 * DAY), live: false, missingPerson: false, lastCheckin: ago(20 * HOUR), lastCheckinNotes: "unchanged: fine", chatSinceCheckin: 1 }]);
  });
  it("desk_status counts every overdue check-in, past 50", async () => {
    await storeMany(Array.from({ length: 60 }, (_, i) => `road-${i}`));
    expect((await tool("desk_status", {})).checkinsOverdue).toBe(60);
  });
});

// ---------- found in review: something dangerous read as ordinary, or a part read as the whole ----------

describe("danger said anywhere in a notice, or with hyphens", () => {
  const water = (over: Partial<NoticeRow> = {}) => row({ id: "hw-tamsin", section: "Halifax Water", headline: "Advisory for Tamsin Lane", ...over });
  const live = (n: NoticeRow) => isLive({ ...n, kind: "notice" } as Parameters<typeof isLive>[0]);
  it.each<[string, Partial<NoticeRow>]>([
    ["actions", { actions: '["Boil water for one minute before drinking it."]' }], ["body", { body: '["A boil-water advisory is in effect."]' }],
    ["facts", { facts: '[{"k":"Advice","v":"Do not consume the water"}]' }], ["dek", { dek: "Bring water to a rolling boil." }],
    ["a hyphen", { headline: "Water-quality advisory for Bedford" }], ["more hyphens", { headline: "Do-not-consume order for Bedford" }], ["do-not-use", { headline: "Do-not-use order for Bedford" }],
    ["one area clear, another not", { body: '["No boil-water advisory is in effect for Dartmouth, but one is in effect for Bedford."]' }],
    ["a reminder", { actions: '["Do not forget to boil water."]' }],
  ])("%s: never retires by age, and is due hourly", (_, over) => {
    expect(retires(water(over), YEARS)).toBe(false);
    expect(live(water(over))).toBe(true);
  });
  it.each(["No boil-water advisory is in effect.", "This is not a boil-water advisory.", "Water quality is not affected.", "You do not need to boil water.", "The work will not affect water quality.", "A boil-water advisory is not required.", "Keep some bottled water on hand during the shut-off."])(
    "isn't alarmed by: %s", text => {
      const n = water({ headline: "Valve repair on Tamsin Lane", body: JSON.stringify([text]) });
      expect(retires(n, YEARS)).toBe(true);
      expect(live(n)).toBe(false);
    });
  it("covers a city notice too", () => {
    for (const over of [{ actions: '["Boil water for one minute."]' }, { body: '["Residents were told to shelter-in-place."]' }, { headline: "Gas leak on Tamsin Lane, closed Dec. 3" }, { headline: "Closed Dec. 3", dek: "A house fire is burning on Tamsin Lane." }])
      expect(retires(row({ headline: "Tamsin Lane closed Dec. 3", ...over }), YEARS), JSON.stringify(over)).toBe(false);
  });
  it("an advisory stays live when only the water is back", () => {
    for (const status_label of ["Water restored", "Completed", "Service restored"]) expect(live(water({ headline: "Boil Water Advisory", status_label })), status_label).toBe(true);
    expect(live(water({ headline: "Boil Water Advisory", status_label: "Advisory lifted" }))).toBe(false);
  });
});

describe("a part isn't the whole", () => {
  const person = row({ section: "RCMP", headline: "RCMP search for missing kayaker" }), boil = row({ headline: "Boil water advisory for Tamsin Lane" });
  it("keeps a missing person's notice when something or someone else was located", () => {
    for (const headline of ["One of two missing boaters located", "Missing kayaker's kayak located", "Second missing man located", "Missing man located, woman still missing", "Missing hiker's phone found", "Missing man last located in Truro", "Final update: search for missing man suspended"])
      expect(retires({ ...person, headline }, YEARS), headline).toBe(false);
    for (const status_label of ["Vehicle located", "One located", "Kayak found", "Not found", "Man located, boy still missing", "Ended", "Search resolved for tonight"]) expect(retires({ ...person, status_label }, YEARS), status_label).toBe(false);
    expect(retires({ ...person, headline: "Man and boy missing near Tamsin Lake", status_label: "Man located" }, YEARS)).toBe(false);
  });
  it("still knows a person was located", () => {
    for (const headline of ["Missing Dartmouth man located", "Missing 15-year-old girl found safe", "Police locate missing woman", "UPDATE: Missing kayaker has been located"]) expect(retires({ ...person, headline }, YEARS), headline).toBe(true);
    for (const status_label of ["Located", "Found", "Located safe", "Found safe and well", "Woman located", "Both located", "Resolved", "Final update", "Located Dec. 3"]) expect(retires({ ...person, status_label }, YEARS), status_label).toBe(true);
  });
  it("keeps an emergency through anything but its own end", () => {
    for (const status_label of ["Leak located", "Source located", "Located", "One lane reopened", "Road reopened", "Evacuation order lifted for some", "Lifted for Bedford", "Detour ended", "Parking ban lifted", "Partly over", "Evacuation completed"])
      expect(retires({ ...boil, status_label }, YEARS), status_label).toBe(false);
    for (const status_label of ["Lifted", "Final update", "Boil-water advisory lifted", "Advisory lifted Dec. 3", "Evacuation order lifted", "Ended", "Cancelled"]) expect(retires({ ...boil, status_label }, YEARS), status_label).toBe(true);
  });
  it("never shows a partial label as the ending of a retired notice", () => {
    for (const l of ["One lane reopened", "Vehicle located", "Leak located", "Evacuation order lifted for some", "Power restored to some", "Phase 1 completed", "Reopened to one lane"]) {
      expect(saysEnded(l), l).toBe(false);
      expect(labelNow(l, null, null, NOW, true), l).toBe(RETIRED_LABEL);
    }
    for (const l of ["Road reopened", "Power restored", "Parking ban lifted", "Completed early", "Work completed", "Final update: advisory lifted"]) expect(labelNow(l, null, null, NOW, true), l).toBe(l);
  });
});

describe("a closure with no end in its words", () => {
  const closed = (headline: string, body = "") => row({ headline, body: JSON.stringify(body ? [body] : []) });
  it.each([
    ["Closed Dec. 3 until repairs are complete"], ["Closed Dec. 3 until the road can be repaired"], ["Closed Dec. 3 until crews say it's safe"], ["Closed Dec. 3 until the work is finished"],
    ["Highway 7 closed Dec. 3 after a washout.", "There's no estimate for reopening."], ["Highway 7 closed Dec. 3 after a washout"], ["Tamsin Lane closed Dec. 3", "There is no word on when it will reopen."],
    ["Tamsin Lane closed Dec. 3", "The city has no timeline."], ["Tamsin Lane closed Dec. 3", "It isn't known when the lane will reopen."], ["Tamsin Lane closed Dec. 3", "A reopening date has not been set."],
    ["Tamsin Lane closed Dec. 3", "Repairs are expected to take several weeks."], ["Tamsin Lane closed Dec. 3", "Work is expected to last about a month."], ["Tamsin Lane closed Dec. 3 for several days"],
    ["Tamsin Lane closed until at least Dec. 9"], ["One lane of Tamsin Lane reopens Dec. 9"], ["Tamsin Lane closed for the rest of the winter", "It closed Dec. 3."], ["Paving planned for Dec. 3", "The work has been postponed."],
  ])("stays: %s %s", (headline, body = "") => expect(retires(closed(headline, body), YEARS)).toBe(false));
  it("adds a duration it can read to the date", () => {
    turnsAt(closed("Closed Dec. 9 for two weeks"), midnight("2026-12-24"));
    turnsAt(closed("Closed starting Dec. 9 for 3 days"), midnight("2026-12-13"));
    turnsAt(closed("Three-day closure of Tamsin Lane, Dec. 9"), midnight("2026-12-13"));
    turnsAt(closed("Tamsin Lane closed for six weeks"), T("2027-01-13T04:00:00Z")); // from the day it was published
  });
  it("doesn't take the next update for the end", () => {
    const n = closed("The road is closed. The next update is expected Dec. 10.");
    turnsAt(n, T("2026-12-15T15:00:00Z"));
  });
  it("still goes by an end that's given", () => {
    turnsAt(closed("Closed Dec. 3 until repairs are complete, expected Dec. 9"), midnight("2026-12-10"));
  });
  it("doesn't hold up a water repair", () => {
    for (const h of ["Water off Dec. 1 until repairs are complete", "Repair on Tamsin Lane, expected to take two weeks", "Water off for two weeks"]) turnsAt(row({ id: "hw-t", section: "Halifax Water", headline: h, published_at: "2026-12-02T15:00:00Z" }), T("2026-12-05T15:00:00Z"));
  });
});

describe("a clear end beside vague words", () => {
  const fact = (...f: [string, string][]) => JSON.stringify(f.map(([k, v]) => ({ k, v })));
  const parade = (over: Partial<NoticeRow> = {}) => row({
    published_at: "2026-11-18T15:00:00Z", headline: "Beaver Bank Parade of Lights causes delays on Beaver Bank Road, Sunday, Nov. 22", facts: fact(["Date", "Sunday, Nov. 22"], ["Time", "6 to 7 p.m."]),
    body: '["Beaver Bank Road is closed until the area reopens to general traffic."]', actions: '["Route 86 will be on detour for the duration of the parade."]', ...over,
  });
  const lot = (over: Partial<NoticeRow> = {}) => row({
    headline: "Amalfi Way Park parking lot closed Dec. 7 to 16", facts: fact(["Dates", "Monday, Dec. 7 to Wednesday, Dec. 16"]), body: '["The lot will be closed and fenced off for the duration of the work."]', ...over,
  });
  it("retires on the end that's given: a day with its hours, or a range", () => {
    turnsAt(parade(), midnight("2026-11-23"));
    turnsAt(parade({ dek: "The parade starts at 6 p.m. on Sunday, Nov. 22." }), midnight("2026-11-23"));
    turnsAt(lot(), midnight("2026-12-17"));
    turnsAt(lot({ body: '["The lot is closed until the work is complete."]' }), midnight("2026-12-17"));
    const detours = '["Detours stay in place until the street reopens."]';
    turnsAt(row({ headline: "Spring Garden Road closed Dec. 9, 5 to 9 p.m.", body: detours }), midnight("2026-12-10"));
    turnsAt(row({ headline: "Spring Garden Road closed", facts: fact(["When", "Dec. 9, 5 to 9 p.m."]), body: detours }), midnight("2026-12-10"));
    turnsAt(row({ headline: "Closed until Dec. 9", body: '["Access is limited until repairs are complete."]' }), midnight("2026-12-10"));
  });
  it("takes \"for the duration of\" as saying nothing either way", () => {
    turnsAt(row({ headline: "Closed Dec. 9 for the duration of the parade" }), midnight("2026-12-10"));
    expect(retires(row({ headline: "Closed from Dec. 9 for the duration of the work" }), YEARS)).toBe(false);
  });
  it("still stays up when nothing gives a clear end", () => {
    const kept = (n: NoticeRow) => expect(retires(n, YEARS), n.headline).toBe(false);
    kept(row({ headline: "Closed Dec. 3 until repairs are complete" }));
    kept(row({ headline: "Closed Dec. 3 until repairs are complete", body: '["Crews are on site from 7 a.m. to 7 p.m."]' }));
    kept(row({ headline: "Closed until paving is complete", body: '["Water main repairs were completed Dec. 5."]' }));
    kept(parade({ facts: fact(["Date", "Sunday, Nov. 22"]) }));
  });
  it("lets \"until further notice\" and \"no estimate\" win over any date", () => {
    for (const text of ["The road is closed until further notice.", "There is no estimate for reopening."]) for (const n of [parade(), lot()]) expect(retires({ ...n, body: JSON.stringify([text]) }, YEARS), text).toBe(false);
  });
});

describe("more of the same kind, found by going back over the rules", () => {
  const kept = (over: Partial<NoticeRow>) => expect(retires(row(over), YEARS), JSON.stringify(over)).toBe(false);
  it("a headline about one person doesn't end it while the text says another is missing", () => {
    kept({ section: "RCMP", headline: "Missing Truro man located", dek: "A second hiker is still missing." });
    kept({ section: "RCMP", headline: "Missing Truro man located", body: '["Crews are still searching for his daughter."]' });
  });
  it("an end that may be later isn't an end, nor is one that's denied", () => {
    for (const headline of ["Closed until Dec. 9 at the earliest", "Closed Dec. 3 to 9, or longer", "Tamsin Lane will not reopen Dec. 9 as planned", "Repairs won't be finished by Dec. 9"]) kept({ headline });
  });
  it("other ways of saying the water isn't safe", () => {
    for (const text of ["Don't drink the tap water.", "Avoid drinking the water.", "Use bottled water until further notice.", "The water is unsafe to drink.", "You are no longer able to use the tap; boil all water."])
      kept({ id: "hw-t", section: "Halifax Water", headline: "Repair on Tamsin Lane", actions: JSON.stringify([text]) });
  });
  it("a number of customers isn't an ending, and a boil order's end is", () => {
    for (const l of ["Over 100 customers out", "Restored to most", "To be lifted Friday", "Will be over soon"]) expect(saysEnded(l), l).toBe(false);
    turnsAt(row({ headline: "Boil order for Tamsin Lane", status_label: "Boil order lifted" }), T("2026-12-02T15:00:00Z"));
  });
});

describe("a public notice isn't a search for someone", () => {
  it("outside police notices, someone has to be named by a person word or an age", () => {
    const city = (headline: string, dek = "") => isMissingPerson({ id: "n", section: "City Hall", headline, dek, body: "[]" });
    expect(city("Public information session on Robie Street", "Residents can find out more Dec. 9, 10 a.m. to noon.")).toBe(false);
    expect(city("New program helps people find housing")).toBe(false);
    expect(city("Help finding Orla Fenwick, 33")).toBe(true);
    expect(city("Public asked to help locate an elderly man")).toBe(true);
  });
});

describe("two writers at once", () => {
  /** The bindings, with something done just before the first statement matching `sql` is made. */
  const before = (sql: RegExp, act: () => Promise<unknown>, e: Env = env) => {
    let done = false;
    const DB = new Proxy(env.DB, { get(db, prop) {
      if (prop === "prepare") return (q: string) => {
        const s = db.prepare(q);
        if (done || !sql.test(q)) return s;
        done = true;
        return { bind: (...v: unknown[]) => ({ run: async () => { await act(); return s.bind(...v).run(); } }) };
      };
      const v = Reflect.get(db, prop);
      return typeof v === "function" ? v.bind(db) : v;
    } });
    return { ...e, DB } as Env;
  };
  const WRITE = /^\s*UPDATE stories SET headline/, id = "weather-wind-warning-2026-12-10";
  it("a save that read an older version, or a notice retired since, is refused and changes nothing", async () => {
    await store(id); await store("road");
    const ended = before(WRITE, () => endLiveNotice(env, { id, version: 1 }, { status_label: "Ended" }, "x"));
    await expect(saveStory(ended, id, { headline: "Late" }, { mode: "update" })).rejects.toThrow(/changed while/);
    expect(await storyRow(id)).toMatchObject({ headline: `Headline ${id}`, status_label: "Ended", version: 2 });
    await expect(saveStory(before(WRITE, () => archiveStory(env, "road", "x")), "road", { headline: "Late" }, { mode: "update" })).rejects.toThrow(/changed while/);
    expect(await storyRow("road")).toMatchObject({ headline: "Headline road", version: 1 });
  });
  it("an update the editor approved is tried again, not lost", async () => {
    await store("road");
    const n = await pend("road", { headline: "Approved", note: "x" });
    expect(await reviewUpdate(before(WRITE, () => saveStory(env, "road", { dek: "Another" }, { mode: "update" })), n, "approve")).toBe(true);
    expect(await storyRow("road")).toMatchObject({ headline: "Approved", dek: "Another", version: 3 });
  });
});

describe("many endings, and one that fails", () => {
  const older = (i: number) => `weather-wind-warning-${utc(NOW - (i + 10) * DAY).slice(0, 10)}`;
  it("does the others, tells the editor about them, and then reports the failure", async () => {
    for (let i = 0; i < 4; i++) await store(older(i), { headline: `Wind ${i}` });
    let batches = 0;
    const DB = new Proxy(env.DB, { get(db, prop) {
      const v = Reflect.get(db, prop);
      if (prop === "batch") return (s: D1PreparedStatement[]) => (++batches === 2 ? Promise.reject(new Error("D1 hiccup")) : db.batch(s)); // the first ending; batch 1 is the read
      return typeof v === "function" ? v.bind(db) : v;
    } });
    tg = { ...tg, DB } as Env;
    await expect(run()).rejects.toThrow(/D1 hiccup/);
    const rows = await env.DB.prepare("SELECT headline FROM stories WHERE superseded_by = ?").bind(older(0)).all<{ headline: string }>();
    expect(rows.results).toHaveLength(2);
    expect(texts).toHaveLength(1);
    for (const r of rows.results) expect(texts[0]).toContain(r.headline);
    expect(texts[0].match(/•/g)).toHaveLength(2);
    // The next run finishes it
    await run(NOW + 30 * MIN);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM stories WHERE superseded_by IS NOT NULL").first<{ n: number }>())!.n).toBe(3);
  });
  it("stops at MAX_ENDINGS and leaves the rest for the next run", async () => {
    await storeMany(Array.from({ length: RETIRE_RULES.MAX_ENDINGS + 6 }, (_, i) => older(i)));
    expect((await run()).replaced).toHaveLength(RETIRE_RULES.MAX_ENDINGS);
    expect((await run(NOW + 30 * MIN)).replaced).toHaveLength(5);
  }, 20_000); // over a hundred endings, each with its own writes
});

// ---------- the last review ----------

describe("an id dated ahead of today", () => {
  const FUTURE = "ns-power-outages-2099-01-01", REAL = "ns-power-outages-2026-12-10";
  it.each(["developing", "archived"])("never replaces the real ones, while %s", async stage => {
    await store(FUTURE, { stage }); await store(REAL); await store("ns-power-outages-2026-12-09");
    sources.power = total(9000);
    await run();
    expect(await storyRow(REAL)).toMatchObject({ superseded_by: null, stage: "developing" });
    expect(await storyRow("ns-power-outages-2026-12-09")).toMatchObject({ superseded_by: REAL });
    expect(await storyRow(FUTURE)).toMatchObject({ superseded_by: null, stage });
  });
  it("still ends when its source says so", async () => {
    await store("weather-wind-warning-2099-01-01");
    await run(); await run(NOW + 30 * MIN);
    expect((await storyRow("weather-wind-warning-2099-01-01"))!.status_label).toBe("Ended");
  });
  it("can't be published more than a day ahead", async () => {
    const make = (id: string) => saveStory(env, id, { kind: "notice", headline: "h", source: "s", publishedAt: ago(0) }, { mode: "create" });
    for (const id of [FUTURE, "weather-wind-warning-2026-12-19"]) await expect(make(id), id).rejects.toThrow(/dated/);
    for (const id of ["weather-wind-warning-2026-12-18", "ns-power-outages-2026-12-17", "road-2099-01-01"]) expect((await make(id)).stage, id).toBe("developing");
  });
  it("a notice is never replaced by one readers can't open", async () => {
    await store(REAL); await store("ns-power-outages-2026-12-11", { stage: "discarded" });
    expect(await endLiveNotice(env, { id: REAL, version: 1 }, { superseded_by: "ns-power-outages-2026-12-11" }, "x")).toBe(false);
    expect(await endLiveNotice(env, { id: REAL, version: 1 }, { superseded_by: "nowhere" }, "x")).toBe(false);
    expect((await storyRow(REAL))!.superseded_by).toBeNull();
  });
});

describe("any mention of danger is danger, but for a complete denial", () => {
  const repair = (text: string) => row({ id: "hw-t", section: "Halifax Water", headline: "Valve repair on Tamsin Lane", body: JSON.stringify([text]) });
  it.each(["There is no change to the boil-water advisory.", "This repair does not affect the boil-water advisory.", "This is not related to the evacuation order.", "The boil-water advisory is not expected to be lifted until Friday.",
    "Residents are told not to drink the tap water.", "The water should not be consumed.", "You must not drink the water.", "You can't drink the water.", "The water is not potable.", "Non-potable water only.", "Tests found E. coli in the water.",
    "Residents are told not to use the tap water.", "The water should not be used for any purpose.", "Avoid using the water.",
    "No boil-water advisory is in effect for Dartmouth.", "No boil-water advisory has been lifted.", "The building was evacuated Tuesday night.", "Water quality may be affected."])("danger: %s", text => expect(retires(repair(text), YEARS)).toBe(false));
  it.each(["Do not use the sidewalk.", "Avoid using the sidewalk.", "Water Street should not be used.", "No boil-water advisory is in effect.", "No boil water advisory has been issued", "There is no boil-water advisory. Water quality is not affected.", "No boil-water advisory is needed at this time.", "A boil-water advisory is not required.", "This is not a boil-water advisory.",
    "There will be no impact on water quality.", "No change to water quality", "There is no boil-water advisory in effect and water quality is not affected."])("not: %s", text => expect(retires(repair(text), YEARS)).toBe(true));
});

describe("text made to be slow", () => {
  /** A Worker's clock can stand still until it waits for something, so each reading comes after a wait. */
  const clock = async () => { await new Promise(r => setTimeout(r, 0)); return Date.now(); };
  const quick = async (what: string, act: () => unknown) => { const from = await clock(); act(); expect(await clock() - from, what).toBeLessThan(1000); };
  const words = ["yesterday", "June 5", "boil water", "until", "not", "Dec. 5", "December", "missing", "Dec. 5,", "one", "for two", "no", "after", "Dec. 5 to", "9 a.m. to", "find", "water", "and 5", "Update:", "Missing", ","];
  it("labels, however long, are judged at once", async () => {
    vi.useRealTimers();
    for (const w of [...words, "is", "on", "road", " "]) for (const start of ["Ended", "Located", "boil", ""]) for (const n of [18, 40, 5000]) {
      const label = `${start}${` ${w}`.repeat(n)} x`;
      await quick(label.slice(0, 30), () => { decide(row({ status_label: label }), NOW, quietWater); labelNow(label, null, null, NOW, true); });
    }
    expect(saysEnded(`Ended${" ".repeat(200)}`)).toBe(false);
  }, 60_000);
  it("so are bodies full of spaces or of one word", async () => {
    vi.useRealTimers();
    for (const w of [...words, " ", "\n", "a"]) for (const section of ["Police", "Road closures", "Halifax Water"]) {
      const text = `Closed Dec. 5${w.trim() ? ` ${w}`.repeat(5000) : w.repeat(5000)} x`;
      for (const over of [{ body: JSON.stringify([text]) }, { headline: text }, { facts: JSON.stringify([{ k: "When", v: text }]) }])
        await quick(`${w} ${section}`, () => decide(row({ id: section === "Halifax Water" ? "hw-t" : "t", section, ...over }), NOW, quietWater));
    }
  }, 60_000);
  it("nor does one just under the length we give up at take long", async () => {
    vi.useRealTimers();
    for (const w of words) await quick(w, () => decide(row({ section: "Police", headline: `Closed${` ${w}`.repeat(Math.floor(19_900 / (w.length + 1)))}` }), NOW, quietWater));
    for (const w of words) await quick(w, () => listedDates([` ${w}`.repeat(Math.floor(19_900 / (w.length + 1)))], NOW));
  }, 60_000);
  it("dates far apart in spaces are still read", () => {
    expect(listedDates([`Closed Dec. 5${" ".repeat(5000)}to Dec. 9`], NOW)).toEqual({ says: "end", day: "2026-12-09" });
  });
});

describe("a source that never answers", () => {
  it("is given up on, and counts as a failed read", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => { expect(ms).toBe(20_000); return AbortSignal.abort(new Error("timed out")); });
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => new Promise((_, no) => { if (init?.signal?.aborted) no(new Error(`gave up on ${url}`)); }));
    await store("weather-wind-warning-2026-12-10"); await store("ns-power-outages-2026-12-10"); await store("hw-work", { section: "Halifax Water" });
    tg = env;
    await expect(run()).rejects.toThrow(/Halifax Water.*gave up on .*weather.*gave up on .*nspower/s);
    for (const id of ["weather-wind-warning-2026-12-10", "ns-power-outages-2026-12-10", "hw-work"]) expect(await storyRow(id), id).toMatchObject({ stage: "developing", version: 1 });
  });
});

describe("until something, with no date", () => {
  const closed = (headline: string, body = "", over: Partial<NoticeRow> = {}) => row({ headline, body: JSON.stringify(body ? [body] : []), ...over });
  it.each([["Closed Dec. 3 until the culvert is replaced"], ["Closed Dec. 3 until crews can inspect it"], ["Closed Dec. 3 until crews can inspect it Friday"], ["Closed Dec. 3 until 3 lanes are repaved"], ["Closed Dec. 3 till the ice melts"],
    ["The bridge is closed until repairs are complete.", "An information session is Dec. 9, 6 to 8 p.m."], ["The bridge is closed after a washout.", "An information session is Dec. 9, 6 to 8 p.m."]])("stays: %s %s", (h, b = "") => expect(retires(closed(h, b), YEARS)).toBe(false));
  it("stays when the day with hours is in the facts, but the closure is for repairs", () => {
    expect(retires(closed("The bridge is closed until repairs are complete", "", { facts: '[{"k":"Date","v":"Dec. 9"},{"k":"Time","v":"6 to 8 p.m."}]' }), YEARS)).toBe(false);
  });
  it("is an end when a date or time follows", () => {
    for (const h of ["Closed until 5 p.m. Dec. 9", "Closed Dec. 9 until 5 p.m.", "Closed Dec. 9 until noon", "Closed until the evening of Dec. 9", "Closed until about 5 p.m. on Wednesday, Dec. 9", "Closed Dec. 9 until later today"]) turnsAt(closed(h), midnight("2026-12-10"));
  });
});

describe("the editor always hears", () => {
  const WIND = "weather-wind-warning-2026-12-10";
  it("an ending whose history can't be saved doesn't happen", async () => {
    await store(WIND);
    await env.DB.prepare("INSERT INTO story_versions (story_id, version, snapshot, note, created_at) VALUES (?, 2, '{}', '', '')").bind(WIND).run();
    await run();
    await expect(run(NOW + 30 * MIN)).rejects.toThrow();
    expect(await storyRow(WIND)).toMatchObject({ status_label: "", version: 1 });
    expect(texts).toEqual([]);
  });
  it("how many waiting updates can't be approved any more, even when that's all there is", async () => {
    await store(WIND); await pend(WIND, {});
    await run(); await run(NOW + 30 * MIN);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("1 update waiting for you");
    // Already ended, with an old update still waiting when it's archived
    await store("weather-rain-2026-12-01", { status_label: "Ended" });
    for (const id of ["weather-rain-2026-12-01", "weather-rain-2026-12-01"]) await pend(id, {}, NOW - 8 * DAY);
    await run(NOW + 60 * MIN);
    expect(texts).toHaveLength(2);
    expect(texts[1]).toContain("2 updates waiting for you");
  });
});

describe("whose warnings they are", () => {
  it("counts nothing from a record that isn't Halifax's, or doesn't say", async () => {
    await store("weather-wind-warning-2026-12-10");
    for (const f of [{ properties: { warnings: [] } }, { id: "ns-20", properties: { warnings: [] } }, { properties: { identifier: "on-118", warnings: [] } }]) {
      sources.weather = () => Response.json({ features: [f] });
      for (const t of [0, 30]) await expect(run(NOW + t * MIN)).rejects.toThrow(/Environment Canada/);
    }
    sources.weather = () => Response.json({ features: [{ properties: { identifier: "ns-19", warnings: [] } }] });
    await run(); await run(NOW + 30 * MIN);
    expect((await storyRow("weather-wind-warning-2026-12-10"))!.status_label).toBe("Ended");
  });
});

describe("not kept for too little", () => {
  it("a delay beside a date with hours, or years of something", () => {
    turnsAt(row({ headline: "Tree lighting Dec. 9, 6 to 8 p.m.", body: '["Parking enforcement is suspended.","Collection is delayed one day."]' }), midnight("2026-12-10"));
    turnsAt(row({ headline: "Closed Dec. 9 for 10 years" }), T("2027-12-11T04:00:00Z"));
  });
  it("a program that finds things for people", () => {
    const city = (headline: string) => isMissingPerson({ id: "n", section: "City Hall", headline });
    expect(city("Public program helps families find child care")).toBe(false);
    expect(city("Public asked to help find child, 9")).toBe(true);
  });
});

describe("one of several people", () => {
  const n = (headline: string, status_label: string, dek = "") => retires(row({ section: "RCMP", headline, status_label, dek }), YEARS);
  it("a bare Located doesn't say which", () => {
    for (const [h, dek] of [["Two missing boaters near Tamsin Lake", ""], ["Search for missing hikers", ""], ["RCMP search for missing man", "He was with a man and a boy."], ["Missing near Tamsin Lake", "Two people were last seen Friday."]]) {
      for (const l of ["Located", "Found safe"]) expect(n(h, l, dek), `${h}: ${l}`).toBe(false);
      for (const l of ["Both located", "All located safe", "Final update"]) expect(n(h, l, dek), `${h}: ${l}`).toBe(true);
    }
    expect(n("Missing Truro man", "Located", "He was last seen two days ago. His family is concerned.")).toBe(true);
  });
  it("a label or text that says not found keeps a located headline", () => {
    expect(n("Missing Truro man located", "Not found")).toBe(false);
    expect(n("Missing Truro man located", "", "His brother has not been found.")).toBe(false);
  });
});

describe("the conditions tool's openNotices", () => {
  it("leaves out every notice whose label says it ended", async () => {
    for (const [id, status_label] of [["ns-power-outages-2026-12-10", "Restored"], ["weather-a-2026-12-10", "Ended"], ["weather-b-2026-12-10", "Ongoing"], ["weather-c-2026-12-10", ""]]) await store(id, { status_label });
    const open = (await tool("conditions", {})).openNotices as Record<string, unknown>[];
    expect(open.map(n => n.id).sort()).toEqual(["weather-b-2026-12-10", "weather-c-2026-12-10"]);
    expect(Object.keys(open[0])).toEqual(["id", "headline", "statusLabel", "lastUpdate"]);
  });
});

describe("the rules' numbers", () => {
  it("are the ones agreed", () => expect(RETIRE_RULES).toMatchObject({ ENDED_MS: DAY, WATER_QUIET_MS: 3 * DAY, QUIET_MS: 14 * DAY, READS_APART_MS: 20 * MIN, OUTAGES_UNDER: 500 }));
});
