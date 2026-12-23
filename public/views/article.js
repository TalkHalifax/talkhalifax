import { $, esc, linkify, fmt, hm, fullDate, ago, S, reported, avatar, applyChatState, wireChat, back, lazy, loadStories, likeButton, SHARE_ICON } from "../app.js";
import { getJSON, sendReport } from "../api.js";
import { renderComposer, leaveRoom, connectRoom } from "../chat.js";
import { noticeType, noticeSeverity } from "./notices.js";

const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return "the source"; } };

// Who a story's source is, by the site it's on: a notice's label, and how the byline names it
const SOURCES = [
  [/(^|\.)halifaxwater\.ca$/, "Halifax Water", "Halifax Water's"],
  [/(^|\.)halifax\.ca$/, "City notice", "the city's"],
  [/(^|\.)rcmp\.ca$/, "RCMP", "the RCMP's"],
  [/(^|\.)novascotia\.ca$/, "Province", "the Province's"],
  [/(^|\.)weather\.gc\.ca$/, "Environment Canada", "Environment Canada's"],
  [/(^|\.)nspower\.ca$/, "Nova Scotia Power", "Nova Scotia Power's"],
];
const sourceOf = u => { const h = hostOf(u), s = SOURCES.find(x => x[0].test(h)); return s ? { label: s[1], whose: s[2] } : { label: "Notice", whose: "the official" }; };

// Newsroom style: "Nov. 6", with the year only when it isn't this one
const MONTHS = { January: "Jan.", February: "Feb.", August: "Aug.", September: "Sept.", October: "Oct.", November: "Nov.", December: "Dec." };
function storyDate(t) {
  const d = new Date(t), month = fmt({ month: "long" }).format(d), year = fmt({ year: "numeric" }).format(d);
  return `${MONTHS[month] || month} ${fmt({ day: "numeric" }).format(d)}${year === fmt({ year: "numeric" }).format(new Date()) ? "" : ", " + year}`;
}
const readTime = a => Math.max(1, Math.round([...a.body, ...(a.actions || []), ...a.means].join(" ").split(/\s+/).length / 200));
/** A line of a story's text: a string starting "## " is a subheading. */
const bodyLine = p => p.startsWith("## ") ? `<h2>${esc(p.slice(3))}</h2>` : `<p>${linkify(p)}</p>`;

// ---------- Share: the story's /s/ link, by the share sheet on touch devices, otherwise copied ----------
// The stories showing "Link copied" and the link to copy by hand, kept here so a live update redraws them
let shareSaid = null, shareByHand = null, saidTimer = 0;
let sharing = false; // a share or copy is still out, so a tap can't fire twice
const shareUrl = id => `${location.origin}/s/${encodeURIComponent(id)}`;
// Redrawn with "Link copied" already in it, the message has no role, so it isn't announced again; sayCopied puts the role back
const shareButton = a => `<button type="button" class="share" data-share="${esc(a.id)}" aria-label="Share this story">${SHARE_ICON}<b>Share</b></button>${shareSaid === a.id ? `<span class="share-said">Link copied</span>` : `<span class="share-said" role="status"></span>`}`;
const shareLinkHTML = id => `<div class="reset-link glass" id="shareLink"><label for="shareUrl">Copy this link to share the story</label><div class="row2"><input id="shareUrl" readonly value="${esc(shareUrl(id))}"></div></div>`;
/** Says "Link copied" for 4 s, or clears it (null). The page may have been redrawn, so its place is looked up each time. */
function sayCopied(id) {
  clearTimeout(saidTimer);
  shareSaid = id;
  if (id) saidTimer = setTimeout(sayCopied, 4000, null);
  const s = $(".share-said");
  if (s) { s.setAttribute("role", "status"); s.textContent = id ? "Link copied" : ""; }
}
const shareUrlFocused = () => document.activeElement?.id === "shareUrl";
function selectShareUrl(options) { const i = $("#shareUrl"); if (i) { i.focus(options); i.select(); } }
async function shareStory(id) {
  if (sharing) return;
  sharing = true;
  try { await shareOrCopy(id); } finally { sharing = false; }
}
async function shareOrCopy(id) {
  const url = shareUrl(id);
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try { await navigator.share({ title: S.full[id]?.headline, url }); return; }
    catch (e) { if (e.name === "AbortError") return; } // closed without sharing; anything else falls back to copying
  }
  sayCopied(null);
  let copied = true;
  try { await navigator.clipboard.writeText(url); } catch (e) { copied = false; }
  if (S.article !== id) return;
  $("#shareLink")?.remove();
  shareByHand = copied ? null : id;
  if (copied) return sayCopied(id);
  $("#article .by-row")?.insertAdjacentHTML("afterend", shareLinkHTML(id));
  selectShareUrl();
}

