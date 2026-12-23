export interface StoryRow {
  id: string; kind: string; status: string; section: string; area: string; headline: string; dek: string;
  facts: string; body: string; means: string; actions: string; status_label: string; superseded_by: string | null;
  read_min: number; reason: string; source_url: string; published_at: string; version: number; updated_at: string;
  message_count: number | null; here_now: number | null;
  stage: string; developing_since: string | null; archived_at: string | null; last_newsroom_update: string | null; update_note: string;
  comment_count: number; last_comment_at: number | null;
  author_id: string | null; author_name: string | null; author_bio: string | null;
  starts_at: string | null; ends_at: string | null;
}

// Labels that already say how a notice ended (covers RESOLVED in public/views/notices.js)
const SAYS_ENDED = /\b(lifted|final update|resolved|reopened|located|cancell?ed|ended|over|restored|completed)\b/i;

/** Whether a label says the whole thing ended. "Partially reopened" and "Not yet lifted" don't. */
export const saysEnded = (label: string) =>
  (SAYS_ENDED.test(label) || /\bfound\b/i.test(label)) && !/\b(not|partial(ly)?|partly|some|most|nearly|almost|yet|will|to be|expected|until)\b/i.test(label);

/** A notice we've stopped updating (src/notice-retire.ts). It says nothing about whether the thing itself is over. */
export const RETIRED_LABEL = "No longer updated";
export const isRetired = (s: { kind: string; stage: string }) => s.kind === "notice" && s.stage === "archived";

/** The label readers see. We know a notice's schedule, not what really happened, so it never says work began or finished. */
export function labelNow(stored: string, startsAt: string | null | undefined, endsAt: string | null | undefined, now: number, retired = false) {
  if (retired) return saysEnded(stored) ? stored : RETIRED_LABEL;
  if (SAYS_ENDED.test(stored)) return stored;
  // A missing or unparseable time is NaN, and every comparison with NaN is false
  const start = Date.parse(startsAt ?? ""), end = Date.parse(endsAt ?? "");
  if (now >= end) return "Scheduled time over";
  if (/^\s*upcoming\s*$/i.test(stored) && now >= start && now < end) return "Scheduled";
  return stored;
}

export const storyOut = (r: StoryRow, full = false) => ({
  id: r.id, kind: r.kind, status: r.status, section: r.section, area: r.area,
  headline: r.headline, dek: r.dek, statusLabel: labelNow(r.status_label, r.starts_at, r.ends_at, Date.now(), isRetired(r)), supersededBy: r.superseded_by,
  startsAt: r.starts_at ?? null, endsAt: r.ends_at ?? null,
  readMin: r.read_min, reason: r.reason, source: r.source_url, publishedAt: r.published_at,
  version: r.version, updatedAt: r.updated_at,
  stage: r.stage, developingSince: r.developing_since || r.published_at, archivedAt: r.archived_at,
  lastUpdate: r.last_newsroom_update, updateNote: r.update_note,
  comments: { count: r.comment_count ?? 0, lastAt: r.last_comment_at },
  room: { messages: r.message_count ?? 0, here: r.here_now ?? 0 },
  author: r.author_id && r.author_name ? { id: r.author_id, name: r.author_name, bio: r.author_bio || "" } : null,
  ...(full ? { facts: JSON.parse(r.facts), body: JSON.parse(r.body), means: JSON.parse(r.means), actions: JSON.parse(r.actions) } : {}),
});

const STORY_COLUMNS = `
  SELECT s.*, rs.message_count, rs.here_now,
         au.name AS author_name, au.bio AS author_bio,
         (SELECT COUNT(*) FROM comments c WHERE c.story_id = s.id AND c.deleted = 0) AS comment_count,
         (SELECT MAX(created_at) FROM comments c WHERE c.story_id = s.id AND c.deleted = 0) AS last_comment_at`;

const STORY_FROM = `
    FROM stories s
    LEFT JOIN room_stats rs ON rs.story_id = s.id
    LEFT JOIN users au ON au.id = s.author_id`;

export const STORY_SELECT = `${STORY_COLUMNS}${STORY_FROM}`;

/** STORY_SELECT with more columns after the shared ones, e.g. the likes columns only the feed and story page carry. */
export const storySelectWith = (columns: string) => `${STORY_COLUMNS},
         ${columns}${STORY_FROM}`;
