async function getJSON(url) {
  const r = await fetch(url, { credentials: "same-origin" });
  if (!r.ok) throw new Error(url + " " + r.status);
  return r.json();
}

/** Flag a chat message or comment. Returns an error to show, or "" when it went through. */
async function sendReport(kind, id) {
  const r = await fetch("/api/reports", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, id }) }).catch(() => null);
  if (r && r.ok) return "";
  const d = r ? await r.json().catch(() => ({})) : {};
  return d.error || "That report didn't go through. Try again.";
}

/** Like (on) or unlike a story. Returns { likes } with the server's new count, or { error, status } to show. */
async function setLike(id, on) {
  const r = await fetch(`/api/stories/${encodeURIComponent(id)}/like`, { method: on ? "PUT" : "DELETE", credentials: "same-origin" }).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};
  const likes = d && d.likes;
  if (r && r.ok && likes && Number.isFinite(likes.count) && typeof likes.mine === "boolean") return { likes: { count: likes.count, mine: likes.mine } };
  const status = r ? r.status : 0;
  if (d && typeof d.error === "string" && d.error) return { error: d.error, status };
  if (!navigator.onLine) return { error: "You're offline. Try again when you're back online.", status };
  return { error: "That didn't go through. Try again.", status };
}

export { getJSON, sendReport, setLike };