/** The article itself (shared by Developing and Articles views, and swapped in place on live updates). */
function articleHTML(a) {
  const isNotice = a.kind === "notice";
  const newer = isNotice && a.supersededBy && (S.stories || []).find(s => s.id === a.supersededBy);
  const developing = a.kind === "article" && a.stage === "developing";
  // A version 1 story has never changed, whatever its last-written time says
  const changed = a.version > 1 && a.lastUpdate;
  // A retired notice whose label doesn't say how it ended: its last update isn't news, and a line sends readers to the source
  const stopped = isNotice && a.stage === "archived" && a.statusLabel === "No longer updated";
  const showUpdate = (developing || isNotice) && changed && a.updateNote && !newer && !stopped;
  const mod = S.me && S.me.role === "moderator";
  const src = sourceOf(a.source), doc = isNotice ? "notice" : "release";
  // Notices' points were always actions. An older article's stay at the bottom as "what this means"
  const actions = a.actions && a.actions.length ? a.actions : isNotice ? a.means : [];
  const oldMeans = !isNotice && a.means.length ? `<h2 class="means-h">What this means for you</h2><ul>${a.means.map(p => `<li>${linkify(p)}</li>`).join("")}</ul>` : "";
  const facts = a.facts.length ? `<dl class="facts">${a.facts.map(f => `<dt>${esc(f.k)}</dt><dd>${linkify(f.v)}</dd>`).join("")}</dl>` : "";
  const kicker = isNotice
    ? src.label + (a.statusLabel ? " · " + esc(a.statusLabel) : "")
    : (developing ? "Developing · " : "") + (a.section && a.section !== "City Hall" ? esc(a.section) + " · " : "") + esc(a.area || "Halifax");
  const byline = `<p class="byline"><span>${a.author ? `<button type="button" class="by-link" data-user="${esc(a.author.id)}">${esc(a.author.name)}</button>, AI journalist · ` : ""}${storyDate(a.publishedAt)}${isNotice ? "" : ` · ${readTime(a)} min read`}${changed ? ` · Updated ${storyDate(a.lastUpdate)}, ${hm(a.lastUpdate)}` : ""}</span> <span>Written by AI from <a href="${esc(a.source)}" target="_blank" rel="noopener">${src.whose} ${doc}</a>${isNotice ? ", facts only" : ""}</span></p>`;
  // Published stories get Share beside the byline, and articles the like heart too. Notices have no heart: they're facts to
  // act on, with no chat or comments, and a like count would read as an opinion about an emergency notice. Drafts aren't
  // public yet, so they have neither.
  const published = a.stage === "developing" || a.stage === "archived";
  const stage = a.stage === "developing" ? "archived" : "developing"; // where the moderator's button moves it
  const stageLabel = isNotice ? (stage === "archived" ? "Stop updating (moves to Earlier)" : "Make current again")
    : stage === "archived" ? "Move to Articles (closes and clears the chat)" : "Move back to Developing";
  // A retired notice that ended or was replaced would stay under Earlier, so it isn't offered "Make current again"
  const canMove = published && (!isNotice || a.stage === "developing" || (stopped && noticeSeverity({ ...a, stage: "developing" }, noticeType(a)) !== "resolved"));
  return `
    <article>
      <div class="kicker${isNotice ? " notice" : ""}">${kicker}</div>
      <h1>${esc(a.headline)}</h1>
      ${a.dek ? `<p class="dek">${esc(a.dek)}</p>` : ""}
      ${published ? `<div class="by-row">${byline}<div class="by-acts">${isNotice ? "" : likeButton(a)}${shareButton(a)}</div></div>${shareByHand === a.id ? shareLinkHTML(a.id) : ""}` : byline}
      ${showUpdate ? `<div class="updated-banner"><b>Latest update</b> · ${esc(ago(a.lastUpdate))}: ${esc(a.updateNote)}</div>` : ""}
      ${stopped && !newer ? `<div class="updated-banner stopped">We've stopped updating this notice. Check <a href="${esc(a.source)}" target="_blank" rel="noopener">the original</a> for the latest.</div>` : ""}
      ${newer ? `<button type="button" class="banner" data-article="${esc(newer.id)}"><b>There's a newer update.</b> <span>${esc(newer.headline)} →</span></button>` : ""}
      ${actions.length ? `<section class="todo"><h2>What to do</h2><ul>${actions.map(p => `<li>${linkify(p)}</li>`).join("")}</ul></section>` : ""}
      ${isNotice ? facts : ""}
      <div class="body">
        ${a.body.map(bodyLine).join("")}
        ${oldMeans}
      </div>
      ${!isNotice && facts ? `<section class="key-details"><h2>Key details</h2>${facts}</section>` : ""}
      <div class="source">If anything here differs from <a href="${esc(a.source)}" target="_blank" rel="noopener">the original ${doc} on ${esc(hostOf(a.source))}</a>, the original is right.</div>
      ${a.author ? `<button type="button" class="author-card" data-user="${esc(a.author.id)}" aria-label="${esc(a.author.name)}'s profile">${avatar({ id: a.author.id, name: a.author.name })}<span><b>${esc(a.author.name)}</b><span class="ac-bio">${esc(a.author.bio)}</span><span class="ac-more">See all of ${esc(a.author.name.split(" ")[0])}'s stories →</span></span></button>` : ""}
      ${mod && canMove ? `<div class="stage-tools">Moderator: <button type="button" id="stageBtn" data-stage="${stage}">${stageLabel}</button></div>` : ""}
    </article>`;
}

async function fetchStory(id) {
  const a = (await getJSON("/api/stories/" + encodeURIComponent(id))).story;
  S.full[id] = a;
  // Keep the home list in step with what this page now knows
  if (S.stories) { const i = S.stories.findIndex(s => s.id === id); if (i >= 0) S.stories[i] = { ...S.stories[i], ...a }; }
  return a;
}

/** keepLink: a live update, not a visit, so a link shown to copy by hand stays. */
async function renderArticle(keepLink = false) {
  const v = $("#article");
  const id = S.article;
  // Opened from a post's comment button: land at the comments once they've rendered (an article only; never on a later
  // render of the same story)
  const toComments = S.toComments === id;
  S.toComments = null;
  if (!keepLink) shareByHand = null;
  v.classList.remove("wide");
  // Empty the page first, so a chat from before is gone for applyChatState (and the phone tab bar is back) whatever this
  // story turns out to be; a developing one puts its chat in below and calls it again
  v.innerHTML = "";
  applyChatState();
  let a = S.full[id];
  if (!a) {
    v.innerHTML = `${back()}<div class="msg" style="margin-top:20px">Loading…</div>`;
    try { a = await fetchStory(id); }
    catch (e) { if (S.article === id) v.innerHTML = `${back()}<div class="msg" style="margin-top:20px">This story isn't available.</div>`; return; }
    if (S.article !== id) return;
  }

  if (a.kind === "skip") {
    v.innerHTML = `${back()}
      <article>
        <div class="kicker">${esc(a.section)}</div>
        <h1>${esc(a.headline)}</h1>
        <div class="byline"><span>Announcement from the Halifax Regional Municipality</span><span>${fullDate(a.publishedAt)}</span></div>
        <div class="body"><p style="color:var(--muted)">We haven't written this one up${a.reason ? ": " + esc(a.reason.toLowerCase()) : ""}.</p></div>
        <div class="source">Source and full text: <a href="${esc(a.source)}" target="_blank" rel="noopener">original release on halifax.ca</a>.</div>
      </article>`;
    window.scrollTo({ top: 0 }); return;
  }

  if (a.kind === "notice") {
    v.innerHTML = `<div class="room"><div>${back(a)}${articleHTML(a)}<p class="closed">Chat and comments are off for notices. For emergencies, follow official channels and sign up for hfxALERT at <a href="https://halifax.ca/hfxalert" target="_blank" rel="noopener">halifax.ca/hfxalert</a>.</p><div id="alertOffer"></div></div></div>`;
    // Readers are offered alerts after opening a notice, never on a first visit to the site
    lazy("/alerts.js").then(() => { const o = $("#alertOffer"); if (o) window.THAlerts.offer(o); }).catch(() => {});
    wireStageTools(); window.scrollTo({ top: 0 }); return;
  }

  // ---- Articles: no live chat; threaded comments below ----
  if (a.stage !== "developing") {
    leaveRoom();
    v.innerHTML = `<div class="room"><div id="articleCol">${back(a)}${articleHTML(a)}</div></div>
      <section class="comments-sec" aria-labelledby="cmH">
        <div class="c-head2"><h2 id="cmH">Comments</h2><span id="cmCount"></span></div>
        <div id="cmCompose"></div>
        <ul class="cthread" id="cmList"><li class="msg" style="border:0">Loading comments…</li></ul>
      </section>`;
    wireStageTools();
    window.scrollTo({ top: 0 });
    loadComments(id, toComments);
    return;
  }

  // ---- Developing: article plus the docked live chat ----
  v.classList.add("wide");
  v.innerHTML = `<div class="room">
    <div id="articleCol">${back(a)}${articleHTML(a)}</div>
    <aside class="chat glass" id="chat" aria-label="Live chat about this story">
      <div class="chat-head" id="chatHead">
        <span class="grab" aria-hidden="true"></span>
        <h2>Live chat</h2>
        <span class="here" id="here"></span>
        <button type="button" class="chat-toggle" id="chatToggle" aria-controls="chat">
          <svg class="side" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6l6 6-6 6M19 5v14" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <svg class="down" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 15l6-6 6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
      </div>
      <div class="msgs" id="msgs" aria-live="polite"><div class="chat-empty">Connecting…</div></div>
      <div class="typing" id="typing"></div>
      <div class="chat-err" id="chatErr" hidden></div>
      <div id="composerSlot"></div>
    </aside>
    <button type="button" class="chat-reopen glass" id="chatReopen" hidden><span class="dot-live" aria-hidden="true"></span>Live chat <span class="n" id="reopenN"></span></button>
  </div>`;
  renderComposer();
  wireChat(v);
  wireStageTools();
  applyChatState();
  window.scrollTo({ top: 0 });
  connectRoom(id);
}

