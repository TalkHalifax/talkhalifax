// Share links (job #142). /s/<id> is the app page with one story's title and preview tags, because the sites that show link
// previews don't run scripts or see what's after a #; app.js opens the story from there. /og/<id>-v<version>.png is the
// story's card. A story that isn't public answers exactly like an id that never existed.
import { Env, SITE } from "../env";
import { CARD_DESIGN, CARD_HEIGHT, CARD_WIDTH, CardStory, drawCard, esc } from "./share-card";

type SharedStory = CardStory & { id: string; kind: string; dek: string; version: number };

const publicStory = (env: Env, id: string) =>
  env.DB.prepare(`SELECT id, kind, section, headline, dek, source_url, published_at, version FROM stories
    WHERE id = ? AND stage IN ('developing', 'archived') AND kind IN ('article', 'notice')`).bind(id).first<SharedStory>();

const cardPath = (s: SharedStory) => `/og/${s.id}-v${s.version}.png`;

/** A redirect nobody keeps: the story may be published, taken down or updated later. */
const redirect = (path: string, url: URL) => new Response(null, { status: 302, headers: { location: new URL(path, url).href, "cache-control": "no-store" } });

export async function shareRoutes(req: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response | null> {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  if (url.pathname.startsWith("/s/")) return sharePage(req, env, url);
  if (url.pathname.startsWith("/og/")) return shareCard(req, env, url, ctx);
  return null;
}

// ---------- /s/<id> ----------

/** The story's preview tags. `description` is already HTML. */
function previewTags(s: SharedStory, description: string): string {
  const headline = esc(s.headline);
  const og: [string, string | number][] = [
    ["og:type", "article"], ["og:site_name", "TalkHalifax"], ["og:url", `${SITE}/s/${s.id}`], ["og:title", headline], ["og:description", description],
    ["og:image", SITE + cardPath(s)], ["og:image:type", "image/png"], ["og:image:width", CARD_WIDTH], ["og:image:height", CARD_HEIGHT], ["og:image:alt", headline],
  ];
  return [
    `<meta name="description" content="${description}">`,
    ...og.map(([property, content]) => `<meta property="${property}" content="${content}">`),
    `<meta name="twitter:card" content="summary_large_image">`,
  ].join("\n");
}

async function sharePage(req: Request, env: Env, url: URL): Promise<Response> {
  const id = url.pathname.match(/^\/s\/([A-Za-z0-9_.~-]{1,200})$/)?.[1];
  const story = id ? await publicStory(env, id) : null;
  if (!story) return redirect("/", url);
  // A request of our own: the reader's If-None-Match is about another page, and could turn this one into an empty 304
  const page = await env.ASSETS.fetch(new Request(new URL("/", url), { method: req.method }));
  if (!page.ok) return page;
  const out = new Response(page.body, page);
  // These describe the page before it's rewritten
  for (const h of ["etag", "last-modified", "content-length"]) out.headers.delete(h);
  out.headers.set("cache-control", "no-cache");
  // A notice can name someone, as police ones do, and a search engine could go on showing it after it's taken down
  if (story.kind === "notice") out.headers.set("x-robots-tag", "noindex");
  return new HTMLRewriter()
    .on("head > title", { element(e) { e.setInnerContent(`${story.headline} | TalkHalifax`); } }) // escapes it
    .on('head > link[rel="canonical"]', { element(e) { e.setAttribute("href", `${SITE}/s/${story.id}`); } })
    // Written out whole rather than with setAttribute, which escapes only quotes, so "&lt;" in a headline would show as "<"
    .on('head > meta[name="description"]', { element(e) {
      e.replace(previewTags(story, esc(story.dek.trim()) || (e.getAttribute("content") ?? "")), { html: true });
    } })
    .transform(out);
}

// ---------- /og/<id>-v<version>.png ----------

// Others keep a card for an hour, so one that's taken down goes soon. Our own cache keeps it a day: the database is asked first.
const CARD_HEADERS = { "content-type": "image/png", "cache-control": "public, max-age=3600" };
const KEPT_HEADERS = { ...CARD_HEADERS, "cache-control": "public, max-age=86400" };
const noCard = (status: number, text: string) => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

async function shareCard(req: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  const m = url.pathname.match(/^\/og\/([A-Za-z0-9_.~-]{1,200})-v(\d+)\.png$/); // an id can have "-v2" in it: the last one counts
  // Always the database first, so a story that's taken down loses its card at once, drawn or not
  const story = m ? await publicStory(env, m[1]) : null;
  if (!m || !story) return noCard(404, "Not found");
  if (m[2] !== String(story.version)) return redirect(cardPath(story), url);
  if (req.method === "HEAD") return new Response(null, { headers: CARD_HEADERS });

  const cache = caches.default, key = `${SITE}/og/design-${CARD_DESIGN}${cardPath(story)}`; // no page has this address
  const drawn = await cache.match(key);
  if (drawn) return new Response(drawn.body, { headers: CARD_HEADERS });
  let png: Uint8Array;
  try { png = await drawCard(story); } catch (e) {
    console.error(`share card ${story.id} v${story.version}:`, e);
    return noCard(500, "Couldn't draw this card");
  }
  ctx.waitUntil(cache.put(key, new Response(png, { headers: KEPT_HEADERS })).catch(e => console.error("share card cache:", e)));
  return new Response(png, { headers: CARD_HEADERS });
}
