// What a notice's words say about danger, and about being over. Both lean the same way: when it isn't clear, there is danger
// and it isn't over. So an ending has to match a known phrase from end to end. "One lane reopened", "Vehicle located" and
// "Lifted for some" each contain an ending word, and none of them says the thing itself has ended.

// ---------- labels that say it's over ----------

const HAS_BEEN = "(?:(?:is|are|was|were|has|have|been|now|all|fully|both)\\s+)*";
/** "early", "safely", "Dec. 10", "at 3 p.m. on Friday": when or how, but never which part. */
const WHEN = "(?:,?\\s+(?:early|safely|today|tonight|yesterday|this (?:morning|afternoon|evening)|as of|on|at|noon|midnight|[a-z]{3,6}day|(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*\\.?\\s+\\d{1,2}(?:,?\\s+20\\d\\d)?|\\d{1,2}(?::\\d\\d)?\\s*[ap]\\.?m\\.?))*\\.?";
const NAMED = "(?:boil(?:[- ]water)?|water[- ]quality|do[- ]not[- ](?:drink|consume|use)|evacuation|shelter[- ]in[- ]place|emergency|mandatory|precautionary)";
const THING = `(?:the\\s+)?(?:(?:${NAMED}|overnight|winter|parking|weather|traffic|road|street|lane|power|water)\\s+)*(?:advisory|advisories|order|warning|watch|statement|alert|ban|notice|closure|detour|outage|event|incident|road|street|bridge|highway|trail|power|water|service|work|repairs?|construction)\\s+`;
const DANGER_THING = `(?:the\\s+)?(?:${NAMED}\\s+)*(?:advisory|order|warning|alert|notice|evacuation|shelter[- ]in[- ]place|emergency)\\s+`;
const PEOPLE = "person|man|woman|boy|girl|teen(?:ager)?|youth|child|senior|hiker|swimmer|boater|kayaker|fisherman";
const FOUND = "(?:located|found)(?:\\s+(?:and\\s+)?(?:safe(?:\\s+and\\s+(?:sound|well))?|unharmed|alive))?";

/** Every part of the label ("Final update: advisory lifted") is one of these phrases, whole. */
const whole = (label: string, phrase: RegExp) => {
  const parts = label.trim().split(/\s*[:;]\s*|\s+[-–—]\s+/);
  return parts.every(p => phrase.test(p));
};
const ENDED = new RegExp(`^(?:(?:${THING})?${HAS_BEEN}(?:lifted|resolved|reopened|cancell?ed|ended|over|restored|completed?|finished)|final update|(?:(?:missing\\s+)?(?:${PEOPLE})\\s+)?${HAS_BEEN}${FOUND})${WHEN}$`, "i");
const DANGER_ENDED = new RegExp(`^(?:(?:${DANGER_THING})?${HAS_BEEN}(?:lifted|resolved|cancell?ed|ended|over)|final update)${WHEN}$`, "i");
const PERSON_LOCATED = new RegExp(`^(?:final update|resolved|${HAS_BEEN}${FOUND})${WHEN}$`, "i"), NAMED_LOCATED = new RegExp(`^(?:missing\\s+)?(?:${PEOPLE})\\s+${HAS_BEEN}${FOUND}${WHEN}$`, "i");

/** Whether a label says the whole thing ended. */
export const saysEnded = (label: string) => whole(label, ENDED);
/** The same for an emergency: only its own order or advisory ending counts. A road reopening, water coming back, a leak
 *  being located or an evacuation being completed doesn't make it safe. */
export const dangerEnded = (label: string) => whole(label, DANGER_ENDED);

const MORE_THAN_ONE = /\b(two|three|four|five|six|\d+ (people|men|women|boys|girls|teens|youths|children|hikers|boaters)|both|pair|couple|people|men|women|boys|girls|teens|youths|children|brothers|sisters|siblings|family|boaters|hikers|swimmers|kayakers|and (?:an? )?(?:\w+ )?(?:man|woman|boy|girl|child|son|daughter|teen\w*))\b/i;
// Place names and ages may come between: "Missing Dartmouth man located", "Missing 15-year-old girl found safe"
const LEAD_IN = "^(?:(?:UPDATE|Update|Final update|Police|RCMP|Halifax (?:Regional )?Police|Halifax police)\\s*[:–—-]\\s*)*(?:The\\s+|A\\s+)?", BETWEEN = "(?:(?:[A-Z][\\w'’.-]*|\\d{1,3}[- ]year[- ]old|elderly|young|teenage)\\s+){0,4}";
const HEADLINE_LOCATED = [
  new RegExp(`${LEAD_IN}[Mm]issing\\s+${BETWEEN}(?:${PEOPLE})\\s+${HAS_BEEN}${FOUND}\\.?$`),
  new RegExp(`${LEAD_IN}(?:(?:Halifax (?:Regional )?)?[Pp]olice|RCMP)\\s+(?:have\\s+)?(?:locate[ds]?|find|found)\\s+(?:a\\s+|the\\s+)?missing\\s+${BETWEEN}(?:${PEOPLE})(?:\\s+(?:safe|unharmed|alive))?\\.?$`),
  new RegExp(`^[A-Z][\\w'’.-]+(?:\\s+[A-Z][\\w'’.-]+){1,3},\\s+\\d{1,3},?\\s+${HAS_BEEN}${FOUND}\\.?$`),
];
/** Whether a missing-person notice says that the person it's about was located. Anything else located (a vehicle, a kayak,
 *  one of two people), or a search that "ended", doesn't say so. `text` is the rest of the notice, which may go on to say
 *  that someone else is still missing. */
