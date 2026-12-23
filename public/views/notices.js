import { $, esc, hm, shortDate, S, tms, loadingMsg } from "../app.js";

// ---------- Notices: city notices and weather alerts, coloured by severity ----------
const N_TYPES = ["Emergency", "Police", "Roads", "Water", "Transit", "Winter", "Weather", "City"];
/** What a city notice is about, from its section and headline. */
function noticeType(n) {
  const s = (n.section || "").toLowerCase(), h = (n.headline || "").toLowerCase();
  if (s === "halifax water") return "Water"; // "emergency" here is usually one street's shut-off, not a city emergency
  // "Fire" as a word, wildfires and firefighters, never "shots fired", firearms or fireworks (#198)
  if (/fire|emergenc/.test(s) || /\b(fires?\b|wildfires?\b|firefight|evacuat|emergency|hazmat|shelter in place)/.test(h)) return "Emergency";
  if (/police/.test(s) || /\b(police|rcmp|homicide|arrest|charged|missing (person|man|woman|youth|boy|girl))/.test(h)) return "Police";
  if (/winter/.test(s) || /parking ban|snow|plow/.test(h)) return "Winter";
  if (/water/.test(s) || /boil[- ]water|water main|water service/.test(h)) return "Water";
  if (/transit/.test(s) || /\b(ferry|bus|transit)\b/.test(h)) return "Transit";
  if (/road|transportation/.test(s) || /traffic|road|lane|highway|detour|bridge|street|drive/.test(h)) return "Roads";
  return "City";
}
const RESOLVED = /\b(lifted|final update|resolved|reopened|located|cancell?ed|ended|over)\b/i;
/** urgent (safety), disruption (getting around, water), info, or resolved. Resolved is never current, here or on Home. It
 *  includes a retired notice (stage archived), which we've only stopped updating: its label says so, not that it's over. */
function noticeSeverity(n, type) {
  if (n.stage === "archived" || n.supersededBy || RESOLVED.test(n.statusLabel || "") || RESOLVED.test(n.headline || "")) return "resolved";
  if (type === "Emergency" || /boil[- ]water|missing|evacuat|shelter in place/i.test(n.headline || "")) return "urgent";
  if (["Roads", "Water", "Transit", "Winter"].includes(type)) return "disruption";
  return "info";
}
const SEV_RANK = { urgent: 0, disruption: 1, info: 2, resolved: 3 };
/** Every notice as one shape: city notices from the newsroom, weather alerts from ECCC. */
function allNotices() {
  const out = [];
  for (const n of S.stories || []) {
    if (n.kind !== "notice") continue;
    const type = noticeType(n), sev = noticeSeverity(n, type);
    // A week from when it was published, or from when a moderator made it current again (developingSince)
    const since = Math.max(tms(n.publishedAt), tms(n.developingSince) || 0);
    out.push({ id: n.id, type, sev, status: n.statusLabel, title: n.headline, dek: n.dek, area: n.area, at: tms(n.publishedAt),
      old: sev === "resolved" || Date.now() - since > 7 * 864e5, link: `data-article="${esc(n.id)}"` });
  }
  for (const a of (S.alerts && S.alerts.items) || []) {
    if (a.cat !== "Weather") continue;
    out.push({ id: "w:" + a.title, type: "Weather", sev: a.kind === "Warning" ? "urgent" : a.kind === "Watch" ? "disruption" : "info",
      status: a.kind, title: a.title, dek: a.detail, area: "", at: tms(a.publishedAt), old: false,
      until: a.until, link: `href="${esc(a.url)}" target="_blank" rel="noopener"` });
  }
  return out;
}
function noticeCard(n) {
  const tag = n.link.startsWith("href") ? "a" : "button";
  return `<${tag} ${tag === "button" ? 'type="button" ' : ""}class="ncard ${n.sev}" ${n.link}>
    <span class="nk">${esc(n.type)}${n.status ? `<span class="st">${esc(n.status)}</span>` : ""}</span>
    <span class="tt">${esc(n.title)}</span>
    ${n.dek ? `<span class="dk">${esc(n.dek)}</span>` : ""}
    <span class="ft"><span>${n.until ? `Until ${shortDate(n.until)}, ${hm(n.until)}` : n.at ? shortDate(n.at) + ", " + hm(n.at) : ""}</span><span>${esc(n.area || "")}</span></span>
  </${tag}>`;
}
/** Left alone when nothing changed, so the 20 s refresh doesn't take focus off a card. */
const fill = (box, html) => { if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; } };
const EARLIER_STEP = 24;
/** Shows the next Earlier notices where the button was, with focus on the first new one and the page kept where it is. */
function showMoreEarlier() {
  const from = S.nEarlier || EARLIER_STEP, y = window.scrollY;
  S.nEarlier = from + EARLIER_STEP;
  renderNotices();
  $("#nEarlier").children[from]?.focus({ preventScroll: true });
  window.scrollTo({ top: y, behavior: "instant" }); // the browser may have followed the button down
}
function renderNotices() {
  if (!S.stories) { $("#nActive").innerHTML = loadingMsg(); return; }
  const all = allNotices(), f = S.nFilter || "All";
  const active = all.filter(n => !n.old);
  const types = N_TYPES.filter(t => all.some(n => n.type === t));
  $("#nFilters").innerHTML = ["All", ...types].map(t => {
    const c = t === "All" ? active.length : active.filter(n => n.type === t).length;
    return `<button type="button" data-nf="${t}" aria-pressed="${t === f}">${t}${c ? `<span class="c">${c}</span>` : ""}</button>`;
  }).join("");
  const shown = all.filter(n => f === "All" || n.type === f);
  const now = shown.filter(n => !n.old).sort((a, b) => SEV_RANK[a.sev] - SEV_RANK[b.sev] || b.at - a.at);
  const earlier = shown.filter(n => n.old).sort((a, b) => b.at - a.at), limit = S.nEarlier || EARLIER_STEP;
  fill($("#nActive"), now.map(noticeCard).join("") || `<div class="msg">No current ${f === "All" ? "" : f.toLowerCase() + " "}notices.</div>`);
  $("#nEarlierH").hidden = !earlier.length;
  fill($("#nEarlier"), earlier.slice(0, limit).map(noticeCard).join(""));
  const more = $("#nMore"); // not there on a page from before the deploy that added it
  if (more) { more.hidden = earlier.length <= limit; more.onclick = showMoreEarlier; }
}

export { noticeType, noticeSeverity, allNotices, renderNotices };
