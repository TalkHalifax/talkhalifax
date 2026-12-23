// What a notice's words say about danger, and about being over. Both lean the same way: when it isn't clear, there is danger
// and it isn't over. So an ending has to match a known phrase from end to end ("One lane reopened", "Vehicle located" and
// "Lifted for some" each contain an ending word, and none says the thing itself has ended), and so does a denial of danger.
//
// These run on whatever a notice holds, so no pattern may read the same words two ways inside a repeat: that takes time
// that doubles with every word. Keep the alternatives in WHEN, THING and DENIAL distinct.

/** Runs of spaces as one, and of line breaks as one, so no pattern has to walk a long gap. */
export const squash = (s: string) => s.replace(/\s+/g, gap => (gap.includes("\n") ? "\n" : " "));

// ---------- labels that say it's over ----------

const HAS_BEEN = "(?:(?:is|are|was|were|has|have|been|now|all|fully|both) )*";
const WEEKDAYS = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const MONTHS = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
/** "early", "safely", "Dec. 10", "at 3 p.m. on Friday": when or how, but never which part. */
const WHEN = `(?:,? (?:early|safely|today|tonight|yesterday|this (?:morning|afternoon|evening)|as of|on|at|noon|midnight|${WEEKDAYS}|${MONTHS}\\.? \\d{1,2}(?:,? 20\\d\\d)?|\\d{1,2}(?::\\d\\d)? ?[ap]\\.?m\\.?)(?![\\w]))*\\.?`;
const NAMED = "(?:boil[- ]water|boil(?![- ]water)|water[- ]quality|do[- ]not[- ](?:drink|consume|use)|evacuation|shelter[- ]in[- ]place|emergency|mandatory|precautionary)";
const THING = `(?:the )?(?:(?:${NAMED}|overnight|winter|parking|weather|traffic|road|street|lane|power|water(?![- ]quality)) )*(?:advisory|advisories|order|warning|watch|statement|alert|ban|notice|closure|detour|outage|event|incident|road|street|bridge|highway|trail|power|water|service|work|repairs?|construction) `;
const DANGER_THING = `(?:the )?(?:${NAMED} )*(?:advisory|order|warning|alert|notice|evacuation|shelter[- ]in[- ]place|emergency) `;
const PEOPLE = "(?:person|man|woman|boy|girl|teen(?:ager)?|youth|child|senior|hiker|swimmer|boater|kayaker|fisherman)";
const FOUND = "(?:located|found)(?: (?:and )?(?:safe(?: and (?:sound|well))?|unharmed|alive))?";

/** Longer than any label we'd write. One this long is never taken as an ending. */
const MAX_LABEL = 120;
/** Every part of the label ("Final update: advisory lifted") is one of these phrases, whole. */
const whole = (label: string, phrase: RegExp) =>
  label.length <= MAX_LABEL && squash(label).trim().split(/ ?[:;] ?| [-–—] /).every(p => phrase.test(p));
const ENDED = new RegExp(`^(?:(?:${THING})?${HAS_BEEN}(?:lifted|resolved|reopened|cancell?ed|ended|over|restored|completed?|finished)|final update|(?:(?:missing )?${PEOPLE} )?${HAS_BEEN}${FOUND})${WHEN}$`, "i");
const DANGER_ENDED = new RegExp(`^(?:(?:${DANGER_THING})?${HAS_BEEN}(?:lifted|resolved|cancell?ed|ended|over)|final update)${WHEN}$`, "i");
const CASE_CLOSED = new RegExp(`^(?:final update|resolved|(?:both|all) ${HAS_BEEN}${FOUND})${WHEN}$`, "i");
const ONE_LOCATED = new RegExp(`^(?:(?:missing )?${PEOPLE} )?${HAS_BEEN}${FOUND}${WHEN}$`, "i");

/** Whether a label says the whole thing ended. */
export const saysEnded = (label: string) => whole(label, ENDED);
/** The same for an emergency: only its own order or advisory ending counts. A road reopening, water coming back, a leak
 *  being located or an evacuation being completed doesn't make it safe. */