export function personLocated(label: string, headline: string, text: string): boolean {
  if (whole(label, PERSON_LOCATED)) return true;
  if (MORE_THAN_ONE.test(headline) || STILL_MISSING.test(text)) return false;
  return whole(label, NAMED_LOCATED) || HEADLINE_LOCATED.some(h => h.test(headline.trim()));
}
const STILL_MISSING = /\b(still|remains?|other|another|second)\b[^.!?]{0,40}\b(missing|unaccounted)\b|\b(still|continu\w*)\b[^.!?]{0,20}\b(search\w*|look\w*)\b|\bsearch (continues|is continuing)\b/i;

// ---------- danger ----------

const ADVICE = "boil(?:ed|ing)?\\b(?! ?over)|(?:do[- ]not|don['’]t)[- ](?:drink|consume)\\b|avoid (?:drinking|consuming)|(?:use|drink) (?:only )?bottled water|(?:do[- ]not|don['’]t)[- ]use[- ](?:the |your |any |tap |this )*(?:water|order|advisory|notice)|(?:un|not )safe to (?:drink|consume)|(?<!hydro[- ]?)evacuat\\w*|shelter(?:ing)?[- ]in[- ]place|state of (?:local )?emergency|contaminat\\w* (?:drinking )?water|water\\b[^.!?;]{0,30}\\bcontaminat\\w*";
/** Danger wherever it's said: the instructions in `actions` may be the only place an advisory shows. */
const ANYWHERE = new RegExp(`\\b(?:${ADVICE}|water[- ]quality (?:advisor|notice|warning|alert|order|issue|concern|incident|problem)\\w*)`, "gi");
/** Danger when it's what the notice is about. */
const ON_TOP = new RegExp(`\\b(?:${ADVICE}|water[- ]quality|contaminat\\w*|do[- ]not[- ]use\\b)`, "gi");
const CITY_TOP = /\b(wildfires?|(house|structure|brush|forest|apartment|building|warehouse|vehicle)[- ]fires?|hazmat|gas leak|explosions?|chemical (spill|leak)|lockdown|tsunami)\b/gi;
// "No boil-water advisory is in effect", "you do not need to boil water", "water quality is not affected". Only these plain
// forms count as a no, and never beside a "but": that sentence may go on to say where the advisory is
const NO_BEFORE = /\b(?:no|not|isn['’]t|aren['’]t|don['’]t|won['’]t|doesn['’]t)\s+(?:(?:an?|the|any|under|on|part|of|currently|need|needed|needs|required|necessary|have|to|affect|impact|change|related|been|issued)\s+)*$/i;
const NO_AFTER = /^(?:[- ](?:water|quality|advisory|advisories|notice|order))*\s+(?:is|are|was|were|will|has|have|does)(?:\s+not|n['’]t)\s+(?:be\s+|been\s+)?(?:in effect|in place|affected|impacted|required|needed|necessary|issued|expected)\b/i;
const BUT = /\b(but|except|other than|outside|however|although|while)\b/i;
const mentions = (text: string, danger: RegExp) => text.split(/[.!?;]\s|\n/).some(s => [...s.matchAll(danger)].some(m =>
  BUT.test(s) || !(NO_BEFORE.test(s.slice(0, m.index)) || NO_AFTER.test(s.slice(m.index + m[0].length)))));

/** Whether a notice warns of danger to people: boil-water and other water advisories, evacuations, sheltering in place and,
 *  outside Halifax Water's notices, fires, gas leaks and the like. */
export const warnsOfDanger = (top: string[], rest: string[], water: boolean) =>
  top.some(t => mentions(t, ON_TOP) || (!water && mentions(t, CITY_TOP))) || rest.some(t => mentions(t, ANYWHERE) || (water && mentions(t, /\bcontaminat\w*/gi)));
