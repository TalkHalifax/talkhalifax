// The last date a notice's own words give, as a Halifax day. Most notices carry their dates only in the text ("Dec. 16 to
// 18, 9 a.m. to 4 p.m."), so src/notice-retire.ts reads them here to know when one is past. When the words could be read
// two ways, the later day wins, or no end is claimed at all: a notice kept too long does less harm than one dropped early.
// Days are "YYYY-MM-DD" strings, which compare in order and never meet a time zone or a clock change.

import { squash } from "./notice-words";

const DAY = 864e5;
const halifax = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Halifax" });
/** The day it is in Halifax at a moment. */
export const halifaxDate = (t = Date.now()) => halifax.format(new Date(t));

const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays =(day: string, n: number) => dayOf(Date.parse(day) + n * DAY);
/** A real day, or null for the likes of Feb. 30. Month is 1 to 12. */
function realDay(year: number, month: number, date: number): string | null {
  const s = `${year}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`, t = Date.parse(s);
  return !Number.isNaN(t) && dayOf(t) === s ? s : null;
}
const lastOfMonth = (year: number, month: number) => dayOf(Date.UTC(year, month, 0));

/** What the words say: the last day listed, no end in sight (only a start, or "until repairs are complete"), or no date at all. */
export type ListedDates = { says: "end"; day: string } | { says: "no end" } | { says: "nothing" };

const MONTH = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\b";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAY = "(Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Sat(?:ur)?|Sun)(?:day)?\\b";
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const TIME = "(?:\\d{1,2}(?::\\d\\d)?\\s*(?:[ap]m\\b)?|noon|midnight)";
const TO = "(?:to|until|till|through|thru|-|–|—)";
// A number after a date is another day of that month, unless it's a time ("Dec. 5, 9 to 11 a.m.") or counts something
// ("Dec. 5 until 3 lanes are repaved")
const NOT_TIME = "(?![\\d%]|[:.]\\d|\\s+(?:more|lanes?|crews?|people|streets?|roads?|blocks?|sections?|buildings?|homes?|customers?|vehicles?|hours?|days?|weeks?|months?|kilometres?|metres?|km)\\b|\\s*(?:(?:to|and|or|until|-|–|—)\\s*\\d{1,2}(?::\\d\\d)?\\s*)?(?:[ap]m|noon|midnight)\\b)";
const MORE_DAYS = `(?:\\s*(?:,|and|&|or|${TO})\\s*(?:and\\s+)?\\d{1,2}(?:st|nd|rd|th)?${NOT_TIME})*`;

const MONTH_DAY = new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])(${MORE_DAYS})(?:,?\\s+(20\\d\\d)\\b)?`, "gi");
const DAY_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}(?!\\s+\\d{1,2}(?!\\d))(?:,?\\s+(20\\d\\d)\\b)?`, "gi");
const ISO_DAY = /\b(20\d\d)-(\d\d)-(\d\d)(?!\d)/g;
const MONTH_ONLY = new RegExp(`\\b${MONTH}(?!\\s+\\d{1,2}(?!\\d))(?:,?\\s+(20\\d\\d)\\b)?`, "gi");
const SEASON = /\b(spring|summer|fall|autumn|winter)\s+(?:of\s+)?(20\d\d)\b/gi;

