import { allow, currentUser, originMatches } from "../auth";
import { Env, json } from "../env";

/** A story's likes as the API shows them: how many, and whether this reader is one of them. */
export interface Likes { count: number; mine: boolean }

const LIKES_SQL = "SELECT COUNT(*) AS n, MAX(user_id = ?) AS mine FROM story_likes WHERE story_id = ?";
type LikesRow = { n: number; mine: number | null };
// MAX is NULL when the story has no likes, or when nobody is signed in (user_id = NULL is NULL)
const toLikes = (r: LikesRow | null | undefined): Likes => ({ count: r?.n ?? 0, mine: r?.mine === 1 });

const likesStmt = (env: Env, storyId: string, userId: string | null) => env.DB.prepare(LIKES_SQL).bind(userId, storyId);

/** One story's likes. `userId` is the signed-in reader, or null. */
export async function likesFor(env: Env, storyId: string, userId: string | null): Promise<Likes> {
  return toLikes(await likesStmt(env, storyId, userId).first<LikesRow>());
}

/** Every liked story in the feed, in one grouped statement: rows of story_id, n and mine. Stories with no likes have no row. */
export const feedLikesStmt = (env: Env, userId: string | null) => env.DB.prepare(
  // The subquery must match the feed query in routes/stories.ts: same stages, same order, same limit
  `SELECT story_id, COUNT(*) AS n, MAX(user_id = ?) AS mine
     FROM story_likes
    WHERE story_id IN (SELECT id FROM stories WHERE stage IN ('developing', 'archived') ORDER BY published_at DESC LIMIT 200)
    GROUP BY story_id`,
).bind(userId);

export type FeedLikesRow = { story_id: string; n: number; mine: number | null };

/** Likes for a feed story from the grouped rows, keyed by story id. */
export const feedLikes = (rows: Map<string, FeedLikesRow>, storyId: string): Likes => toLikes(rows.get(storyId));

const LIKE_LIMIT = 120, LIKE_WINDOW_MS = 3_600_000;

/** PUT likes a story and DELETE takes the like back. Both are idempotent and answer with the new count. */
export async function likeRoutes(req: Request, env: Env, url: URL): Promise<Response | null> {
  const m = url.pathname.match(/^\/api\/stories\/([A-Za-z0-9_.~-]{1,200})\/like$/);
  if (!m) return null;
  const storyId = m[1];

  if (req.method !== "PUT" && req.method !== "DELETE") return json({ error: "Method not allowed" }, { status: 405, headers: { allow: "PUT, DELETE" } });
  // Before any database call, and with no content type needed: neither method sends a body
  if (!originMatches(req, url)) return json({ error: "Bad request" }, { status: 400 });
  const u = await currentUser(req, env);
  if (!u) return json({ error: "Sign in to like stories." }, { status: 401 });
  if (u.banned) return json({ error: "Your account can't like stories right now." }, { status: 403 });
  // Articles only, of the stories GET /api/stories/:id serves: notices and skip items can't be liked
  const story = await env.DB.prepare("SELECT 1 FROM stories WHERE id = ? AND stage IN ('developing', 'archived') AND kind = 'article'").bind(storyId).first();
  if (!story) return json({ error: "Story not found." }, { status: 404 });
  if (!(await allow(env, `like:${u.id}`, LIKE_LIMIT, LIKE_WINDOW_MS))) return json({ error: "Too many likes. Try again later." }, { status: 429 });

  const change = req.method === "PUT"
    ? env.DB.prepare("INSERT INTO story_likes (story_id, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT(story_id, user_id) DO NOTHING").bind(storyId, u.id, Date.now())
    : env.DB.prepare("DELETE FROM story_likes WHERE story_id = ? AND user_id = ?").bind(storyId, u.id);
  const [, counted] = await env.DB.batch<LikesRow>([change, likesStmt(env, storyId, u.id)]);
  return json({ likes: toLikes(counted.results[0]) });
}
