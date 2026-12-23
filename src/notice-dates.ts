// The last date a notice's own words give, as a Halifax day. Most notices carry their dates only in the text ("Dec. 16 to
// 18, 9 a.m. to 4 p.m."), so src/notice-retire.ts reads them here to know when one is past. When the words could be read
// two ways, the later day wins, or no end is claimed at all: a notice kept too long does less harm than one dropped early.
// Days are "YYYY-MM-DD" strings, which compare in order and never meet a time zone or a clock change.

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

/** What the words say: the last day listed, no end in sight (only a start, or "until further notice"), or no date at all.
 *  With no end in sight, `last` is still the latest day listed, if there is one, and whether it's when something starts. */
export type ListedDates = { says: "end"; day: string } | { says: "no end"; last?: { day: string; start: boolean } } | { says: "nothing" };

const MONTH = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\b";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAY = "(Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Sat(?:ur)?|Sun)(?:day)?\\b";
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const TIME = "(?:\\d{1,2}(?::\\d\\d)?\\s*(?:[ap]m\\b)?|noon|midnight)";
const TO = "(?:to|until|till|through|thru|-|–|—)";
// A number after a date is another day of that month, unless it's a time: "Dec. 5, 9 to 11 a.m."
const NOT_TIME = "(?![\\d%]|[:.]\\d|\\s*(?:(?:to|and|or|until|-|–|—)\\s*\\d{1,2}(?::\\d\\d)?\\s*)?(?:[ap]m|noon|midnight)\\b)";
const MORE_DAYS = `(?:\\s*(?:,|and|&|or|${TO})\\s*(?:and\\s+)?\\d{1,2}(?:st|nd|rd|th)?${NOT_TIME})*`;

const MONTH_DAY = new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])(${MORE_DAYS})(?:,?\\s+(20\\d\\d)\\b)?`, "gi");
const DAY_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}(?!\\s+\\d{1,2}(?!\\d))(?:,?\\s+(20\\d\\d)\\b)?`, "gi");
const ISO_DAY = /\b(20\d\d)-(\d\d)-(\d\d)(?!\d)/g;
const MONTH_ONLY = new RegExp(`\\b${MONTH}(?!\\s+\\d{1,2}(?!\\d))(?:,?\\s+(20\\d\\d)\\b)?`, "gi");
const SEASON = /\b(spring|summer|fall|autumn|winter)\s+(?:of\s+)?(20\d\d)\b/gi;

const NO_END = /\b(until further notice|indefinite(ly)?|no (firm |set |confirmed )?end date|end date (is|has) (not|yet)\b|(until|through) (the )?(early |late |mid-?)?(spring|summer|fall|autumn|winter)\b(?! (of )?20\d\d))/i;

// The nearest of these before a date says what the date is. The ones ending in a date's lead-in must sit right beside it
const LEAD = `\\s+(?:about\\s+|approximately\\s+)?(?:${TIME}\\s*,?\\s*)?(?:on\\s+)?(?:the\\s+)?(?:week\\s+of\\s+)?(?:${WEEKDAY},?\\s*)?$`;
const ROLES: [role: "start" | "end" | "aside", cue: RegExp][] = [
  ["start", /\b(start(s|ed|ing)?|begin(s|ning)?|began|begun|commenc\w*|effective|opens|opened|opening|(will|to) open|closes|closing|(will|to) close(?! to)|launch\w*|resum\w*)\b/gi],
  ["start", new RegExp(`\\b(from|after)${LEAD}`, "gi")],
  ["end", /\b(until|till|ends|ended|ending|(will|to) end|end( date)?\s*:|finish\w*|complet\w*|reopen\w*|lift\w*|extend\w*|deadline|expir\w*|last day|conclud\w*|no later than)/gi],
  ["end", new RegExp(`(?:\\b(?:to|through|thru)|\\s[-–—])${LEAD}`, "gi")],
  // When something was said or happened, not when it's on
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

/** Drops the full stops that don't end a sentence, so "Nov. 30" and "9 p.m. Thursday" stay in one piece. */
const tidy = (s: string) => s.replace(/\b([ap])\.\s?m\b\.?/gi, "$1m").replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|Mon|Tues?|Wed|Thurs?|Fri|Sat|Sun|St|Rd|Dr|Ave|Blvd|Hwy|No)\./g, "$1");
const SENTENCE_END = /[.!?;]\s|\n/;