const NOT = "(?:\\bnot|n['’]t)", SCHEDULE = "(?:estimate\\w*|time ?lines?|timetable|time ?frame|(?:end|reopening|completion|restoration|finish) (?:date|time))";
/** Said outright: nobody knows when it ends. A date elsewhere in the notice is then something else. */
const NO_END: RegExp[] = [
  /\b(until|till) (\w+ ){0,2}notice\b|\buntil further\b|\bindefinite(ly)?\b|\bfor the (rest|remainder|foreseeable)\b/i,
  /\b(until|through) (the )?(early |late |mid-?)?(spring|summer|fall|autumn|winter)\b(?! (of )?20\d\d)/i,
  /\bat the (very )?earliest\b|\bor (later|longer|beyond)\b|\band beyond\b/i,
  // "at least Dec. 9", "no earlier than Friday"
  new RegExp(`\\b(?:at least|no (?:earlier|sooner) than|not before)\\s+(?:[^.!?;]{0,20}\\s)?(?:${MONTH}|${WEEKDAY})`, "i"),
  new RegExp(`\\bno\\b(?:\\s+[\\w-]+){0,4}\\s+(?:${SCHEDULE}|word (?:on|about)|end in sight)`, "i"),
  new RegExp(`(?:${NOT}|\\bwithout)\\b[^.!?;]{0,40}\\b${SCHEDULE}\\b`, "i"),
  new RegExp(`\\b(?:date|time|time ?line|duration)\\b[^.!?;]{0,30}\\b(?:unknown|unclear|undetermined|TBD|TBA|to be (?:determined|announced|confirmed|set))\\b`, "i"),
  new RegExp(`\\b(?:date|time|time ?line|duration)\\b[^.!?;]{0,30}${NOT}(?: yet)?(?: been)?(?: yet)? (?:set|given|announced|confirmed|known|decided|available)\\b`, "i"),
  new RegExp(`(?:\\bno word|${NOT}(?:\\s+\\w+){0,3}\\s+(?:known|clear|sure|say|said|saying|know|decided|announced|confirmed)|\\bunknown|\\bunclear)\\b[^.!?;]{0,30}\\b(?:when|how long)\\b`, "i"),
  new RegExp(`\\b(?:is|are|was|were|been)\\s+(?:postponed|on hold)\\b(?![^.!?;]{0,30}${MONTH})`, "i"),
];
/** Often about something else in the notice (parking, collection), so any end that's listed still stands. */
const DELAYED = new RegExp(`\\b(?:is|are|was|were|been)\\s+(?:delayed|suspended)\\b(?![^.!?;]{0,30}${MONTH})`, "i");
const DATE_OR_TIME = `(?:(?:about|approximately|around|roughly|the|of|on|at|in|after|by|this|next|early|late|mid|end|week|morning|afternoon|evening|night)[ -]){0,7}(?:${MONTH}|${WEEKDAY}|\\d{1,2}(?::\\d\\d| ?[ap]m\\b)|\\d{1,2} ${MONTH}|20\\d\\d\\b|noon\\b|midnight\\b|tomorrow\\b|tonight\\b|today\\b|later today\\b|(?:spring|summer|fall|autumn|winter) (?:of )?20\\d\\d|end of (?:the )?(?:day|business)\\b)`;
/** "until" anything that isn't a date or time: "until the culvert is replaced". But not "until repairs are complete, expected
 *  Dec. 20". Vague, so a clear end anywhere in the notice (Mention.clear) wins over it. */
