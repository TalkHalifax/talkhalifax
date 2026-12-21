import { $, esc, fmt, hm as fmtHm, shortDate as fmtShortDate, fullDate, S, tms, loadingMsg, reducedMotion, likeButton, avatar } from "../app.js";
import { allNotices, noticeType, noticeSeverity } from "./notices.js";

// ---------- Home ----------
// Home is the blocks in BLOCKS, at the end of this file: Urgent, Right now, Developing, Today, Latest and the end. Each has
// its own section below, reads what it needs from S and fills its own region of index.html. Right after a deploy a reader
// can have this script with the page from before it, so a block whose region isn't there does nothing.

const VIEWER_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4.2" fill="currentColor"/><path d="M3.8 21c.9-4.2 4.2-6.6 8.2-6.6s7.3 2.4 8.2 6.6z" fill="currentColor"/></svg>';
const BUBBLE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5h16v10.5H9.5L5 20v-4H4z"/></svg>';

const WEEK = 7 * 864e5;
const LATEST_MAX = 8;
const RAIL_NOTICES = 3;
const TODAY_MAX = 3;
const WX_MAX_AGE = 3 * 36e5; // matches WX_MAX_AGE in app.js, which doesn't export it: an old reading is worse than none

// ---------- Shared by the blocks ----------
/** A time that parses and isn't missing (tms gives 0 for none and NaN for nonsense). Intl throws on an invalid date. */
const valid = x => { const t = tms(x); return Number.isFinite(t) && t !== 0; };
const iso = x => (valid(x) ? new Date(tms(x)).toISOString() : "");
/** The datetime attribute, left out when the time doesn't parse. */
const dt = x => { const s = iso(x); return s ? ` datetime="${esc(s)}"` : ""; };
const hm = t => (valid(t) ? fmtHm(t) : "");
const shortDate = t => (valid(t) ? fmtShortDate(t) : "");
const year = t => fmt({ year: "numeric" }).format(new Date(t));
/** A card timestamp in Halifax time: "Nov 20, 3:15 pm", with the year when it isn't this one. */
const when = t => (valid(t) ? (year(t) === year(Date.now()) ? shortDate(t) : fullDate(t)) + ", " + hm(t) : "");

/** A number from the API, or NaN when it's missing (Number(null) would be 0). */
const num = v => (v === null || v === undefined || v === "" ? NaN : Number(v));
/** A count from the API as a whole number, 0 when it's missing, negative or not a number. */
const count = v => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Weather warnings go in the alert bar; watches and statements in the column. */
const inBar = a => a.cat === "Weather" && a.kind === "Warning";
const byPublished = (a, b) => tms(b.publishedAt) - tms(a.publishedAt);
/** City notices from the last week that are urgent, newest first. The alert bar holds every one of them, and "Right now"
 *  leaves every one of them out. */
const urgentNotices = () => (S.stories || [])
  .filter(n => n.kind === "notice" && Date.now() - tms(n.publishedAt) < WEEK && noticeSeverity(n, noticeType(n)) === "urgent")
  .sort(byPublished);
const noticeLabel = n => noticeType(n) + (n.statusLabel ? " · " + n.statusLabel : "");

const updated = x => Math.max(tms(x.lastUpdate), tms(x.developingSince), tms(x.publishedAt));
// A version 1 story has never changed, whatever its last-written time says (as in article.js)
const changed = x => x.version > 1 && x.lastUpdate;
const stampAt = x => (changed(x) ? x.lastUpdate : x.publishedAt);
const stamp = x => { const w = when(stampAt(x)); return w ? (changed(x) ? "Updated " : "Published ") + w : ""; };

/** What a link or button on Home is for, so it can be found again once its region is redrawn: a heart's or card's story
 *  (with its data-part on a post, whose text, comment button and Read more all open the same story), a data-keep name
 *  (things that aren't stories, and a post's author), or the page it goes to. */
const keyOf = el => el.dataset.like ? "like:" + el.dataset.like
  : el.dataset.article ? "story:" + el.dataset.article + (el.dataset.part ? ":" + el.dataset.part : "")
  : el.dataset.keep ? "keep:" + el.dataset.keep : el.dataset.go ? "go:" + el.dataset.go : "";
