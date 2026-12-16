// A story's card: the 1200x630 picture other sites show beside its share link. Laid out as SVG and drawn to PNG by resvg
// (WebAssembly) with the site's own fonts. share.ts serves it.
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm";
import inter from "@fontsource/inter/files/inter-latin-600-normal.woff2";
import interExt from "@fontsource/inter/files/inter-latin-ext-600-normal.woff2";
import interTight from "@fontsource/inter-tight/files/inter-tight-latin-700-normal.woff2";
import interTightExt from "@fontsource/inter-tight/files/inter-tight-latin-ext-700-normal.woff2";
import mono from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2";
import monoExt from "@fontsource/jetbrains-mono/files/jetbrains-mono-latin-ext-400-normal.woff2";
import { LOGO } from "./share-card-logo";
import { WIDTHS } from "./share-card-widths";

export interface CardStory { section: string; headline: string; source_url: string; published_at: string }

export const CARD_WIDTH = 1200, CARD_HEIGHT = 630;
/** Part of the cache key: raise it when the card's look changes, so cards already drawn are drawn again. */
export const CARD_DESIGN = 1;

const MARGIN = 64, TEXT_WIDTH = CARD_WIDTH - 2 * MARGIN;

/** Text safe in HTML and SVG, in an element or a quoted attribute. */
export const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/** Accents joined to their letters, and without the characters XML can't hold even escaped, which would stop the drawing. */
const clean = (s: string) => s.normalize("NFC").replace(/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, "").trim();

// ---------- the headline ----------

const SIZES = [80, 72, 64, 56], SMALLEST = 56, LEADING = 1.12, MAX_HEIGHT = 300, MAX_LINES = 4;
const LETTER_SPACING = -0.025; // em
const UNKNOWN_WIDTH = 650;

/** About how wide a headline is in px. Kerning is left out: it moves a line by a few px, well inside the margin. */
export const headlineWidth = (s: string, size: number) =>
  [...s].reduce((n, c) => n + ((WIDTHS.get(c.codePointAt(0)!) ?? UNKNOWN_WIDTH) / 1000 + LETTER_SPACING) * size, 0);

function wrap(words: string[], size: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const longer = line ? `${line} ${word}` : word;
    if (line && headlineWidth(longer, size) > TEXT_WIDTH) { lines.push(line); line = word; } else line = longer;
  }
  return [...lines, line];
}

/** A word in pieces no wider than `max`. Most words are one piece. */
function pieces(word: string, size: number, max = TEXT_WIDTH): string[] {
  const out: string[] = [];
  let piece = "";
  for (const c of word) {
    if (piece && headlineWidth(piece + c, size) > max) { out.push(piece); piece = c; } else piece += c;
  }
  return [...out, piece];
}

/** The line with "…" at its end, in place of its last word, or of the end of its only word. */
function cut(line: string, size: number): string {
  const shorter = line.replace(/\s+\S*$/, "");
  return `${shorter !== line ? shorter : pieces(line, size, TEXT_WIDTH - headlineWidth("…", size))[0]}…`;
}

/** The headline at the largest size that fits whole. At the smallest, a word too long for a line is split, and text past
 *  the fourth line is cut. */
export function fitHeadline(headline: string): { size: number; lines: string[] } {
  const words = clean(headline).split(/\s+/);
  for (const size of SIZES) {
    const lines = wrap(words, size);
    if (lines.length * size * LEADING <= MAX_HEIGHT && words.every(w => headlineWidth(w, size) <= TEXT_WIDTH)) return { size, lines };
  }
  const lines = wrap(words.flatMap(w => pieces(w, SMALLEST)), SMALLEST);
  if (lines.length > MAX_LINES) lines.splice(MAX_LINES - 1, Infinity, cut(lines[MAX_LINES - 1], SMALLEST));
  return { size: SMALLEST, lines };
}

// ---------- the line above it and the line at the bottom ----------

// Capitals in Inter 600 at 24px, about 28px each at the widest
const MAX_SECTION = 38;
// JetBrains Mono at 20px is 12px a character, so 74 end 952px across. "talkhalifax.ca" starts at 993px.
const MAX_SOURCE_LINE = 74;