const UNTIL_OPEN = new RegExp(`\\b(?:until|till)\\b(?! ${DATE_OR_TIME})(?![^.!?;]{0,80}\\b(?:complete[d]?|finished|done|reopen\\w*|repaired|restored|fixed|lifted)\\b[^.!?;]{0,30}${MONTH} \\d)`, "i");
/** The same, waiting on work: then a day with its hours is some other event, such as an information session. */
const UNTIL_WORK = /\b(until|till)\b[^.!?;]{0,80}\b(repair|replac|inspect|assess|fix|complet|finish|safe|restor|clear|remov|work)/i;
/** The facts of a one-day event: "Date: Sunday, Nov. 22" and "Time: 6 to 7 p.m." */
const DATE_FACT = /^(date|day|when)\s*:/i, TIME_FACT = new RegExp(`^times?\\s*:\\s*(?:from\\s+)?${TIME}\\s*${TO}\\s*${TIME}`, "i");
const LONG = "(?:days|nights|weeks|months|years)";
/** How long it takes, but not firmly enough to count from. An end that's listed still stands. */
const NO_LENGTH: RegExp[] = [
  new RegExp(`\\b(?:(?:to|will|should|could|can|may|might|would) (?:last|take)|lasts|lasting|takes|taking)\\b(?! place)[^.!?;]{0,40}\\b(?:days?|nights?|weeks?|months?|years?|some time|a while|longer)\\b`, "i"),
  new RegExp(`\\b(?:for|over)\\s+(?:the\\s+)?(?:next\\s+)?(?:(?:about|approximately|around|roughly|up to|at least|more than|several|a few|few|many|some|a couple(?: of)?|a number of)\\b[^.!?;]{0,20}\\b(?:days?|nights?|weeks?|months?|years?|time)|${LONG})\\b`, "i"),
];
const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const NUMBER = `(an?|${NUMBERS.slice(1).join("|")}|\\d{1,3})`;
const DURATIONS = [
  new RegExp(`\\b(?:for|over)\\s+(?:the\\s+)?(?:next\\s+)?${NUMBER}(?:\\s+(?:more|full|straight|consecutive|additional))?(?:\\s*(?:to|or|-|–)\\s*${NUMBER})?[\\s-]+(hour|day|night|week|month|year)s?\\b`, "gi"),
  new RegExp(`\\b${NUMBER}(?:\\s*(?:to|or|-|–)\\s*${NUMBER})?[- ](day|night|week|month|year)s?[- ](?:long[- ])?(?:(?:full|road|lane|street|bridge)[- ])*(?:closure|shut ?down|project|detour|job|repair|construction)`, "gi"),
];
/** The longest firm duration in the text, in days, up to a year: "for two weeks" is 14. */
function durationDays(text: string): number {
  const number = (s: string) => (/^an?$/i.test(s) ? 1 : NUMBERS.indexOf(s.toLowerCase()) > 0 ? NUMBERS.indexOf(s.toLowerCase()) : Number(s));
  const each: Record<string, number> = { hour: 1 / 24, day: 1, night: 1, week: 7, month: 31, year: 366 };
  const days = DURATIONS.flatMap(r => [...text.matchAll(r)]).map(m => Math.ceil(number(m[2] ?? m[1]) * each[m[3].toLowerCase()]));
  return Math.min(366, days.reduce((a, b) => Math.max(a, b), 0));
}
const UNPLANNED = /\b(after|following|due to|because of|caused by)\s+(\w+\s+){0,3}(wash(ed)?[- ]?out|sinkholes?|collaps\w*|crash(es)?|collisions?|flood\w*|damage|breaks?|leaks?|storms?|(land)?slides?|fires?|spills?|emergency|failures?|erosion|explosions?)\b/i;
/** One lane or one direction opening isn't the end, and neither is an opening that won't happen. */
const PART = "\\b(?:one|two|a|single|some|part\\w*|(?:north|south|east|west|in|out)bound)\\b[^.!?;]{0,40}\\b(?:reopen|open)\\w*";
const PART_REOPENS = new RegExp(PART, "i");

// The nearest of these before a date says what the date is. The ones ending in a date's lead-in must sit right beside it
const LEAD = `\\s+(?:about\\s+|approximately\\s+)?(?:${TIME}\\s*,?\\s*)?(?:on\\s+)?(?:the\\s+)?(?:week\\s+of\\s+)?(?:${WEEKDAY},?\\s*)?$`;
const ROLES: [role: "start" | "end" | "aside", cue: RegExp][] = [
  ["start", /\b(start(s|ed|ing)?|begin(s|ning)?|began|begun|commenc\w*|effective|opens|opened|opening|(will|to) open|closes|closing|(will|to) close(?! to)|launch\w*|resum\w*)\b/gi],
  ["start", new RegExp(`\\b(from|after)${LEAD}`, "gi")],
  ["end", /\b(until|till|ends|ended|ending|(will|to) end|end( date)?\s*:|finish\w*|complet\w*|reopen\w*|lift\w*|extend\w*|deadline|expir\w*|last day|conclud\w*|no later than)/gi],
  ["end", new RegExp(`(?:\\b(?:to|through|thru)|\\s[-–—])${LEAD}`, "gi")],
  ["start", new RegExp(`${PART}|${NOT}\\s+(?:\\w+\\s+){0,3}(?:reopen|finish|complet|end|lift)\\w*`, "gi")],
  // When something was said or happened, or will be said, not when it's on
  ["aside", /\b(?:next|further|another|more)\s+updates?\b|\bupdates?\s+(?:will|is|are|by|expected)\b[^.!?;]*/gi],
  ["aside", /\b(posted|publish\w*|updated|issued|released|reported|announced?|approved|as of|since|last seen|occurred|happened|responded|received|arrested|charged)\b/gi],
];