/** Puts html in box. If something in it had focus and is still there after, it keeps focus, and the page doesn't scroll. */
function setHTML(box, html) {
  const had = document.activeElement, key = had && had !== box && box.contains(had) ? keyOf(had) : "";
  box.innerHTML = html; box.dataset.html = html;
  if (key) [...box.querySelectorAll("a, button")].find(el => keyOf(el) === key)?.focus({ preventScroll: true });
}

/** Swap in new cards, sliding the ones that moved, fading in new stories and fading out ones that left (moved to Articles). */
function setCards(box, html) {
  if (box.dataset.html === html) return;
  const old = new Map();
  const animate = !reducedMotion() && box.offsetParent && typeof box.animate === "function";
  if (animate) box.querySelectorAll(".card[data-article]").forEach(el => old.set(el.dataset.article, { el, r: el.getBoundingClientRect() }));
  const boxR = box.getBoundingClientRect();
  setHTML(box, html);
  if (!animate || !old.size) return;
  const seen = new Set();
  box.querySelectorAll(".card[data-article]").forEach(el => {
    const id = el.dataset.article, was = old.get(id), now = el.getBoundingClientRect();
    seen.add(id);
    if (!was) return el.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 380, easing: "ease-out" });
    const dx = was.r.left - now.left, dy = was.r.top - now.top;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 520, easing: "cubic-bezier(.2, .7, .2, 1)" });
  });
  for (const [id, { el, r }] of old) {
    if (seen.has(id)) continue;
    el.classList.add("ghost"); el.removeAttribute("data-article"); el.setAttribute("aria-hidden", "true"); el.tabIndex = -1;
    Object.assign(el.style, { left: r.left - boxR.left + box.scrollLeft + "px", top: r.top - boxR.top + box.scrollTop + "px", width: r.width + "px", height: r.height + "px" });
    box.appendChild(el);
    el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.96)" }], { duration: 360, easing: "ease-in", fill: "forwards" }).onfinish = () => el.remove();
  }
}

// ---------- Urgent: the alert bar ----------
/** The alert bar's items, most urgent first: weather warnings (rank 0), then urgent city notices (rank 1), each newest
 *  first. The first one is the bar's lead, shown whether or not the rest are folded behind "+N more". */
function barItems() {
  const items = [];
  for (const a of (S.alerts && S.alerts.items) || []) {
    if (!inBar(a)) continue;
    const until = valid(a.until) ? `Until ${shortDate(a.until)}, ${hm(a.until)}` : "";
    items.push({ rank: 0, label: "Weather · Warning",
      title: a.title, meta: until, at: tms(a.publishedAt), link: `href="${esc(a.url)}" target="_blank" rel="noopener" data-keep="${esc("warning:" + a.title)}"` });
  }
  for (const n of urgentNotices()) {
    items.push({ rank: 1, label: noticeLabel(n),
      title: n.headline, meta: shortDate(n.publishedAt), at: tms(n.publishedAt), link: `href="#article-${esc(n.id)}" data-article="${esc(n.id)}"` });
  }
  items.sort((a, b) => a.rank - b.rank || b.at - a.at);
  return items;
}

/** Banners pinned under the header on Home, for urgent things only: weather warnings, then urgent city notices.
 *  Everything else is on the Notices page. The bar sits in the header, outside #home, so it hides itself on other views.
 *  With nothing new to say it's left alone, so a screen reader or a tap in progress isn't interrupted. */