function sectionLabel(section: string): string {
  const chars = [...clean(section).toUpperCase()];
  return chars.length > MAX_SECTION ? `${chars.slice(0, MAX_SECTION - 1).join("").trimEnd()}…` : chars.join("");
}

// Who a story's source is, by the site it's on: the same sites as SOURCES in public/views/article.js, with full names
const SOURCES: [RegExp, string][] = [
  [/(^|\.)halifaxwater\.ca$/, "Halifax Water"],
  [/(^|\.)halifax\.ca$/, "Halifax Regional Municipality"],
  [/(^|\.)rcmp\.ca$/, "RCMP"],
  [/(^|\.)novascotia\.ca$/, "Province of Nova Scotia"],
  [/(^|\.)weather\.gc\.ca$/, "Environment Canada"],
  [/(^|\.)nspower\.ca$/, "Nova Scotia Power"],
];

function sourceName(sourceUrl: string): string {
  let host = "";
  try { host = new URL(sourceUrl).hostname.replace(/^www\./, ""); } catch { /* not an address: no name */ }
  return SOURCES.find(([site]) => site.test(host))?.[1] ?? host;
}

// Newsroom style: "Nov. 29, 2026", in Halifax time
const MONTHS = ["Jan.", "Feb.", "March", "April", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];
const halifaxDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Halifax", year: "numeric", month: "numeric", day: "numeric" });

export function cardDate(publishedAt: string): string {
  const at = Date.parse(publishedAt);
  if (Number.isNaN(at)) return "";
  const p = Object.fromEntries(halifaxDay.formatToParts(at).map(x => [x.type, x.value]));
  return `${MONTHS[Number(p.month) - 1]} ${Number(p.day)}, ${p.year}`;
}

/** "Source: <name> · <date>". A host too long for the line loses its start, because its end says whose site it is. */
export function sourceLine(sourceUrl: string, publishedAt: string): string {
  const date = cardDate(publishedAt), name = sourceName(sourceUrl);
  if (!name) return date;
  const start = "Source: ", end = date && ` · ${date}`, room = MAX_SOURCE_LINE - start.length - end.length;
  return start + (name.length > room ? `…${name.slice(1 - room)}` : name) + end;
}

// ---------- the card ----------

export function cardSvg(story: CardStory): string {
  const { size, lines } = fitHeadline(story.headline);
  const headline = lines.map((line, i) =>
    `<text x="${MARGIN}" y="${214 + size + i * size * LEADING}" font-family="Inter Tight" font-size="${size}" font-weight="700" fill="#121417" letter-spacing="${size * LETTER_SPACING}">${esc(line)}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">`
    + `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="#f5f6f7"/>${LOGO}`
    + `<text x="${MARGIN}" y="206" font-family="Inter" font-size="24" font-weight="600" fill="#121417" letter-spacing="2.4">${esc(sectionLabel(story.section))}</text>`
    + headline.join("")
    + `<text x="${MARGIN}" y="574" font-family="JetBrains Mono" font-size="20" fill="#5b6168">${esc(sourceLine(story.source_url, story.published_at))}</text>`
    + `<text x="${CARD_WIDTH - MARGIN}" y="574" text-anchor="end" font-family="Inter" font-weight="600" font-size="22" fill="#121417">talkhalifax.ca</text></svg>`;
}

/** Runs `start` on the first call and shares it with later ones. If it fails, the next call tries again. */
export function startOnce(start: () => Promise<void>): () => Promise<void> {
  let started: Promise<void> | undefined;
  return () => started ??= start().catch(e => { started = undefined; throw e; });
}
// On the first card, never when the Worker starts
const startResvg = startOnce(() => initWasm(resvgWasm));

const fontBuffers = [interTight, interTightExt, inter, interExt, mono, monoExt].map(b => new Uint8Array(b));
/** How resvg is set up for a card: these fonts and no others. */
export const RESVG_OPTIONS = { font: { fontBuffers, defaultFontFamily: "Inter" } };

/** The story's card as a PNG. resvg's memory isn't garbage collected, so it's freed whatever happens. */
export async function drawCard(story: CardStory): Promise<Uint8Array> {
  await startResvg();
  const svg = new Resvg(cardSvg(story), RESVG_OPTIONS);
  try {
    const image = svg.render();
    try { return image.asPng(); } finally { image.free(); }
  } finally { svg.free(); }
}
