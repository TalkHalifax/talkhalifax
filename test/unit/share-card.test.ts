import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Resvg } from "@resvg/resvg-wasm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Env } from "../../src/env";
import worker from "../../src/index";
import { CARD_DESIGN, cardSvg, CardStory, drawCard, esc, fitHeadline, headlineWidth, RESVG_OPTIONS, sourceLine, startOnce } from "../../src/routes/share-card";
import { WIDTHS } from "../../src/routes/share-card-widths";
import { env, makeStory } from "./helpers";

// Share links and story cards (job #142)
const ORIGIN = "https://talkhalifax.ca";

/** One request, with anything left for after the answer (saving a drawn card) finished too. */
async function get(path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const r = await worker.fetch!(new Request(ORIGIN + path, { redirect: "manual", ...init }) as never, env, ctx);
  await waitOnExecutionContext(ctx);
  return r;
}
const bytes = async (r: Response) => new Uint8Array(await r.arrayBuffer());
const setCols = (id: string, set: string) => env.DB.prepare(`UPDATE stories SET ${set} WHERE id = ?`).bind(id).run();

/** The size a PNG says it is, from its header. */
function pngSize(png: Uint8Array) {
  expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return [v.getUint32(16), v.getUint32(20)];
}

// In one pass, so an escaped "&lt;" comes back as "&lt;" and not "<"
const NAMED: Record<string, string> = { lt: "<", gt: ">", quot: '"', amp: "&" };
const unescape = (s: string) => s.replace(/&(?:#(\d+)|(lt|gt|quot|amp));/g, (_, n, name) => name ? NAMED[name] : String.fromCharCode(Number(n)));
const meta = (html: string, name: string) => {
  const all = [...html.matchAll(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)">`, "g"))];
  expect(all, name).toHaveLength(1);
  return unescape(all[0][1]);
};
const titleOf = (html: string) => unescape(html.match(/<title>([\s\S]*?)<\/title>/)![1]);

const card = (over: Partial<CardStory> = {}): CardStory =>
  ({ section: "City Hall", headline: "A headline", source_url: "https://www.halifax.ca/x", published_at: "2026-11-29T15:00:00Z", ...over });

// render and free are on the class resvg's own Resvg extends
const resvgProto = Object.getPrototypeOf(Resvg.prototype) as { render(): unknown; free(): void };

// resvg starts with the first card, and some tests below use it directly
beforeAll(async () => { await drawCard(card()); });
afterEach(() => { vi.restoreAllMocks(); });

const NASTY = `"><script>alert('x')</script> & &lt;b&gt; ]]> “quoted”`;

describe("GET /s/<id>", () => {
  it("is the app page with the story's title and preview tags", async () => {
    await makeStory("sh-a", { headline: "Council approves the budget", dek: "Sidewalks come first." }, { version: 3 });
    const r = await get("/s/sh-a");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/html");
    const html = await r.text();
    expect(titleOf(html)).toBe("Council approves the budget | TalkHalifax");
    expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/s/sh-a">`);
    const want = {
      description: "Sidewalks come first.", "og:type": "article", "og:site_name": "TalkHalifax", "og:url": `${ORIGIN}/s/sh-a`,
      "og:title": "Council approves the budget", "og:description": "Sidewalks come first.",
      "og:image": `${ORIGIN}/og/sh-a-v3.png`, "og:image:type": "image/png", "og:image:width": "1200", "og:image:height": "630",
      "og:image:alt": "Council approves the budget", "twitter:card": "summary_large_image",
    };
    for (const [name, content] of Object.entries(want)) expect(meta(html, name), name).toBe(content);
  });
  it("changes nothing else on the page", async () => {
    await makeStory("sh-a");
    const before = await (await get("/")).text(), html = await (await get("/s/sh-a")).text();
    const description = before.match(/<meta name="description"[^>]*>/)![0];
    expect(html).not.toBe(before);
    expect(html
      .replace(/<title>.*?<\/title>/, () => "<title>TalkHalifax</title>")
      .replace(/<link rel="canonical"[^>]*>/, () => `<link rel="canonical" href="${ORIGIN}/">`)
      .replace(/<meta name="description"[\s\S]*?<meta name="twitter:card"[^>]*>/, () => description)).toBe(before);
  });
  it("keeps the site's description for a story without a dek", async () => {
    await makeStory("sh-a", { dek: "" });
    const site = meta(await (await get("/")).text(), "description");
    const html = await (await get("/s/sh-a")).text();
    expect(site).not.toBe("");
    expect(meta(html, "description")).toBe(site);
    expect(meta(html, "og:description")).toBe(site);
  });
  it("serves settled articles and notices too", async () => {
    await makeStory("sh-settled", {}, { stage: "archived" });
    await makeStory("sh-notice", { kind: "notice" });
    await makeStory("sh-old-notice", { kind: "notice" }, { stage: "archived" });
    for (const id of ["sh-settled", "sh-notice", "sh-old-notice"]) expect((await get(`/s/${id}`)).status, id).toBe(200);
  });
  it("shows markup in a headline or dek as text", async () => {
    await makeStory("sh-a", { headline: NASTY, dek: NASTY });
    const html = await (await get("/s/sh-a")).text();
    expect(html).not.toContain("<script>alert");
    expect(titleOf(html)).toBe(`${NASTY} | TalkHalifax`);
    for (const name of ["description", "og:title", "og:description", "og:image:alt"]) expect(meta(html, name), name).toBe(NASTY);
  });
  it("never answers 304 for the plain page's ETag, or passes that ETag on", async () => {
    await makeStory("sh-a");
    const etag = (await get("/")).headers.get("etag");
    expect(etag).toBeTruthy();
    const r = await get("/s/sh-a", { headers: { "if-none-match": etag! } });
    expect(r.status).toBe(200);
    expect(r.headers.get("etag")).toBeNull();
    expect(titleOf(await r.text())).toBe("A headline | TalkHalifax");
  });
  it("answers HEAD like GET, without the page", async () => {
    await makeStory("sh-a");
    const r = await get("/s/sh-a", { method: "HEAD" });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/html");
    expect(await r.text()).toBe("");
  });
  it("keeps notices out of search engines, and only notices", async () => {
    await makeStory("sh-a");
    await makeStory("sh-settled", {}, { stage: "archived" });
    await makeStory("sh-notice", { kind: "notice" });
    await makeStory("sh-old-notice", { kind: "notice" }, { stage: "archived" });
    for (const method of ["GET", "HEAD"]) {
      for (const id of ["sh-notice", "sh-old-notice"]) expect((await get(`/s/${id}`, { method })).headers.get("x-robots-tag"), `${method} ${id}`).toBe("noindex");
      for (const id of ["sh-a", "sh-settled"]) expect((await get(`/s/${id}`, { method })).headers.get("x-robots-tag"), `${method} ${id}`).toBeNull();
    }
  });
});

describe("the old workers.dev address", () => {
  const OLD = "https://talkhalifax.alexwmmolloy.workers.dev";
  /** The test bindings, recording every query. */
  function watchedEnv() {
    const queries: string[] = [];
    const DB = { prepare: (sql: string) => { queries.push(sql); return env.DB.prepare(sql); } };
    return { env: { ...env, DB } as unknown as Env, queries };
  }
  const ask = (e: Env, url: string, init: RequestInit = {}) =>
    worker.fetch!(new Request(url, { redirect: "manual", ...init }) as never, e, createExecutionContext());

  it("sends share links and cards to the site, for scripts too, before any query or drawing", async () => {
    await makeStory("old-a");
    const render = vi.spyOn(resvgProto, "render");
    const w = watchedEnv();
    // No sec-fetch-mode, as a script asks; then as a picture on a page
    for (const headers of [{}, { "sec-fetch-mode": "no-cors" }] as Record<string, string>[]) for (const method of ["GET", "HEAD"])
      for (const host of [OLD, `${OLD}.`]) for (const path of ["/s/old-a", "/og/old-a-v1.png", "/og/old-a-v1.png?x=1", "/s/old-never"]) {
        const r = await ask(w.env, host + path, { method, headers });
        expect(r.status, `${method} ${host}${path}`).toBe(302);
        expect(r.headers.get("location"), `${method} ${host}${path}`).toBe(ORIGIN + path);
      }
    expect(w.queries).toEqual([]);
    expect(render).not.toHaveBeenCalled();
  });
  it("doesn't redirect anything else that isn't a page visit", async () => {
    const w = watchedEnv();
    for (const path of ["/", "/app.js", "/api/stories"]) expect((await ask(w.env, OLD + path)).status, path).toBe(200);
    expect(w.queries.length).toBeGreaterThan(0); // the feed's query was seen, so the test above would see one
    for (const path of ["/s/old-a", "/og/old-a-v1.png"]) expect((await ask(w.env, OLD + path, { method: "POST" })).status, path).not.toBe(302);
  });
});

describe("stories that aren't public", () => {
  const HIDDEN = ["sh-draft", "sh-gone", "sh-skip"];
  const seed = async () => {
    await makeStory("sh-draft", {}, { stage: "draft" });
    await makeStory("sh-gone", {}, { stage: "discarded" });
    await makeStory("sh-skip", { kind: "skip" });
  };
  const all = async (r: Response) => ({ status: r.status, headers: [...r.headers], body: await r.text() });
  it("go Home from /s/, exactly like an id that never existed", async () => {
    await seed();
    for (const method of ["GET", "HEAD"]) {
      const never = await all(await get("/s/sh-never", { method }));
      expect(never.status).toBe(302);
      expect(Object.fromEntries(never.headers).location).toBe(`${ORIGIN}/`);
      for (const id of HIDDEN) expect(await all(await get(`/s/${id}`, { method })), id).toEqual(never);
    }
  });
  it("have no card, at any version, exactly like an id that never existed", async () => {
    await seed();
    const never = await all(await get("/og/sh-never-v1.png"));
    expect(never.status).toBe(404);
    expect(never.body).toBe("Not found");
    for (const id of HIDDEN) for (const v of [1, 2]) expect(await all(await get(`/og/${id}-v${v}.png`)), `${id} v${v}`).toEqual(never);
  });
  it("include addresses that can't be a story's", async () => {
    for (const path of ["/s/", "/s/a%20b", "/s/a/b", `/s/${"a".repeat(201)}`]) expect((await get(path)).headers.get("location"), path).toBe(`${ORIGIN}/`);
    await makeStory("sh-a");
    for (const path of ["/og/", "/og/sh-a", "/og/sh-a.png", "/og/sh-a-v1.jpg", "/og/sh-a-v.png", "/og/design-1/og/sh-a-v1.png"]) expect((await get(path)).status, path).toBe(404);
  });
});

describe("GET /og/<id>-v<version>.png", () => {
  it("is a 1200x630 PNG, kept for an hour by others and a day by our own cache", async () => {
    await makeStory("og-size");
    const r = await get("/og/og-size-v1.png");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(pngSize(await bytes(r))).toEqual([1200, 630]);
    const kept = await caches.default.match(`${ORIGIN}/og/design-${CARD_DESIGN}/og/og-size-v1.png`);
    expect(kept?.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(pngSize(await bytes(kept!))).toEqual([1200, 630]);
  });
  it("sends any other version to the current one", async () => {
    await makeStory("og-ver", {}, { version: 3 });
    for (const v of ["1", "2", "4", "03", "99999999999999999999"]) {
      const r = await get(`/og/og-ver-v${v}.png`);
      expect(r.status, v).toBe(302);
      expect(r.headers.get("location"), v).toBe(`${ORIGIN}/og/og-ver-v3.png`);
      expect(r.headers.get("cache-control"), v).toBe("no-store");
    }
  });
  it("reads the version from the last -v in the address", async () => {
    await makeStory("og-snow-v2");
    expect((await get("/og/og-snow-v2-v1.png")).status).toBe(200);
    expect((await get("/og/og-snow-v2-v5.png")).headers.get("location")).toBe(`${ORIGIN}/og/og-snow-v2-v1.png`);
    expect((await get("/og/og-snow-v2.png")).status).toBe(404); // version 2 of "og-snow", which doesn't exist
  });
  it("draws a card once, whatever the query string, and again for a new version", async () => {
    await makeStory("og-once");
    const render = vi.spyOn(resvgProto, "render");
    const first = await bytes(await get("/og/og-once-v1.png"));
    expect(render).toHaveBeenCalledTimes(1);
    const again = await get("/og/og-once-v1.png?utm_source=x");
    expect(again.headers.get("content-type")).toBe("image/png");
    expect(again.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(await bytes(again)).toEqual(first);
    expect(render).toHaveBeenCalledTimes(1);
    await setCols("og-once", "version = 2, headline = 'Another headline'");
    const next = await bytes(await get("/og/og-once-v2.png"));
    expect(render).toHaveBeenCalledTimes(2);
    expect(next).not.toEqual(first);
  });
  it("stops serving a drawn card once its story is taken down", async () => {
    await makeStory("og-down");
    expect((await get("/og/og-down-v1.png")).status).toBe(200);
    await setCols("og-down", "stage = 'discarded'");
    expect((await get("/og/og-down-v1.png")).status).toBe(404);
  });
  it("never draws for HEAD", async () => {
    await makeStory("og-head");
    const render = vi.spyOn(resvgProto, "render");
    const r = await get("/og/og-head-v1.png", { method: "HEAD" });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.headers.get("cache-control")).toBe("public, max-age=3600");
    expect((await bytes(r)).length).toBe(0);
    expect(render).not.toHaveBeenCalled();
  });
  it("answers 500 when drawing fails, logs it, frees resvg's memory and keeps nothing", async () => {
    await makeStory("og-fail");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const free = vi.spyOn(resvgProto, "free");
    const imageFree = vi.fn();
    vi.spyOn(resvgProto, "render")
      .mockImplementationOnce(() => { throw new Error("no render"); })
      .mockImplementationOnce(() => ({ asPng() { throw new Error("no png"); }, free: imageFree }));
    for (const n of [1, 2]) {
      const r = await get("/og/og-fail-v1.png");
      expect(r.status).toBe(500);
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(logged).toHaveBeenCalledTimes(n);
      expect(free).toHaveBeenCalledTimes(n);
    }
    expect(imageFree).toHaveBeenCalledTimes(1);
    const r = await get("/og/og-fail-v1.png");
    expect(r.status).toBe(200);
    expect(pngSize(await bytes(r))).toEqual([1200, 630]);
  });
});

describe("other routes", () => {
  it("keep the security headers, which share pages, cards, redirects and 404s have too", async () => {
    await makeStory("sh-a");
    for (const path of ["/", "/s/sh-a", "/s/sh-never", "/og/sh-a-v1.png", "/og/sh-a-v2.png", "/og/sh-never-v1.png"]) {
      const r = await get(path);
      expect(r.headers.get("x-content-type-options"), path).toBe("nosniff");
      expect(r.headers.get("x-frame-options"), path).toBe("DENY");
      expect(r.headers.get("content-security-policy-report-only"), path).toContain("frame-ancestors 'none'");
    }
  });
  it("leave other methods and lookalike paths to the site's files, as before", async () => {
    await makeStory("sh-a");
    for (const [method, path] of [["POST", "/s/sh-a"], ["DELETE", "/og/sh-a-v1.png"], ["GET", "/s"], ["GET", "/og"], ["GET", "/share/sh-a"]]) {
      const files = await env.ASSETS.fetch(new Request(ORIGIN + path, { method, redirect: "manual" }));
      expect((await get(path, { method })).status, `${method} ${path}`).toBe(files.status);
    }
  });
});

describe("startOnce", () => {
  it("starts on the first call, once, and shares it", async () => {
    const start = vi.fn(async () => {});
    const ready = startOnce(start);
    expect(start).not.toHaveBeenCalled();
    await Promise.all([ready(), ready()]);
    await ready();
    expect(start).toHaveBeenCalledTimes(1);
  });
  it("tries again after a failed start", async () => {
    const start = vi.fn(async () => {}).mockRejectedValueOnce(new Error("no start"));
    const ready = startOnce(start);
    await expect(ready()).rejects.toThrow("no start");
    await ready();
    await ready();
    expect(start).toHaveBeenCalledTimes(2);
  });
});

/** What resvg measures for some SVG on a canvas too big to clip it. */
function box(inner: string) {
  const svg = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="40000" height="4000">${inner}</svg>`, RESVG_OPTIONS);
  try {
    const b = svg.getBBox()!;
    try { return { left: b.x, right: b.x + b.width, bottom: b.y + b.height, width: b.width }; } finally { b.free(); }
  } finally { svg.free(); }
}

describe("the card's headline", () => {
  it("breaks the approved cards' headlines as approved", () => {
    expect(fitHeadline("Council approves the 2027 snow-clearing budget, with sidewalks cleared first"))
      .toEqual({ size: 80, lines: ["Council approves the 2027", "snow-clearing budget, with", "sidewalks cleared first"] });
    expect(fitHeadline("Willett Street lane drop and sidewalk closure near Simcoe Place was in place until 6 p.m. Tuesday, Nov. 17"))
      .toEqual({ size: 64, lines: ["Willett Street lane drop and sidewalk", "closure near Simcoe Place was in", "place until 6 p.m. Tuesday, Nov. 17"] });
    expect(fitHeadline("“It’s our café”: L’Acadie – Chéticamp, Pointe-de-l’Église & Île-Madame’s fête <2027>"))
      .toEqual({ size: 80, lines: ["“It’s our café”: L’Acadie –", "Chéticamp, Pointe-de-l’Église", "& Île-Madame’s fête <2027>"] });
    expect(fitHeadline("Kjipuktuk, Mi’kma’ki: Pjila’si, Sɨpekne’katik and Epekwitk, with ɨ, Ɨ, á, é, í, ó, ú"))
      .toEqual({ size: 80, lines: ["Kjipuktuk, Mi’kma’ki: Pjila’si,", "Sɨpekne’katik and Epekwitk,", "with ɨ, Ɨ, á, é, í, ó, ú"] });
    expect(fitHeadline("Road reopens")).toEqual({ size: 80, lines: ["Road reopens"] });
  });
  it("has four lines at most, ending with an ellipsis when cut", () => {
    const { size, lines } = fitHeadline("Council votes on harbour ferry fares and bus routes ".repeat(10));
    expect(size).toBe(56);
    expect(lines).toHaveLength(4);
    expect(lines[3]).toMatch(/\w…$/);
    for (const l of lines) expect(headlineWidth(l, size)).toBeLessThanOrEqual(1072);
  });
  it("takes a smaller size before splitting a word, then splits one too long for any", () => {
    const long = "Donaudampfschifffahrtsgesellschaft"; // too wide at 80px, not at a smaller size
    expect(headlineWidth(long, 80)).toBeGreaterThan(1072);
    const whole = fitHeadline(long);
    expect(whole.lines).toEqual([long]);
    expect(whole.size).toBeLessThan(80);
    const split = fitHeadline("W".repeat(40));
    expect(split.size).toBe(56);
    expect(split.lines.length).toBeGreaterThan(1);
    expect(split.lines.join("")).toBe("W".repeat(40));
    const cut = fitHeadline("W".repeat(500));
    expect(cut.lines).toHaveLength(4);
    expect(cut.lines[3]).toMatch(/^W{5,}…$/);
    for (const l of [...split.lines, ...cut.lines]) expect(headlineWidth(l, 56)).toBeLessThanOrEqual(1072);
  });
  it("wraps with the widths the fonts really have", () => {
    const text = (s: string) => `<text xml:space="preserve" x="100" y="1500" font-family="Inter Tight" font-weight="700" font-size="1000">${esc(s)}</text>`;
    const measure = (s: string) => box(text(s)).width;
    // Each row of 16 letters is drawn with an H around every one, then the H's are taken away. Up to U+017F, but not the
    // control characters or ŉ, which the fonts don't have.
    for (let from = 0x20; from < 0x180; from += 16) {
      const codes = Array.from({ length: 16 }, (_, i) => from + i).filter(c => WIDTHS.has(c) && c !== 0x149);
      if (!codes.length) continue;
      const measured = measure(`H${codes.map(c => `${String.fromCodePoint(c)}H`).join("")}`) - measure("H".repeat(codes.length + 1));
      const table = codes.reduce((n, c) => n + WIDTHS.get(c)!, 0);
      expect(Math.abs(measured - table), `U+${from.toString(16)}: ${measured} measured, ${table} in the table`).toBeLessThanOrEqual(10);
    }
  });
});

describe("the card's bottom line", () => {
  const AT = "2026-11-29T15:00:00Z";
  it("names the source by its site", () => {
    for (const [url, name] of [
      ["https://www.halifax.ca/home/news/x", "Halifax Regional Municipality"], ["https://halifax.ca/x", "Halifax Regional Municipality"],
      ["https://www.halifaxwater.ca/x", "Halifax Water"], ["https://rcmp.ca/en/x", "RCMP"], ["https://news.novascotia.ca/x", "Province of Nova Scotia"],
      ["https://weather.gc.ca/x", "Environment Canada"], ["https://outagemap.nspower.ca/", "Nova Scotia Power"],
      ["https://www.example.org/x", "example.org"], ["https://nothalifax.ca/x", "nothalifax.ca"], ["https://halifax.ca.example.org/x", "halifax.ca.example.org"],
    ]) expect(sourceLine(url, AT), url).toBe(`Source: ${name} · Nov. 29, 2026`);
  });
  it("gives the date in newsroom style and Halifax time", () => {
    for (const [at, date] of [
      ["2026-11-30T02:00:00Z", "Nov. 29, 2026"], ["2026-11-30T04:00:00Z", "Nov. 30, 2026"], ["2027-03-03T15:00:00Z", "March 3, 2027"],
      ["2027-09-01T15:00:00Z", "Sept. 1, 2027"], ["2027-01-01T03:59:00Z", "Dec. 31, 2026"], ["2027-07-02T02:59:00Z", "July 1, 2027"],
    ]) expect(sourceLine("https://halifax.ca/", at), at).toBe(`Source: Halifax Regional Municipality · ${date}`);
  });
  it("leaves out what it can't read, rather than failing", () => {
    expect(sourceLine("not a url", AT)).toBe("Nov. 29, 2026");
    expect(sourceLine("https://example.org/", "soon")).toBe("Source: example.org");
  });
  it("never reaches talkhalifax.ca: a long host keeps its end, and the date stays", () => {
    const line = sourceLine(`https://${"a".repeat(60)}.${"b".repeat(60)}.example.org/x`, "2027-09-30T15:00:00Z");
    expect(line).toMatch(/^Source: …b+\.example\.org · Sept\. 30, 2027$/);
    const drawn = box(`<text x="64" y="574" font-family="JetBrains Mono" font-size="20">${esc(line)}</text>`);
    const domain = box('<text x="1136" y="574" text-anchor="end" font-family="Inter" font-weight="600" font-size="22">talkhalifax.ca</text>');
    expect(drawn.right).toBeLessThan(domain.left - 20);
  });
});

describe("the whole card", () => {
  it("shows markup as text, and draws it", async () => {
    const story = card({ section: NASTY, headline: NASTY });
    const svg = cardSvg(story);
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("]]>");
    const shown = unescape([...svg.matchAll(/<text [^>]*font-family="Inter Tight" font-size="(?:80|72|64|56)"[^>]*>([^<]*)<\/text>/g)].map(m => m[1]).join(" "));
    expect(shown).toBe(NASTY);
    expect(pngSize(await drawCard(story))).toEqual([1200, 630]);
  });
  it("draws text with characters XML can't hold, without them", async () => {
    const story = card({ headline: "Road\u0007 re\u0000opens\ud800 ￿" });
    expect(cardSvg(story)).toContain(">Road reopens</text>");
    expect(pngSize(await drawCard(story))).toEqual([1200, 630]);
  });
  it("keeps every line inside the card, however long the words", () => {
    const inside = (story: CardStory) => box(cardSvg(story).replace(/^<svg [^>]*><rect [^>]*>/, "").replace(/<\/svg>$/, ""));
    expect(box(`<text x="64" y="300" font-family="Inter Tight" font-weight="700" font-size="56">${"W".repeat(60)}</text>`).right).toBeGreaterThan(1200); // a line that runs off is seen
    for (const c of ["W", "i", "é", "M "]) {
      const b = inside(card({ section: c.repeat(200), headline: c.repeat(500), source_url: `https://${"w".repeat(63)}.${"m".repeat(63)}.ca/` }));
      expect(b.left, c).toBeGreaterThanOrEqual(60);
      expect(b.right, c).toBeLessThanOrEqual(1150);
      expect(b.bottom, c).toBeLessThanOrEqual(590);
    }
  });
});