function drawUrgent() {
  const items = barItems();
  const el = $("#abars");
  el.hidden = S.current !== "home" || !items.length;
  if (el.hidden) { setHTML(el, ""); return; }
  const shown = S.allBanners ? items : items.slice(0, 1);
  // The first banner carries the toggle for the rest, so a stack costs no extra row when collapsed
  const toggle = items.length > 1 ? `<button type="button" class="abar-tog" id="abarMore" data-keep="more" aria-expanded="${!!S.allBanners}">${S.allBanners ? "Less" : `+${items.length - 1} more`}</button>` : "";
  // Both banner kinds use the default warn band
  const html = shown.map((b, i) => `<div class="abar"><div class="wrap abar-row"><a class="abar-in" ${b.link}>
      <span class="abar-k">${esc(b.label)}</span><span class="abar-t">${esc(b.title)}</span>${b.meta ? `<span class="abar-m">${esc(b.meta)}</span>` : ""}
    </a>${i === 0 ? toggle : ""}</div></div>`).join("");
  if (el.dataset.html === html) return;
  setHTML(el, html);
  const more = $("#abarMore");
  if (more) more.onclick = () => { S.allBanners = !S.allBanners; renderBanners(); };
}

// ---------- Right now: weather, then watches and statements, then notices ----------
const isWeb = u => /^https?:\/\//i.test(String(u || ""));
/** A feed row that leaves the site: a link only when the address is a web address, otherwise a plain row. keep names it
 *  for keyOf. */
const outRow = (url, inner, keep, { label = "", cls = "" } = {}) => isWeb(url)
  ? `<a class="feed-row${cls}" href="${esc(url)}" target="_blank" rel="noopener" data-keep="${esc(keep)}"${label ? ` aria-label="${esc(label)}"` : ""}>${inner}</a>`
  : `<div class="feed-row${cls}">${inner}</div>`;

/** Environment Canada's current conditions, or "" when there's no reading or it's too old to trust (as in the header). */
function railWeather() {
  const w = S.weather;
  if (!w || !valid(w.observedAt) || Date.now() - tms(w.observedAt) > WX_MAX_AGE) return "";
  const temp = num(w.tempC), feels = num(w.feelsLikeC);
  if (!Number.isFinite(temp)) return "";
  const cond = w.condition || "";
  const hasFeels = Number.isFinite(feels);
  const about = `${cond ? cond + ", " : ""}${temp}°C${hasFeels ? `, feels like ${feels}°C` : ""}. Environment Canada, ${hm(w.observedAt)}`;
  const tt = hasFeels ? `${esc(cond ? cond + ", feels like " : "Feels like ")}${feels}°C` : esc(cond);
  const inner = `<span class="pill">${temp}°C</span><span class="tt">${tt}</span><time class="stamp"${dt(w.observedAt)}>${esc(hm(w.observedAt))}</time>`;
  return `<h3 class="wx-h">Weather</h3><div class="feed">${outRow(w.url, inner, "weather", { label: about, cls: " wx-row" })}</div>`;
}

/** Weather watches and statements (warnings are in the bar), newest first. */
const watches = () => ((S.alerts && S.alerts.items) || []).filter(a => a.cat === "Weather" && !inBar(a)).sort(byPublished);
function railWatches() {
  const list = watches();
  if (!list.length) return "";
  const until = a => valid(a.until)
    ? `<time class="stamp"${dt(a.until)}>Until ${esc(shortDate(a.until))}, ${esc(hm(a.until))}</time>`
    : valid(a.publishedAt) ? `<time class="stamp"${dt(a.publishedAt)}>${esc(when(a.publishedAt))}</time>` : "";
  const rows = list.map(a => outRow(a.url, `<span class="pill">${esc(a.kind)}</span><span class="tt">${esc(a.title)}</span>${until(a)}`, "watch:" + a.title)).join("");
  return `<h3>Weather watches and statements</h3><div class="feed">${rows}</div>`;
}

/** The live condition one of our notices restates, by its id: Environment Canada's weather, or Nova Scotia Power's count of
 *  customers without power. A new one comes out each day, so the one before can still read as current beside it. */
const restates = id => /^weather-/.test(id) ? "weather" : /^ns-power-outages-/.test(id) ? "outages" : "";

/** Current notices, by the Notices page's own test (allNotices' old), without repeating the alert bar (the editor's
 *  decision): every notice on the bar, folded behind "+N more" or not, is left out, and the latest of the rest show, up to
 *  RAIL_NOTICES (3). Each live condition is told once: the newest outage notice only, and no weather notice of ours once
 *  Environment Canada's own list has loaded, since that's in the bar and the watches above. With none left it says so: "other" while the bar or the watches above show something current. */
