import { currentUser } from "../auth";
import { Env, json } from "../env";
import { FeedLikesRow, feedLikes, feedLikesStmt, likeRoutes, likesFor } from "./likes";
import { StoryRow, storyOut, STORY_SELECT } from "./story-rows";

export async function storyRoutes(req: Request, env: Env, url: URL): Promise<Response | null> {
  const liked = await likeRoutes(req, env, url);
  if (liked) return liked;

  const path = url.pathname;

  if (path === "/api/stories") {
    const u = await currentUser(req, env);
    // The likes statement's subquery must match this feed query (stages, order and limit): see feedLikesStmt
    const [rows, likes] = await env.DB.batch([
      env.DB.prepare(`${STORY_SELECT} WHERE s.stage IN ('developing', 'archived') ORDER BY s.published_at DESC LIMIT 200`),
      feedLikesStmt(env, u?.id ?? null),
    ]) as [D1Result<StoryRow>, D1Result<FeedLikesRow>];
    const byStory = new Map(likes.results.map(l => [l.story_id, l]));
    return json({ stories: rows.results.map(r => ({ ...storyOut(r), likes: feedLikes(byStory, r.id) })) });
  }

  const one = path.match(/^\/api\/stories\/([A-Za-z0-9_.~-]{1,200})$/);
  if (one) {
    const r = await env.DB.prepare(`${STORY_SELECT} WHERE s.id = ? AND s.stage IN ('developing', 'archived')`).bind(one[1]).first<StoryRow>();
    if (!r) return json({ error: "Not found" }, { status: 404 });
    const u = await currentUser(req, env);
    return json({ story: { ...storyOut(r, true), likes: await likesFor(env, one[1], u?.id ?? null) } });
  }

  return null;
}