const WINDOW_AFTER = new RegExp(`^[\\s,]*(?:from|between)?\\s*${TIME}\\s*(?:${TO}|and)\\s*${TIME}`, "i");
const ONWARD = /^[\s,]*(and\s+)?(onwards?|continu\w*)\b/i;
const STARTS_AFTER = /\b(starts?|begins?|commences?|opens?(?! house)|closes|close(?! to)|launch(es)?|resumes?)\b/i;
const ENDS_AFTER = /\b(until|till|ends?|finish\w*|complet\w*|reopen\w*)\b/i;
/** "to 3 a.m. Friday" right after a date: the next Friday. */
const TO_WEEKDAY = new RegExp(`^[\\s,]*(?:at|from)?\\s*(?:${TIME})?[\\s,]*${TO}\\s*(?:${TIME}\\s*)?(?:on\\s+)?(?:the\\s+)?(?:following\\s+|next\\s+)?${WEEKDAY}\\b(?!,?\\s*${MONTH})`, "i");
const TO_NEXT_DAY = new RegExp(`^[\\s,]*(?:at|from)?\\s*(?:${TIME})?[\\s,]*${TO}\\s*(?:${TIME}\\s*)?(?:on\\s+)?the\\s+(?:next|following)\\s+(?:day|morning)\\b`, "i");
/** "until Friday" or "reopens Monday" anywhere: that day, after the dates. */
const UNTIL_WEEKDAY = new RegExp(`\\b(?:until|till|through|reopen\\w*)\\s+(?:on\\s+)?(?:${TIME}\\s+)?(?:on\\s+)?(?:the\\s+end\\s+of\\s+)?${WEEKDAY}\\b(?!,?\\s*${MONTH})`, "i");
const OVERNIGHT = new RegExp(`\\d\\s*pm\\s*${TO}\\s*\\d{1,2}(?::\\d\\d)?\\s*am\\b`, "i");
/** Between two dates that are the ends of one range. */
const RANGE_BETWEEN = new RegExp(`^[\\s,]*(?:at\\s+)?(?:${TIME})?[\\s,]*${TO}\\s*(?:${TIME}\\s*,?\\s*)?(?:on\\s+)?(?:${WEEKDAY},?\\s*)?$`, "i");

/** More text than any real notice holds. Its dates can't be trusted to be all of them, and reading it all takes too long. */
const TOO_LONG = 20_000;
/** Closes up gaps, and drops the full stops that don't end a sentence, so "Nov. 30" and "9 p.m. Thursday" stay in one piece. */
const tidy = (s: string) => squash(s).replace(/,(?: ?,)+/g, ",").slice(0, TOO_LONG).replace(/\b([ap])\.\s?m\b\.?/gi, "$1m").replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|Mon|Tues?|Wed|Thurs?|Fri|Sat|Sun|St|Rd|Dr|Ave|Blvd|Hwy|No)\./g, "$1");
const SENTENCE_END = /[.!?;]\s|\n/;

/** `clear` is an end given outright: a range, or "until" or "ends" a date. "Repairs completed Dec. 5" is an end of something,
 *  but perhaps not of this. `hours` is an end only because its hours follow it: "Dec. 9, 6 to 8 p.m." */
interface Mention { from: number; to: number; day: string; year: boolean; role: "start" | "end" | "plain" | "aside"; exact?: boolean; clear?: boolean; hours?: boolean }

function nextWeekday(day: string, name: string, orSame: boolean) {
  const want = WEEKDAYS.indexOf(name.slice(0, 3).toLowerCase()), is = new Date(day).getUTCDay();
  return addDays(day, orSame ? (want - is + 7) % 7 : (want - is + 7) % 7 || 7);
}