function railNotices() {
  if (!S.stories) return "";
  const onBar = new Set(urgentNotices().map(n => n.id)), current = new Set(allNotices().filter(n => !n.old).map(n => n.id));
  const told = new Set([S.alerts ? "weather" : "", ...[...onBar].map(restates)]);
  const once = n => { const r = restates(n.id); if (r && told.has(r)) return false; told.add(r); return true; };
  const picked = S.stories.filter(n => n.kind === "notice" && current.has(n.id) && !onBar.has(n.id)).sort(byPublished).filter(once).slice(0, RAIL_NOTICES);
  const all = '<a class="more" href="#notices" data-go="notices">All notices</a>';
  if (!picked.length) return `<h3>Notices</h3><div class="msg">No ${barItems().length || watches().length ? "other " : ""}current notices.</div>${all}`;
  const rows = picked.map(n => `<a class="feed-row" href="#article-${esc(n.id)}" data-article="${esc(n.id)}"><span class="pill">${esc(noticeLabel(n))}</span><span class="tt">${esc(n.headline)}</span><time class="stamp"${dt(n.publishedAt)}>${esc(when(n.publishedAt))}</time></a>`).join("");
  return `<h3>Notices</h3><div class="feed">${rows}</div>${all}`;
}

/** Right now. Weather, or watches and statements, are left out when there are none; notices always have their say once
 *  stories have loaded. */
function drawRightNow() {
  const sec = $("#homeRail"), body = $("#railBody");
  if (!sec || !body) return;
  const html = opened ? railWeather() + railWatches() + railNotices() : "";
  sec.hidden = !html;
  setCards(body, html);
}

// ---------- Developing: the live stories, pinned first ----------
const EMPTY_ALL = '<div class="msg">Nothing developing right now. New stories appear here as the newsroom publishes them, and settled ones are in <a href="#articles" data-go="articles">Articles</a>.</div>';

function pinCard(x, i) {
  const r = x.room || {};
  const offline = !navigator.onLine;
  const recentUpdate = changed(x) && Date.now() - tms(x.lastUpdate) < 864e5;
  const note = changed(x) && x.updateNote
    ? `<span class="dk"><span class="upd">Latest update</span> · ${esc(x.updateNote)}</span>` : "";
  const msgs = count(r.messages);
  // Viewer count: everyone with the story open, live when online, the last count we saw when offline
  const here = count(r.here), who = here === 1 ? "person" : "people";
  const viewers = offline
    ? `<span class="viewers" aria-label="${here} ${who} here when last seen">${VIEWER_SVG}<b>${here}</b> last seen</span>`
    : `<span class="viewers${here ? " on" : ""}" aria-label="${here} ${who} here now">${VIEWER_SVG}<b>${here}</b></span>`;
  return `<button type="button" class="card glass${i === 0 ? " lead" : ""}" data-article="${esc(x.id)}">
      ${x.area || x.section ? `<span class="k">${esc(x.area || x.section)}</span>` : ""}
      <span class="tt">${esc(x.headline)}</span>
      ${x.dek ? `<span class="dk">${esc(x.dek)}</span>` : ""}
      ${note}
      <span class="ft"><span class="ft-start"><time class="stamp${recentUpdate ? " upd" : ""}"${dt(stampAt(x))}>${esc(stamp(x))}</time> <span class="pill${msgs ? "" : " zero"}">${plural(msgs, "message", "messages")}${offline ? ", last seen" : ""}</span></span>${viewers}</span></button>`;
}

/** The developing stories, the most recently updated first. */
function drawDeveloping() {
  const sec = $("#pinsSec"), box = $("#pins"), n = $("#pinsCount");
  if (!S.stories || !opened) { sec.hidden = false; n.textContent = ""; setCards(box, loadingMsg()); return; }
  const pins = S.stories.filter(x => x.kind === "article" && x.stage === "developing").sort((a, b) => updated(b) - updated(a));
  n.textContent = pins.length ? String(pins.length) : "";
  if (pins.length) { sec.hidden = false; setCards(box, pins.map(pinCard).join("")); }
  // With nothing developing, the message shows only when Latest is empty too; otherwise the section goes
  else if (!latestStories().length) { sec.hidden = false; setCards(box, EMPTY_ALL); }
  else { sec.hidden = true; setCards(box, ""); }
}