export const dangerEnded = (label: string) => whole(label, DANGER_ENDED);

const SEVERAL = "(?:people|men|women|boys|girls|teens|teenagers|youths|children|kids|seniors|hikers|swimmers|boaters|kayakers)";
const MORE_THAN_ONE = new RegExp(`\\b(?:men|women|boys|girls|teens|teenagers|youths|children|hikers|swimmers|boaters|kayakers|both|pair|couple|brothers|sisters|siblings|family of|(?:two|three|four|five|six|several|\\d{1,2}) (?:[\\w-]+ ){0,2}(?:${SEVERAL}|missing)|and (?:an? |his |her |their )?(?:[\\w-]+ )?(?:man|woman|boy|girl|child|son|daughter|teen(?:ager)?))\\b`, "i");
const STILL_MISSING = /\b(still|remains?|other|another|second)\b[^.!?]{0,40}\b(missing|unaccounted)\b|\b(still|continu\w*)\b[^.!?]{0,20}\b(search\w*|look\w*)\b|\bsearch (continues|is continuing)\b|(\bnot|n['’]t)\b[^.!?]{0,20}\b(found|located)\b/i;
// Place names and ages may come between: "Missing Dartmouth man located", "Missing 15-year-old girl found safe"
const LEAD_IN = "^(?:(?:UPDATE|Update|Final update|Police|RCMP|Halifax (?:Regional )?Police|Halifax police) ?[:–—-] ?)*(?:The |A )?", BETWEEN = "(?:(?:[A-Z][\\w'’.-]*|\\d{1,3}[- ]year[- ]old|elderly|young|teenage) ){0,4}";
const HEADLINE_LOCATED = [
  new RegExp(`${LEAD_IN}[Mm]issing ${BETWEEN}${PEOPLE} ${HAS_BEEN}${FOUND}\\.?$`),
  new RegExp(`${LEAD_IN}(?:(?:Halifax (?:Regional )?)?[Pp]olice|RCMP) (?:have )?(?:locate[ds]?|find|found) (?:a |the )?missing ${BETWEEN}${PEOPLE}(?: (?:safe|unharmed|alive))?\\.?$`),
  new RegExp(`^[A-Z][\\w'’.-]+(?: [A-Z][\\w'’.-]+){1,3}, \\d{1,3},? ${HAS_BEEN}${FOUND}\\.?$`),
];
/** Whether a missing-person notice says that whoever it's about was located. Anything else located (a vehicle, a kayak, one
 *  of two people), or a search that "ended", doesn't say so. `text` is the rest of the notice: its dek first, then what may
 *  go on to say that someone is still missing. */
export function personLocated(label: string, headline: string, text: string[]): boolean {
  if (whole(label, CASE_CLOSED)) return true;
  if (MORE_THAN_ONE.test(headline) || MORE_THAN_ONE.test(text[0] ?? "")) return false;
  if (whole(label, ONE_LOCATED)) return true;
  return !STILL_MISSING.test(label) && !text.some(t => STILL_MISSING.test(t)) && HEADLINE_LOCATED.some(h => h.test(headline.trim()));
}

// ---------- danger ----------

// Any mention at all: what the sentence says about it ("no change to", "not related to", "not expected to be lifted") isn't
// weighed, because that's where a misreading would hide an advisory
const DANGER = [
  "\\bboil(?:ed|ing|s)?\\b", "\\bwater[- ]quality\\b", "\\be\\.? ?coli\\b", "\\bcoliform", "\\b(?:not|non)[- ]?potable\\b", "\\bbottled water only\\b|\\bonly bottled water\\b|\\b(?:use|drink) bottled water\\b",
  // "do not drink", "told not to drink", "should not be consumed", "can't drink", "unsafe to drink", "avoid drinking"
  "(?:\\b(?:not|never|cannot|avoid\\w*|unsafe|unfit|refrain\\w*|stop)\\b|n['’]t\\b)[^.!?;]{0,30}\\b(?:drink|drinking|consum\\w*)\\b",
  // "do not use the water", "told not to use tap water", "the water should not be used", but not Water Street
  "(?:(?:\\bnot|n['’]t)[- ](?:to |be )?used?|\\bavoid using)[- ](?:the |your |any |tap |this )*(?:water(?! st)|order|advisory|notice)\\b", "\\bwater\\b(?! st)[^.!?;]{0,30}(?:\\bnot|n['’]t) (?:to )?be used\\b",
  "\\b(?<!hydro[- ]?)evacuat", "\\bshelter(?:ing)?[- ]in[- ]place\\b", "\\bstate of (?:local )?emergency\\b", "\\bcontaminat\\w* (?:drinking )?water\\b", "\\bwater\\b[^.!?;]{0,30}\\bcontaminat",
];
const ANYWHERE = new RegExp(DANGER.join("|"), "i"), ON_TOP = new RegExp([...DANGER, "\\bcontaminat", "\\bdo[- ]not[- ]use\\b"].join("|"), "i");
const CITY_TOP = /\b(wildfires?|(house|structure|brush|forest|apartment|building|warehouse|vehicle)[- ]fires?|hazmat|gas leak|explosions?|chemical (spill|leak)|lockdown|tsunami)\b/i;

// The one way out: a whole sentence that is one of these and nothing more. "No boil-water advisory is in effect" is. The
// same with "for Dartmouth" after it isn't, since Bedford's may be
const ADVISORY = "(?:boil[- ]water|do[- ]not[- ](?:drink|consume|use)|water[- ]quality|evacuation) (?:advisory|order|notice)", STANDS = "(?:in effect|in place|issued|needed|required|necessary)", ISNT = "(?: not|n['’]t)";
const DENIAL = `(?:${[
  `(?:there(?: is|['’]s) )?(?:currently )?no ${ADVISORY}(?: (?:is|was|has been))?(?: ${STANDS})?`,
  `this is${"(?: not|n['’]t)"} an? ${ADVISORY}`,
  `an? ${ADVISORY} (?:is|was|has)${ISNT} (?:been )?${STANDS}`,
  `(?:the )?water quality (?:is|was|has|will)${ISNT} (?:be |been )?(?:affected|impacted)`,
  "(?:there (?:is|will be) )?no (?:impact|effect|change)s? (?:on|to|in) (?:the )?water quality",
  `(?:this|the) (?:work|repairs?|shut-?off|maintenance) (?:will|does|do)${ISNT} (?:affect|impact|change) (?:the )?water quality`,
  `(?:you|customers|residents) do${ISNT} need to boil (?:your |their |the )?(?:tap )?water`,
  "boil[- ]water advisory: (?:no|none)(?: in effect| issued)?",
  "water quality: not affected",
].join("|")})(?: at this time| currently| for this (?:work|repair)| as a result(?: of (?:this|the) (?:work|repairs?))?| during (?:this|the) (?:work|repairs?))?`;
const DENIED = new RegExp(`^${DENIAL}(?:(?:,? and|[;,]) ${DENIAL}){0,3}[.!]?$`, "i");
/** The text without its complete denials. */
const undenied = (text: string) => squash(text).split(/(?<=[.!?]) |\n/).filter(s => s.length > 300 || !DENIED.test(s.trim())).join(" ");

/** Whether a notice warns of danger to people: boil-water and other water advisories, evacuations, sheltering in place and,
 *  outside Halifax Water's notices, fires, gas leaks and the like. */
export const warnsOfDanger = (top: string[], rest: string[], water: boolean) =>
  top.map(undenied).some(t => ON_TOP.test(t) || (!water && CITY_TOP.test(t))) || rest.map(undenied).some(t => ANYWHERE.test(t) || (water && /\bcontaminat/i.test(t)));