/** The newsroom updated the article: swap it in place without touching the chat. */
async function refreshArticleInPlace(id) {
  let a;
  try { a = await fetchStory(id); } catch (e) { return; }
  const col = $("#articleCol");
  if (S.current !== "article" || S.article !== id || !col) return;
  const linkFocused = shareUrlFocused();
  col.innerHTML = back(a) + articleHTML(a);
  if (linkFocused) selectShareUrl({ preventScroll: true });
  wireStageTools();
  const art = col.querySelector("article");
  if (art) { art.classList.remove("flash-update"); void art.offsetWidth; art.classList.add("flash-update"); }
}

/** The story moved to Articles while open: reload it as an article with comments. */
async function storyClosed(id) {
  leaveRoom();
  delete S.full[id];
  if (S.current !== "article" || S.article !== id) return;
  const linkFocused = shareUrlFocused();
  await renderArticle(true);
  // Only if focus hasn't gone anywhere else while the story loaded
  if (linkFocused && document.activeElement === document.body) selectShareUrl({ preventScroll: true });
}

function wireStageTools() {
  const b = $("#stageBtn");
  if (!b) return;
  b.addEventListener("click", async () => {
    b.disabled = true;
    const r = await fetch(`/api/stories/${encodeURIComponent(S.article)}/stage`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stage: b.dataset.stage }),
    });
    if (!r.ok) { b.disabled = false; return; }
    const id = S.article;
    delete S.full[id];
    leaveRoom();
    await loadStories();
    if (S.current === "article" && S.article === id) renderArticle();
  });
}