// ---------- Today: the next few library events ----------
const LOCAL = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}|$)/;
/** The next few of the library's events, as { coming, rows: [{ e, when }] }. Today's: those still to start, then those
 *  under way, then all-day ones. With none left today, coming is true and they're the next ones after today, each with its
 *  day. Times are compared as the feed's own Halifax times (YYYY-MM-DDTHH:MM; just the date means all day). */
function nextEvents(events, { clock, shortDay }) {
  const now = new Date().toLocaleString("sv-SE", { timeZone: "America/Halifax" }).replace(" ", "T").slice(0, 16), today = now.slice(0, 10);
  const soon = [], underWay = [], allDay = [], later = [];
  for (const e of events) {
    if (!e || e.cancelled || !e.title || !LOCAL.test(e.startLocal)) continue;
    const start = e.startLocal.slice(0, 16), end = LOCAL.test(e.endLocal) ? e.endLocal.slice(0, 16) : start;
    const day = start.slice(0, 10), endDay = end.slice(0, 10), timed = start.length > 10;
    // later sorts by day, with a day's all-day events after its timed ones
    if (day > today) later.push({ e, at: timed ? start : day + "U", when: `${shortDay(day)}, ${timed ? clock(start) : "all day"}` });
    // The feed doesn't say whether an all-day event's end date is its last day, so on that date it isn't claimed for today
    else if (!timed) { if (day === today || today < endDay) allDay.push({ e, at: start, when: "All day" }); }
    else if (start > now) soon.push({ e, at: start, when: clock(start) });
    else if (end.length > 10 ? end > now : endDay >= today) {
      const until = end.length > 10 ? clock(end) : "";
      underWay.push({ e, at: start, when: "Until " + (until && endDay === today ? until : [shortDay(endDay), until].filter(Boolean).join(", ")) });
    }
  }
  const byStart = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
  const rows = [soon, underWay, allDay].flatMap(list => list.sort(byStart));
  return rows.length ? { coming: false, rows: rows.slice(0, TODAY_MAX) } : { coming: true, rows: later.sort(byStart).slice(0, TODAY_MAX) };
}
const eventRow = ({ e, when }, { flags, linkTo }) => `<a class="feed-row event-row" href="${esc(linkTo(e.url))}" target="_blank" rel="noopener" data-keep="${esc(`event:${e.id} ${e.startLocal}`)}"><span class="when">${esc(when)}</span><span class="tt">${esc(e.title)}</span><span class="where">${e.place ? `<span>${esc(e.place)}</span>` : ""}${flags(e)}<span class="sr">Opens the library's site in a new tab</span></span></a>`;

/** Would showing sec now push down something the reader can see, or will come back to? Not when Home isn't showing, or
 *  when the page is out of sight and at its top. */
function pushesWhatsSeen(sec) {
  if (!sec.parentElement.offsetParent || (document.hidden && window.scrollY <= 0)) return false;
  let next = sec.nextElementSibling;
  while (next && next.hidden) next = next.nextElementSibling;
  return !!next && next.getBoundingClientRect().top < window.innerHeight;
}

/** The library's events, hidden while there are none to show: none listed, not loaded yet, or the request failed. Home
 *  waits for them only briefly (HOLD), so they can come after Latest is on the page: they then show only where nothing in view moves, or the
 *  next time Home is opened, unless the reader asked for them (pull to refresh). */
function drawToday() {
  const sec = $("#todaySec"), box = $("#today"), E = window.THEvents; // from events.js, which loads with the events
  if (!sec || !box) return;
  const { coming, rows } = opened && S.events && E && E.linkTo ? nextEvents(S.events, E) : { coming: false, rows: [] };
  if (!rows.length) { sec.hidden = true; setCards(box, ""); return; }
  if (sec.hidden && !S.eventsNow && pushesWhatsSeen(sec)) return;
  S.eventsNow = false;
  $("#todayH").textContent = coming ? "Coming up" : "Today in Halifax";
  sec.hidden = false;
  setCards(box, rows.map(r => eventRow(r, E)).join(""));
}

