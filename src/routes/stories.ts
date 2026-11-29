import { currentUser } from "../auth";
import { Env, json } from "../env";
import { likeRoutes, LIKES_COLUMNS, LikesColumns, likesOut } from "./likes";
import { StoryRow, storyOut, storySelectWith } from "./story-rows";

type LikedStoryRow = StoryRow & LikesColumns;

// The likes columns sit in the story query itself, so every story served carries its own count (job #130)
const LIKED_STORY_SELECT = storySelectWith(LIKES_COLUMNS);

export async function storyRoutes(req: Request, env: Env, url: URL): Promise<Response | null> {
  const liked = await likeRoutes(req, env, url);
  if (liked) return liked;

  const path = url.pathname;

  if (path === "/api/stories") {
    const u = await currentUser(req, env);
    const rows = await env.DB.prepare(`${LIKED_STORY_SELECT} WHERE s.stage IN ('developing', 'archived') ORDER BY s.published_at DESC LIMIT 200`)
      .bind(u?.id ?? null).all<LikedStoryRow>();
    return json({ stories: rows.results.map(r => ({ ...storyOut(r), likes: likesOut(r) })) });
  }

  const one = path.match(/^\/api\/stories\/([A-Za-z0-9_.~-]{1,200})$/);
  if (one) {
    const u = await currentUser(req, env);
    const r = await env.DB.prepare(`${LIKED_STORY_SELECT} WHERE s.id = ? AND s.stage IN ('developing', 'archived')`)
      .bind(u?.id ?? null, one[1]).first<LikedStoryRow>();
    if (!r) return json({ error: "Not found" }, { status: 404 });
    return json({ story: { ...storyOut(r, true), likes: likesOut(r) } });
  }

  return null;
}