/** Every date in one piece of text. `published` settles a year that isn't given. */
function mentionsIn(text: string, published: number): Mention[] {
  const thisYear = Number(halifaxDate(published).slice(0, 4)), earliest = dayOf(published - 120 * DAY);
  /** The first such day from four months before the notice was published: "Jan. 5" in a December notice is next year's. */
  const yearFor = (month: number, date: number) => {
    for (const y of [thisYear - 1, thisYear, thisYear + 1]) if (`${y}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}` >= earliest) return y;
    return thisYear + 1;
  };
  const found: Mention[] = [];
  const free = (from: number, to: number) => found.every(m => to <= m.from || from >= m.to);
  // "may" and "march" in small letters are words, not months
  const monthNo = (name: string) => (/^[A-Z]/.test(name) ? MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1 : 0);

  const add = (m: RegExpMatchArray, day: string | null, year: boolean, role?: "start") => {
    if (!day) return;
    const from = m.index!, to = from + m[0].length;
    const before = text.slice(Math.max(0, from - 80), from).split(SENTENCE_END).pop()!, after = text.slice(to, to + 90).split(SENTENCE_END)[0];
    let near = -1, said: Mention["role"] = "plain", clear = false, hours = false;
    for (const [r, cue] of ROLES) for (const c of before.matchAll(cue)) if (c.index + c[0].length >= near) {
      near = c.index + c[0].length; said = r; clear = r === "end" && /^\s*(until|till|ends|end|to|through|thru|[-–—])/i.test(c[0]);
    }
    if (/\bweek of\s+$/i.test(before)) day = addDays(day, 6);
    if (ONWARD.test(after)) said = "start";
    else if (said === "plain") {
      hours = WINDOW_AFTER.test(after);
      said = hours ? "end" : STARTS_AFTER.test(after) && !ENDS_AFTER.test(after) ? "start" : "plain";
    }
    found.push({ from, to, day, year, role: role ?? said, clear: clear && !role && said === "end", hours });
    const next = text.slice(to, to + 80), weekday = next.match(TO_WEEKDAY)?.[1];
    if (weekday) found.push({ from, to, day: nextWeekday(day, weekday, false), year, role: "end", exact: true, clear: true });
    else if (TO_NEXT_DAY.test(next)) found.push({ from, to, day: addDays(day, 1), year, role: "end", exact: true, clear: true });
  };

  for (const m of text.matchAll(ISO_DAY)) add(m, realDay(+m[1], +m[2], +m[3]), true);
  for (const m of text.matchAll(MONTH_DAY)) {
    const month = monthNo(m[1]);
    if (!month) continue;
    const year = m[4] ? +m[4] : yearFor(month, +m[2]);
    let last = realDay(year, month, +m[2]), ranged = false, broken = false;
    for (const more of m[3].matchAll(new RegExp(`(,|and|&|or|${TO})\\s*(?:and\\s+)?(\\d{1,2})`, "gi"))) {
      const day = realDay(year, month, +more[2]), isRange = new RegExp(`^${TO}$`, "i").test(more[1]);
      if (day && (!last || day >= last)) { last = day; ranged = isRange; broken = false; }
      else if (isRange) broken = true; // "Nov. 28 to 31": there is an end, but we can't read it
    }
    // The second half of a range is its end, whatever comes before the first half
    const at = found.length;
    add(m, last, !!m[4], broken ? "start" : undefined);
    if (ranged && !broken && found[at]) Object.assign(found[at], { role: "end", clear: true, hours: false });
  }
  for (const m of text.matchAll(DAY_MONTH)) {
    const month = monthNo(m[2]);
    if (month && free(m.index, m.index + m[0].length)) add(m, realDay(m[3] ? +m[3] : yearFor(month, +m[1]), month, +m[1]), !!m[3]);
  }
  for (const m of text.matchAll(MONTH_ONLY)) {
    const month = monthNo(m[1]);
    if (!month || !free(m.index, m.index + m[0].length)) continue;
    if (!m[2] && !/\b(until|till|through|to|of|late|early|mid|in|by)[\s-]+$/i.test(text.slice(Math.max(0, m.index - 20), m.index))) continue;
    add(m, lastOfMonth(m[2] ? +m[2] : yearFor(month, 28), month), !!m[2]);
  }
  for (const m of text.matchAll(SEASON)) {
    const s = m[1].toLowerCase(), y = +m[2];
    add(m, s === "spring" ? `${y}-06-30` : s === "summer" ? `${y}-09-30` : s === "winter" ? `${y + 1}-03-31` : `${y}-12-31`, true);
  }

  // A range across two months: the second date is the end, and never before the first
  found.sort((a, b) => a.from - b.from);
  for (let i = 1; i < found.length; i++) {
    const a = found[i - 1], b = found[i];
    if (a.from === b.from || b.from - a.to > 60 || !RANGE_BETWEEN.test(text.slice(a.to, b.from))) continue;
    b.role = "end"; b.clear = true; b.hours = false;
    if (!b.year) for (let y = 0; y < 3 && b.day < a.day; y++) b.day = realDay(+b.day.slice(0, 4) + 1, +b.day.slice(5, 7), +b.day.slice(8)) ?? addDays(b.day, 366);
  }
  return found;
}

