// The landing page's one script (/welcome). It fills "Right now in Halifax" from the device feed (/api/device/v1, see
// docs/DEVICE-FEED.md): Environment Canada's warnings and the urgent notices, then the weather, and asks again every 5
// minutes while the page is showing. Everything is drawn as text, never as markup. It sets no cookie and stores nothing.
// Without it the page still works; the block then says it needs JavaScript and links to the sources.
(() => {
  "use strict";
  const FEED = "/api/device/v1";
  const EVERY = 5 * 60 * 1000;
  const EC = "https://weather.gc.ca/", HFXALERT = "https://halifax.ca/hfxalert";
  const MONTHS = ["Jan.", "Feb.", "March", "April", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];

  const live = document.getElementById("wlLive"), wx = document.getElementById("wlWx"), checked = document.getElementById("wlChecked");
  const year = document.getElementById("wlYear");
  if (!live || !wx || !checked) return;

  // ---------- drawing, as text only ----------
  /** An element with attributes and children; strings become text nodes, so nothing is ever read as markup. */
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) e.setAttribute(k, String(v));
    for (const k of kids) if (k != null && k !== "") e.append(typeof k === "string" ? document.createTextNode(k) : k);
    return e;
  }
  const out = (href, text) => el("a", { href, target: "_blank", rel: "noopener" }, text);
  const txt = v => (typeof v === "string" ? v : "");

  // ---------- times: the feed gives Halifax's own wall clock, so no time zone rules are needed ----------
  const WALL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;
  /** "10:30 a.m.", "2 p.m.", "noon" or "midnight", from hours and minutes. */
  function clock(h, m) {
    if (h === 12 && !m) return "noon";
    if (h === 0 && !m) return "midnight";
    return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "a.m." : "p.m."}`;
  }
  /** A feed time as words: just the time on `today` (YYYY-MM-DD), otherwise "Dec. 18, 7 p.m.". "" when it isn't one. */
  function when(iso, today) {
    const m = WALL.exec(txt(iso));
    if (!m) return "";
    const t = clock(Number(m[4]), Number(m[5]));
    return iso.slice(0, 10) === today ? t : `${MONTHS[Number(m[2]) - 1] || ""} ${Number(m[3])}, ${t}`;
  }
  /** Halifax's date now, YYYY-MM-DD: a time on another day is shown with its date, so nothing old reads as today's. */
  function todayInHalifax() {
    try { return new Date().toLocaleDateString("en-CA", { timeZone: "America/Halifax" }); } catch (e) { return ""; }
  }
  /** Halifax's clock now, for when the feed couldn't be read. */
  function nowInHalifax() {
    try {
      const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Halifax", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        .formatToParts(new Date()).map(x => [x.type, x.value]));
      return clock(Number(p.hour), Number(p.minute));
    } catch (e) { return ""; }
  }
  const stamp = (iso, words) => el("time", { class: "stamp", datetime: iso }, words);

  // ---------- the model: what the block says, compared before anything is redrawn ----------
  /** A list from the feed, or null when we don't know (null, missing, or not a list). */
  const listOrNull = v => (Array.isArray(v) ? v : null);

  function model(d) {
    const today = todayInHalifax();
    const warnings = listOrNull(d.warnings), notices = listOrNull(d.notices);
    return {
      warnings: warnings && warnings.filter(w => w && typeof w === "object").map(w => ({
        kind: txt(w.kind) || "Alert", title: txt(w.title) || "Weather alert", until: txt(w.until), untilWords: w.until ? when(w.until, today) : "",
      })),
      notices: notices && notices.filter(n => n && typeof n === "object" && n.urgent === true).map(n => ({
        id: txt(n.id), label: txt(n.status) || txt(n.section) || "Notice", headline: txt(n.headline) || "Urgent notice", at: txt(n.publishedAt), atWords: when(n.publishedAt, today),
      })),
    };
  }

  // ---------- the live block ----------
  function warningRow(w) {
    const tone = w.kind === "Warning" ? "warn" : "caution";
    return el("a", { class: "feed-row", href: EC, target: "_blank", rel: "noopener" },
      el("span", { class: `pill ${tone}` }, w.kind),
      el("span", { class: "tt" }, w.title, el("span", { class: "sr-only" }, ", on Environment Canada")),
      w.untilWords ? stamp(w.until, `Until ${w.untilWords}`) : null);
  }
  function noticeRow(n) {
    const inner = [el("span", { class: "pill" }, n.label), el("span", { class: "tt" }, n.headline), n.atWords ? stamp(n.at, n.atWords) : null];
    // Story links are built from the id alone, encoded; nothing in the feed is used as an address
    return n.id ? el("a", { class: "feed-row", href: `/#article-${encodeURIComponent(n.id)}` }, ...inner) : el("div", { class: "feed-row" }, ...inner);
  }
  const msg = (...kids) => el("p", { class: "wl-msg" }, ...kids);

  function drawLive(m) {
    const kids = [];
    if (m.warnings && m.notices && !m.warnings.length && !m.notices.length) {
      kids.push(msg("No weather warnings or urgent notices right now."));
    } else {
      kids.push(el("h3", {}, "Weather warnings"));
      if (!m.warnings) kids.push(msg("Weather warnings couldn't be checked just now. See ", out(EC, "Environment Canada"), "."));
      else if (!m.warnings.length) kids.push(msg("No weather warnings right now."));
      else kids.push(el("div", { class: "feed" }, ...m.warnings.map(warningRow)));
      kids.push(el("h3", {}, "Urgent notices"));
      if (!m.notices) kids.push(msg("Urgent notices couldn't be checked just now. See ", out(HFXALERT, "hfxALERT"), "."));
      else if (!m.notices.length) kids.push(msg("No urgent notices right now."));
      else kids.push(el("div", { class: "feed" }, ...m.notices.map(noticeRow)));
    }
    return kids;
  }
  function drawFailed() {
    return [msg("We couldn't check for weather warnings and urgent notices just now. Check ", out(EC, "Environment Canada"), " and ", out(HFXALERT, "hfxALERT"), " directly.")];
  }

  function drawWeather(w, today) {
    if (!w || typeof w !== "object" || !Number.isFinite(w.tempC)) return null;
    const cond = txt(w.condition), feels = Number.isFinite(w.feelsLikeC) ? w.feelsLikeC : null, at = when(w.observedAt, today);
    const about = `${cond ? cond + ", " : ""}${w.tempC}°C${feels != null ? `, feels like ${feels}°C` : ""}. Environment Canada${at ? ", " + at : ""}`;
    return el("div", { class: "feed" }, el("a", { class: "feed-row", href: EC, target: "_blank", rel: "noopener", "aria-label": about },
      el("span", { class: "pill" }, `${w.tempC}°C`),
      el("span", { class: "tt" }, feels != null ? `${cond ? cond + ", feels like " : "Feels like "}${feels}°C` : cond || "Current conditions"),
      at ? stamp(txt(w.observedAt), at) : null));
  }

  // The live region announces a change once; an answer that says the same thing leaves it alone
  let said = "", good = false, lastGood = null, lastAt = "";
  function setLive(key, kids) {
    if (key === said) return;
    said = key;
    live.replaceChildren(...kids);
  }

  let busy = false, last = 0, timer = 0;
  async function check() {
    if (busy) return;
    busy = true;
    last = Date.now();
    let d = null;
    // Offline, say so at once rather than wait for the request to give up; the online event checks again
    if (navigator.onLine !== false) try {
      const ctl = typeof AbortController === "function" ? new AbortController() : null;
      const stop = ctl ? setTimeout(() => ctl.abort(), 15000) : 0;
      const r = await fetch(FEED, { headers: { accept: "application/json" }, credentials: "omit", signal: ctl ? ctl.signal : undefined });
      clearTimeout(stop);
      if (r.ok) d = await r.json();
    } catch (e) { d = null; }
    busy = false;
    if (d && typeof d === "object" && d.v === 1) {
      const today = todayInHalifax(), m = model(d);
      lastGood = d;
      setLive(JSON.stringify(m), drawLive(m));
      const w = drawWeather(d.weather, today);
      wx.replaceChildren(...(w ? [el("h3", { class: "sr-only" }, "Weather"), w] : []));
      lastAt = WALL.test(txt(d.generatedAt)) ? d.generatedAt : "";
      const at = lastAt ? when(lastAt, today) : nowInHalifax();
      checked.textContent = at ? `Checked at ${at}` : "";
      good = true;
    } else if (good) {
      // Keep the last good answer, with its age. Its times are drawn again against today's date, so after midnight they say
      // which day they were
      const m = model(lastGood);
      setLive(JSON.stringify(m), drawLive(m));
      const now = nowInHalifax(), at = lastAt ? when(lastAt, todayInHalifax()) : "";
      checked.textContent = `${at ? `Checked at ${at}${/\.$/.test(at) ? "" : "."} ` : ""}Couldn't check again${now ? " at " + now : ""}.`;
    } else {
      setLive("failed", drawFailed());
      wx.replaceChildren();
      const now = nowInHalifax();
      checked.textContent = now ? `Tried at ${now}` : "";
    }
    schedule();
  }

  /** The next check: 5 minutes after the last, and only while the page is showing. Coming back to it after longer checks at once. */
  function schedule() {
    clearTimeout(timer);
    if (document.visibilityState === "hidden") return;
    timer = setTimeout(check, Math.max(0, last + EVERY - Date.now()));
  }
  document.addEventListener("visibilitychange", schedule);
  window.addEventListener("online", () => { last = 0; schedule(); });
  // A tapped push alert, when this tab was the one open: go where it points, as the app does
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", e => { if (e.data && e.data.t === "go" && typeof e.data.url === "string" && new URL(e.data.url, location.href).origin === location.origin) location.href = e.data.url; });

  if (year) year.textContent = String(new Date().getFullYear());
  // From here the block is live: it says "Checking" once, then each change in what it says
  live.replaceChildren(msg("Checking for weather warnings and urgent notices…"));
  live.setAttribute("aria-live", "polite");
  check();
})();