// ---------- Latest: settled articles ----------
/** The most recently changed first, then the later published, then the smaller id. */
const latestOrder = (a, b) => updated(b) - updated(a) || byPublished(a, b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** What Latest shows. Developing reads it too, to know whether Latest is empty. */
const latestStories = () => S.stories.filter(x => x.kind === "article" && x.stage === "archived").sort(latestOrder).slice(0, LATEST_MAX);

// ---------- Posts: what Latest shows, one card per post ----------
// A post is { key, author: { id, name, avatar, ai }, at, edited, text, open: { article: id }, likes, comments }:
// - key: unique on the page, stable across redraws ("story:<id>" for a story)
// - author: who posted it; id is null for an author with no profile (the card then has no profile link). ai labels an agent
// - at: when it was posted, or last changed when edited is true
// - text: what the post says, shown as plain text
// - open: what Read more opens: { article: id } is a story page. The heart likes, and the comment button opens the
//   comments of, that same thing
// - likes: { count, mine }; comments: a count
// Only an adapter knows where a post came from: storyPost for a settled article. People's own posts will need only one
// more adapter.

/** A settled article as a post from its author's account: the story's social face. Its like and comments are the story's. */
const storyPost = x => ({
  key: "story:" + x.id,
  author: x.author && x.author.id ? { id: x.author.id, name: x.author.name || "TalkHalifax", avatar: null, ai: true } : { id: null, name: "TalkHalifax", avatar: null, ai: true },
  at: stampAt(x),
  edited: !!changed(x),
  text: x.headline || "",
  open: { article: x.id },
  likes: x.likes,
  comments: count(x.comments?.count),
});

/** The time on a post in Halifax time, as the story stamp words it: "Published Nov 20, 3:15 pm", or "Updated …". */
const postStamp = p => { const w = when(p.at); return w ? (p.edited ? "Updated " : "Published ") + w : ""; };

/** One post card. Its four actions are separate controls: the author (profile), the text and Read more (open it), the
 *  heart (likeButton, from app.js) and the comment button (open it at its comments). data-part keeps the three that open
 *  the same thing apart, for keyOf and for app.js, which lands the comment button's story at its comments. */
function postCard(p) {
  const id = p.open.article, a = p.author || { id: null, name: "TalkHalifax", ai: true };
  const name = a.name || "Someone", dom = "post-" + String(p.key).replace(/[^\w-]/g, "-");
  const face = avatar({ id: a.id || name, name, avatar: a.avatar });
  const who = a.id
    ? `<span class="post-av" data-user="${esc(a.id)}">${face}</span><button type="button" class="post-name" data-user="${esc(a.id)}" data-keep="${esc("author:" + p.key)}" aria-label="${esc(name)}'s profile">${esc(name)}</button>`
    : `<span class="post-av">${face}</span><span class="post-name">${esc(name)}</span>`;
  const n = count(p.comments);
  return `<article class="post" aria-labelledby="${esc(dom)}">
    <div class="post-head">${who}${a.ai ? '<span class="role post-ai">AI</span>' : ""}<time class="post-at"${dt(p.at)}>${esc(postStamp(p))}</time></div>
    <button type="button" class="post-text" id="${esc(dom)}" data-article="${esc(id)}" data-part="text">${esc(p.text)}</button>
    <div class="post-acts">${likeButton({ id, likes: p.likes })}<button type="button" class="cmts post-cmts" data-article="${esc(id)}" data-part="comments" aria-label="${esc(plural(n, "comment", "comments"))}. Open the comments" aria-describedby="${esc(dom)}">${BUBBLE_SVG}<b>${esc(n)}</b></button><button type="button" class="post-more" data-article="${esc(id)}" data-part="more" aria-describedby="${esc(dom)}">Read more</button></div>
  </article>`;
}

function drawLatest() {
  const sec = $("#feedSec"), box = $("#feed");
  if (!S.stories || !opened) { sec.hidden = true; setCards(box, ""); return; }
  const feed = latestStories();
  sec.hidden = !feed.length;
  setCards(box, feed.map(storyPost).map(postCard).join(""));
}

// ---------- The end: You're caught up ----------
/** What it says is in index.html; it shows once there are stories above it. */
function drawEnd() {
  const sec = $("#endSec");
  if (sec) sec.hidden = !S.stories || !opened;
}

// ---------- The blocks, in Home's order ----------
/** Each block: its id, its region in index.html (none for Urgent, which sits in the header), whether that goes in the side
 *  column on a wide screen, which of S's data it draws from, and the function that draws it. A draw function can be called
 *  on its own at any time, whatever has loaded, and touches only its own region. The order here is the order they are
 *  drawn and, within a column, the order they sit in on the page: place() moves the regions to match. */
const BLOCKS = [
  { id: "urgent", data: ["stories", "alerts"], draw: drawUrgent },
  { id: "rightNow", region: "homeRail", side: true, data: ["stories", "alerts", "weather"], draw: drawRightNow },
  { id: "developing", region: "pinsSec", data: ["stories"], draw: drawDeveloping },
  { id: "today", region: "todaySec", side: true, data: ["events"], draw: drawToday },
  { id: "latest", region: "feedSec", data: ["stories"], draw: drawLatest },
  { id: "end", region: "endSec", data: ["stories"], draw: drawEnd },
];

/** Two columns from this width up, as in styles.css */
const wide = window.matchMedia("(min-width: 1024px)");
/** Puts each region in its column, in BLOCKS' order. The page itself is in the order it's seen in, at every width, so
 *  reading and Tab follow it. Only a region out of place moves, and focus stays where it was. */
function place() {
  const main = $("#homeMain"), side = $("#homeSide");
  if (!main || !side) return;
  const had = document.activeElement;
  for (const box of [side, main]) {
    let at = box.firstElementChild;
    for (const b of BLOCKS) {
      const el = b.region && document.getElementById(b.region);
      if (!el || (b.side && wide.matches ? side : main) !== box) continue;
      if (el === at) at = at.nextElementSibling; else box.insertBefore(el, at);
    }
  }
  if (had && had !== document.activeElement && had.isConnected) had.focus({ preventScroll: true });
}
wide.addEventListener("change", place);

/** Home opens once, as a whole: when stories, alerts, weather and events have each answered or failed, or HOLD after the
 *  first stories, whichever is sooner. Coming from another page that already had the stories, it opens at once. Until then it says Loading, so Right now never lands on top of stories someone has
 *  started reading. The alert bar doesn't wait. */
const HOLD = 800;
let opened = false, holdTimer = 0;
function openHome() {
  const a = S.answered || {};
  if (!S.stories && !a.stories) return;
  if (a.away || (a.alerts && a.weather && a.events !== false)) opened = true;
  else if (!holdTimer) holdTimer = setTimeout(() => { opened = true; if (S.current === "home") renderHome(); }, HOLD);
}

function draw(blocks) {
  const was = opened;
  if (!opened) openHome();
  place();
  for (const b of opened && !was ? BLOCKS : blocks) b.draw();
}

/** For new alerts or weather, a change of view, and the bar's toggle: the blocks that use either. That is always Urgent
 *  and Right now together, so Right now never repeats, or misses, a notice as it joins or leaves the bar. Coming back to
 *  Home, all of it, while it's still out of sight. */
function renderBanners() {
  const back = S.current === "home" && $("#home").hidden;
  draw(back ? BLOCKS : BLOCKS.filter(b => b.data.includes("alerts") || b.data.includes("weather")));
}

/** The whole of Home: for new stories or events, and when the connection comes or goes. */
function renderHome() {
  draw(BLOCKS);
}

// Switch the viewer counts between "here now" and "last seen" as the connection comes and goes; and as the page goes out
// of sight or comes back, drop events that have ended and let late ones in
for (const ev of ["offline", "online"]) window.addEventListener(ev, () => { if (S.current === "home") renderHome(); });
document.addEventListener("visibilitychange", () => { if (S.current === "home") renderHome(); });

export { renderBanners, renderHome };