/** The latest date in the texts, and how it's given. `begun` is the latest that isn't an end, which a duration counts from. */
function latestDate(parts: string[], published: number) {
  const all = parts.flatMap(t => mentionsIn(t, published)).filter(m => m.role !== "aside");
  if (!all.length) return null;
  const latest = (list: Mention[]) => list.reduce((d, m) => (m.day > d ? m.day : d), "");
  let day = latest(all);
  const last = all.filter(m => m.day === day), begun = latest(all.filter(m => m.role !== "end"));
  const until = parts.filter(t => !PART_REOPENS.test(t)).map(t => t.match(UNTIL_WEEKDAY)?.[1]).filter(w => w !== undefined).map(w => nextWeekday(day, w, true)).sort().pop();
  // A one-day event's date and hours, when no later day is listed
  const event = parts.some(t => TIME_FACT.test(t)) && parts.some(t => DATE_FACT.test(t) && mentionsIn(t, published).some(m => m.day === day && m.role === "plain"));
  const end = !!until || event || last.some(m => m.role === "end");
  /** An end that's about the whole notice, and not only the hours of one day in it. */
  const firm = !!until || last.some(m => m.role === "end" && !m.hours);
  const dayWithHours = event || last.some(m => m.role === "end" && m.hours);
  const clear = !!until || last.some(m => m.clear) || (dayWithHours &&!parts.some(t => UNTIL_WORK.test(t) || UNPLANNED.test(t)));
  // A date given as a start stays one, even if it's also listed plainly, until something says it's the end
  const start = !end && last.some(m => m.role === "start");
  if (until) day = until;
  // "9 p.m. to 5 a.m." runs into the morning after the last date
  else if (!start && !last.some(m => m.exact) && parts.some(t => OVERNIGHT.test(t))) day = addDays(day, 1);
  return { day, start, end, firm, clear, begun };
}

/** The latest date the texts list, as it stands, and whether it's when something starts. Null when there is none. */
export function lastListed(texts: string[], published: number): { day: string; start: boolean } | null {
  const d = latestDate(texts.map(tidy), published);
  return d && { day: d.day, start: d.start };
}

/** When it's over, by the texts. `published` is when the notice's source was published, in ms. */
export function listedDates(texts: string[], published: number): ListedDates {
  if (texts.reduce((n, t) => n + squash(t).length, 0) > TOO_LONG) return { says: "no end" };
  const parts = texts.map(tidy), said = (r: RegExp) => parts.some(t => r.test(t));
  if (NO_END.some(said)) return { says: "no end" };
  const d = latestDate(parts, published);
  if ((!d?.clear && said(UNTIL_OPEN)) || (!d?.firm && NO_LENGTH.some(said)) || (!d?.end && said(DELAYED))) return { says: "no end" };
  const days = Math.max(0, ...parts.map(durationDays)), from = d ? d.begun : halifaxDate(published);
  if (days && from) {
    const over = addDays(from, days);
    return { says: "end", day: d && d.day > over ? d.day : over };
  }
  if (!d) return { says: "nothing" };
  // The day a road washed out is when it closed, not when it opens
  return d.start || (!d.firm && said(UNPLANNED)) ? { says: "no end" } : { says: "end", day: d.day };
}