interface Mention { from: number; to: number; day: string; year: boolean; role: "start" | "end" | "plain" | "aside"; exact?: boolean }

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
    let near = -1, said: Mention["role"] = "plain";
    for (const [r, cue] of ROLES) for (const c of before.matchAll(cue)) if (c.index >= near) { near = c.index; said = r; }
    if (/\bweek of\s+$/i.test(before)) day = addDays(day, 6);
    if (ONWARD.test(after)) said = "start";
    else if (said === "plain") said = WINDOW_AFTER.test(after) ? "end" : STARTS_AFTER.test(after) && !ENDS_AFTER.test(after) ? "start" : "plain";
    found.push({ from, to, day, year, role: role ?? said });
    const weekday = text.slice(to).match(TO_WEEKDAY)?.[1];
    if (weekday) found.push({ from, to, day: nextWeekday(day, weekday, false), year, role: "end", exact: true });
    else if (TO_NEXT_DAY.test(text.slice(to))) found.push({ from, to, day: addDays(day, 1), year, role: "end", exact: true });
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
    if (ranged && !broken && found[at]) found[at].role = "end";
  }
  for (const m of text.matchAll(DAY_MONTH)) {
    const month = monthNo(m[2]);
    if (month && free(m.index, m.index + m[0].length)) add(m, realDay(m[3] ? +m[3] : yearFor(month, +m[1]), month, +m[1]), !!m[3]);
  }
  for (const m of text.matchAll(MONTH_ONLY)) {
    const month = monthNo(m[1]);
    if (!month || !free(m.index, m.index + m[0].length)) continue;
    if (!m[2] && !/\b(until|till|through|to|of|late|early|mid|in|by)[\s-]+$/i.test(text.slice(0, m.index))) continue;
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
    if (a.from === b.from || !RANGE_BETWEEN.test(text.slice(a.to, b.from))) continue;
    b.role = "end";
    if (!b.year) for (let y = 0; y < 3 && b.day < a.day; y++) b.day = realDay(+b.day.slice(0, 4) + 1, +b.day.slice(5, 7), +b.day.slice(8)) ?? addDays(b.day, 366);
  }
  return found;
}

/** The last day any of the texts lists. `published` is when the notice's source was published, in ms. */
export function listedDates(texts: string[], published: number): ListedDates {
  const parts = texts.map(tidy);
  const openEnded = parts.some(t => NO_END.test(t));
  const all = parts.flatMap(t => mentionsIn(t, published)).filter(m => m.role !== "aside");
  if (!all.length) return openEnded ? { says: "no end" } : { says: "nothing" };
  let day = all.reduce((d, m) => (m.day > d ? m.day : d), "");
  const last = all.filter(m => m.day === day);
  const until = parts.map(t => t.match(UNTIL_WEEKDAY)?.[1]).filter(w => w !== undefined).map(w => nextWeekday(day, w, true)).sort().pop();
  // A date given as a start stays one, even if it's also listed plainly, until something says it's the end
  if (!until && last.some(m => m.role === "start") && !last.some(m => m.role === "end")) return { says: "no end", last: { day, start: true } };
  if (until) day = until;
  // "9 p.m. to 5 a.m." runs into the morning after the last date
  else if (!last.some(m => m.exact) && parts.some(t => OVERNIGHT.test(t))) day = addDays(day, 1);
  return openEnded ? { says: "no end", last: { day, start: false } } : { says: "end", day };
}