// ---------- Comments (Articles) ----------
const CM = { list: [], replyTo: null, armed: null, armedTimer: null };
/** land: bring the Comments heading into view and focus it once they've rendered, or once they've failed to (a post's
 *  comment button). Focus goes to the heading, not the text box, so no phone keyboard opens. */
async function loadComments(id, land = false) {
  try { CM.list = (await getJSON(`/api/stories/${encodeURIComponent(id)}/comments`)).comments; }
  catch (e) { if ($("#cmList")) $("#cmList").innerHTML = `<li class="msg" style="border:0">Couldn't load comments.</li>`; if (land) landAtComments(id); return; }
  if (S.article === id) renderComments();
  if (land) landAtComments(id);
}
function landAtComments(id) {
  const h = $("#cmH");
  if (S.current !== "article" || S.article !== id || !h) return;
  h.tabIndex = -1;
  h.scrollIntoView({ block: "start" });
  h.focus({ preventScroll: true });
}
function composeHTML(kind) {
  return `<div class="c-compose" data-kind="${kind}">
    ${avatar({ id: S.me.id, name: S.me.name, avatar: S.me.avatarUrl })}
    <div>
      <label class="sr" for="cm-${kind}">${kind === "reply" ? "Reply" : "Comment"}</label>
      <textarea id="cm-${kind}" maxlength="2000" placeholder="${kind === "reply" ? "Write a reply…" : "Add a comment…"}"></textarea>
      <div class="row2"><span id="cmErr-${kind}"></span><button type="button" class="btn primary" disabled>${kind === "reply" ? "Reply" : "Comment"}</button></div>
    </div></div>`;
}
function commentHTML(c, replies) {
  const mine = S.me && c.uid === S.me.id, mod = S.me && S.me.role === "moderator";
  const acts = [];
  if (replies && S.me && !S.me.banned) acts.push(`<button type="button" data-reply="${esc(c.id)}">Reply</button>`);
  if (mine || mod) acts.push(CM.armed === c.id
    ? `<button type="button" class="danger" data-cdel="${esc(c.id)}">${mine ? "Delete" : "Remove"} for good</button>`
    : `<button type="button" data-cdel="${esc(c.id)}">${mine ? "Delete" : "Remove"}</button>`);
  else if (S.me && !S.me.banned) acts.push(reported.has(c.id) ? `<span>Reported</span>`
    : `<button type="button" data-crep="${esc(c.id)}">${CM.armed === "r:" + c.id ? "Report to a moderator?" : "Report"}</button>`);
  return `<div class="cm">
      ${avatar({ id: c.uid, name: c.name, avatar: c.avatar })}
      <div>
        <div class="who"><b>${esc(mine ? "You" : c.name || "Someone")}</b> <span>· ${ago(c.at)}</span></div>
        <p>${esc(c.text)}</p>
        <div class="acts">${acts.join("")}</div>
      </div>
    </div>`;
}
function renderComments() {
  if (!$("#cmList")) return; // the story went back to developing while a request or timer ran: no comments section to fill
  const tops = CM.list.filter(c => !c.parentId);
  const total = CM.list.length;
  $("#cmCount").textContent = `${total} ${total === 1 ? "comment" : "comments"}`;
  $("#cmCompose").innerHTML = !S.me ? `<div class="chat-note" style="padding:14px 0"><a href="#profile">Sign in or create an account</a> to comment.</div>`
    : S.me.banned ? `<div class="chat-note" style="padding:14px 0">Your account can't post right now.</div>` : composeHTML("top");
  $("#cmList").innerHTML = tops.map(c => {
    const replies = CM.list.filter(r => r.parentId === c.id);
    return `<li>${commentHTML(c, true)}
      ${replies.length || CM.replyTo === c.id ? `<ul class="creplies">${replies.map(r => `<li>${commentHTML(r, false)}</li>`).join("")}
        ${CM.replyTo === c.id ? `<li>${composeHTML("reply")}</li>` : ""}</ul>` : ""}</li>`;
  }).join("") || `<li class="msg" style="border:0">No comments yet. Start the conversation.</li>`;
  wireComments();
}
function wireComments() {
  document.querySelectorAll(".c-compose").forEach(box => {
    const ta = box.querySelector("textarea"), btn = box.querySelector(".btn"), kind = box.dataset.kind;
    ta.addEventListener("input", () => { btn.disabled = !ta.value.trim(); });
    btn.addEventListener("click", async () => {
      const text = ta.value.trim();
      if (!text) return;
      btn.disabled = true;
      const r = await fetch(`/api/stories/${encodeURIComponent(S.article)}/comments`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, parentId: kind === "reply" ? CM.replyTo : null }),
      }).catch(() => null);
      const d = r ? await r.json().catch(() => ({})) : {};
      if (!r || !r.ok) { $("#cmErr-" + kind).textContent = d.error || "That didn't post. Try again."; btn.disabled = false; return; }
      CM.list.push(d.comment);
      CM.replyTo = null;
      renderComments();
    });
  });
  document.querySelectorAll("[data-reply]").forEach(b => b.addEventListener("click", () => {
    CM.replyTo = CM.replyTo === b.dataset.reply ? null : b.dataset.reply;
    renderComments();
    const ta = $("#cm-reply"); if (ta) ta.focus();
  }));
  document.querySelectorAll("[data-crep]").forEach(b => b.addEventListener("click", async () => {
    const id = b.dataset.crep;
    if (CM.armed !== "r:" + id) {
      CM.armed = "r:" + id; clearTimeout(CM.armedTimer);
      CM.armedTimer = setTimeout(() => { CM.armed = null; renderComments(); }, 4000);
      return renderComments();
    }
    CM.armed = null;
    const err = await sendReport("comment", id);
    if (err) { b.textContent = err; return; }
    reported.add(id);
    renderComments();
  }));
  document.querySelectorAll("[data-cdel]").forEach(b => b.addEventListener("click", async () => {
    const id = b.dataset.cdel;
    if (CM.armed !== id) {
      CM.armed = id; clearTimeout(CM.armedTimer);
      CM.armedTimer = setTimeout(() => { CM.armed = null; renderComments(); }, 4000);
      return renderComments();
    }
    CM.armed = null;
    const r = await fetch(`/api/comments/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    if (r && r.ok) CM.list = CM.list.filter(c => c.id !== id && c.parentId !== id);
    renderComments();
  }));
}

export { articleHTML, fetchStory, renderArticle, refreshArticleInPlace, storyClosed, wireStageTools, loadComments, shareStory };
