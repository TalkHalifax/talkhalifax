import { describe, expect, it } from "vitest";
import { clearSessionCookie } from "../../src/auth";
import type { Env, User } from "../../src/env";
import worker from "../../src/index";
import { env, HOUR, iso, makeStory, makeUser } from "./helpers";

const ORIGIN = "https://talkhalifax.ca";
const get = (url: string, init?: RequestInit) => worker.fetch!(new Request(url, init) as never, env, {} as ExecutionContext);

function expectSecured(r: Response) {
  expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  expect(r.headers.get("x-frame-options")).toBe("DENY");
  expect(r.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  expect(r.headers.get("permissions-policy")).toBe("geolocation=(self), camera=(), microphone=()");
  expect(r.headers.get("content-security-policy-report-only")).toContain("frame-ancestors 'none'");
}

describe("security headers", () => {
  it("are on the page, the data, errors and refusals", async () => {
    for (const path of ["/", "/app.js", "/api/stories", "/auth/nothing-here", "/no-such-file"]) expectSecured(await get(ORIGIN + path));
    expectSecured(await get(`${ORIGIN}/api/stats`, { method: "POST", body: "{}" }));
  });
  it("are on redirects, which still redirect", async () => {
    const r = await get("https://talkhalifax.com/some/page");
    expect(r.status).toBe(301);
    expect(r.headers.get("location")).toBe(`${ORIGIN}/some/page`);
    expectSecured(r);
  });
  it("keep what the response already had", async () => {
    const r = await get(`${ORIGIN}/api/stories`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("application/json");
    expect((await r.json() as { stories: unknown[] }).stories).toBeInstanceOf(Array);
  });
  it("only report on the content policy for now, and leave HSTS to the zone", async () => {
    const r = await get(`${ORIGIN}/`);
    expect(r.headers.get("content-security-policy")).toBeNull();
    expect(r.headers.get("strict-transport-security")).toBeNull();
  });
  it("leave a chat's WebSocket upgrade untouched", async () => {
    await makeStory("hdr-room");
    const r = await get(`${ORIGIN}/rooms/hdr-room/ws`, { headers: { upgrade: "websocket" } });
    expect(r.status).toBe(101);
    expect(r.webSocket).toBeTruthy();
    expect(r.headers.get("x-frame-options")).toBeNull();
    r.webSocket!.accept();
    r.webSocket!.close();
  });
});

// The origin checks on the API routes that change things (PC-3, JOB-9)
const OTHER = "https://example.test";
const COOKIE = "th_session=s_origin_test";

/** The test bindings with a database that refuses every query and records that it was asked. */
function refusingDb() {
  const queries: string[] = [];
  const refuse = (what: string) => { queries.push(what); throw new Error(`Unexpected database call: ${what}`); };
  const DB = { prepare: (sql: string) => refuse(sql), batch: () => refuse("batch"), exec: (sql: string) => refuse(sql), dump: () => refuse("dump") };
  return { env: { ...env, DB } as unknown as Env, queries };
}
const call = (e: Env, url: string, init: RequestInit) => worker.fetch!(new Request(url, init) as never, e, {} as ExecutionContext);

/** Missing, another site, the literal "null", and a lookalike host that starts with the site's address. */
const BAD_ORIGINS: (string | null)[] = [null, OTHER, "null", `${ORIGIN}.example.test`];

/** A signed-in request (DELETE unless given) with each bad origin is 400, and the database is never asked anything. */
async function expectNoLookupForBadOrigins(url: string, method = "DELETE") {
  for (const origin of BAD_ORIGINS) {
    const db = refusingDb();
    const headers: Record<string, string> = origin === null ? { cookie: COOKIE } : { cookie: COOKIE, origin };
    const r = await call(db.env, url, { method, headers });
    expect(r.status, `${method} origin ${origin}`).toBe(400);
    expect(db.queries, `${method} origin ${origin}`).toEqual([]);
  }
}

/** The control: with the right origin, the session lookup reaches the refusing database (500, one sessions query). */
async function expectLookupForGoodOrigin(url: string, method = "DELETE") {
  const db = refusingDb();
  const r = await call(db.env, url, { method, headers: { cookie: COOKIE, origin: ORIGIN } });
  expect(r.status).toBe(500);
  expect(db.queries).toHaveLength(1);
  expect(db.queries[0]).toContain("FROM sessions");
}

async function signIn(id: string, over: Partial<User> = {}) {
  await makeUser(id, over);
  const sid = `s_${id}`;
  await env.DB.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(sid, id, Date.now(), Date.now() + 36e5).run();
  return `th_session=${sid}`;
}

describe("DELETE /api/me", () => {
  it("refuses a request with no origin, or from another site", async () => {
    expect((await call(env, `${ORIGIN}/api/me`, { method: "DELETE" })).status).toBe(400);
    expect((await call(env, `${ORIGIN}/api/me`, { method: "DELETE", headers: { origin: OTHER } })).status).toBe(400);
  });
  it("never looks up the session for a bad origin", async () => {
    await expectNoLookupForBadOrigins(`${ORIGIN}/api/me`);
  });
  it("does look up the session once the origin is right, so the check above would catch a swapped order", async () => {
    await expectLookupForGoodOrigin(`${ORIGIN}/api/me`);
  });
  for (const origin of [ORIGIN, "http://localhost:8787"]) {
    it(`deletes the account and clears the cookie with clearSessionCookie on ${origin}, with no content-type`, async () => {
      const cookie = await signIn(`u_del_${origin.startsWith("https") ? "live" : "local"}`);
      const url = new URL(`${origin}/api/me`);
      const r = await call(env, url.href, { method: "DELETE", headers: { origin, cookie } });
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ ok: true });
      expect(r.headers.get("set-cookie")).toBe(clearSessionCookie(url));
    });
  }
});

describe("DELETE /api/comments/:id", () => {
  it("refuses a request with no origin, or from another site", async () => {
    expect((await call(env, `${ORIGIN}/api/comments/c_1`, { method: "DELETE" })).status).toBe(400);
    expect((await call(env, `${ORIGIN}/api/comments/c_1`, { method: "DELETE", headers: { origin: OTHER } })).status).toBe(400);
  });
  it("never looks up the session for a bad origin", async () => {
    await expectNoLookupForBadOrigins(`${ORIGIN}/api/comments/c_1`);
  });
  it("does look up the session once the origin is right, so the check above would catch a swapped order", async () => {
    await expectLookupForGoodOrigin(`${ORIGIN}/api/comments/c_1`);
  });
  it("passes the origin check with the right origin and no content-type", async () => {
    const r = await call(env, `${ORIGIN}/api/comments/c_1`, { method: "DELETE", headers: { origin: ORIGIN } });
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ error: "Sign in first." });
  });
});

describe("/api/reports", () => {
  it("refuses a POST from another site before looking up the session", async () => {
    const db = refusingDb();
    const r = await call(db.env, `${ORIGIN}/api/reports`, { method: "POST", headers: { origin: OTHER, "content-type": "application/json", cookie: COOKIE }, body: "{}" });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: "Bad request" });
    expect(db.queries).toEqual([]);
  });
  it("still asks a signed-out POST from this site to sign in", async () => {
    const r = await call(env, `${ORIGIN}/api/reports`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: "{}" });
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ error: "Sign in to report." });
  });
  it("still keeps the list to moderators", async () => {
    const r = await call(env, `${ORIGIN}/api/reports`, { method: "GET" });
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ error: "Moderators only." });
  });
});

// Story likes (job #130): PUT and DELETE /api/stories/:id/like, and likes on every story the feed and story page serve
const likeUrl = (id: string) => `${ORIGIN}/api/stories/${id}/like`;
const like = (id: string, method: "PUT" | "DELETE", cookie?: string, e: Env = env) =>
  call(e, likeUrl(id), { method, headers: cookie ? { origin: ORIGIN, cookie } : { origin: ORIGIN } });
const likeRows = (storyId: string) =>
  env.DB.prepare("SELECT user_id, created_at FROM story_likes WHERE story_id = ? ORDER BY user_id").bind(storyId).all<{ user_id: string; created_at: number }>().then(r => r.results);
async function seedLike(storyId: string, userId: string) {
  await env.DB.prepare("INSERT INTO story_likes (story_id, user_id, created_at) VALUES (?, ?, ?)").bind(storyId, userId, Date.now()).run();
}
const setThrottle = (key: string, count: number, windowStart: number) =>
  env.DB.prepare("INSERT INTO auth_throttle (key, count, window_start) VALUES (?, ?, ?)").bind(key, count, windowStart).run();

type LikedStory = { id: string; likes: { count: number; mine: boolean } };
async function feed(cookie?: string): Promise<LikedStory[]> {
  const r = await call(env, `${ORIGIN}/api/stories`, cookie ? { headers: { cookie } } : {});
  expect(r.status).toBe(200);
  return (await r.json() as { stories: LikedStory[] }).stories;
}
async function oneStory(id: string, cookie?: string): Promise<LikedStory> {
  const r = await call(env, `${ORIGIN}/api/stories/${id}`, cookie ? { headers: { cookie } } : {});
  expect(r.status).toBe(200);
  return (await r.json() as { story: LikedStory }).story;
}
const likesOf = (stories: LikedStory[]) => Object.fromEntries(stories.map(s => [s.id, s.likes]));

describe("PUT and DELETE /api/stories/:id/like", () => {
  it("likes a story once, with the time in ms", async () => {
    await makeStory("lk-a");
    const cookie = await signIn("u_lk");
    const before = Date.now();
    const r = await like("lk-a", "PUT", cookie);
    const after = Date.now();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ likes: { count: 1, mine: true } });
    const rows = await likeRows("lk-a");
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe("u_lk");
    expect(rows[0].created_at).toBeGreaterThanOrEqual(before);
    expect(rows[0].created_at).toBeLessThanOrEqual(after);
  });
  it("answers the same to a second like, keeping one row and its first time", async () => {
    await makeStory("lk-a");
    const cookie = await signIn("u_lk");
    await like("lk-a", "PUT", cookie);
    const [first] = await likeRows("lk-a");
    await new Promise(res => setTimeout(res, 5));
    const r = await like("lk-a", "PUT", cookie);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ likes: { count: 1, mine: true } });
    expect(await likeRows("lk-a")).toEqual([first]);
  });
  it("takes a like back", async () => {
    await makeStory("lk-a");
    const cookie = await signIn("u_lk");
    await like("lk-a", "PUT", cookie);
    const r = await like("lk-a", "DELETE", cookie);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ likes: { count: 0, mine: false } });
    expect(await likeRows("lk-a")).toEqual([]);
  });
  it("answers a DELETE with no like the same way", async () => {
    await makeStory("lk-a");
    const cookie = await signIn("u_lk");
    const r = await like("lk-a", "DELETE", cookie);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ likes: { count: 0, mine: false } });
  });
  it("counts other readers' likes and leaves them alone", async () => {
    await makeStory("lk-a");
    await makeUser("u_lk_other");
    await seedLike("lk-a", "u_lk_other");
    const cookie = await signIn("u_lk");
    expect(await (await like("lk-a", "PUT", cookie)).json()).toEqual({ likes: { count: 2, mine: true } });
    expect(await (await like("lk-a", "DELETE", cookie)).json()).toEqual({ likes: { count: 1, mine: false } });
    expect((await likeRows("lk-a")).map(r => r.user_id)).toEqual(["u_lk_other"]);
  });
  it("asks a signed-out reader to sign in", async () => {
    await makeStory("lk-a");
    for (const method of ["PUT", "DELETE"] as const) {
      const r = await like("lk-a", method);
      expect(r.status, method).toBe(401);
      expect(await r.json()).toEqual({ error: "Sign in to like stories." });
    }
  });
  it("refuses a banned account both ways and writes nothing", async () => {
    await makeStory("lk-a");
    const cookie = await signIn("u_lk_ban", { banned: 1 });
    for (const method of ["PUT", "DELETE"] as const) {
      const r = await like("lk-a", method, cookie);
      expect(r.status, method).toBe(403);
      expect(await r.json()).toEqual({ error: "Your account can't like stories right now." });
    }
    expect(await likeRows("lk-a")).toEqual([]);
  });
  it("can't find an unknown, draft or discarded story, or a notice or skip item", async () => {
    await makeStory("lk-draft", {}, { stage: "draft" });
    await makeStory("lk-gone", {}, { stage: "discarded" });
    await makeStory("lk-notice", { kind: "notice" });
    await makeStory("lk-skip", { kind: "skip" });
    // The notice and skip item are served, so only their kind keeps them from being liked
    expect((await call(env, `${ORIGIN}/api/stories/lk-notice`, {})).status).toBe(200);
    expect((await call(env, `${ORIGIN}/api/stories/lk-skip`, {})).status).toBe(200);
    const cookie = await signIn("u_lk");
    for (const id of ["lk-nope", "lk-draft", "lk-gone", "lk-notice", "lk-skip"]) {
      for (const method of ["PUT", "DELETE"] as const) {
        const r = await like(id, method, cookie);
        expect(r.status, `${method} ${id}`).toBe(404);
        expect(await r.json()).toEqual({ error: "Story not found." });
      }
    }
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM story_likes").first<{ n: number }>())!.n).toBe(0);
  });
  it("never asks the database anything for a bad origin, either way", async () => {
    for (const method of ["PUT", "DELETE"]) await expectNoLookupForBadOrigins(likeUrl("lk-a"), method);
  });
  it("does look up the session once the origin is right, so the check above would catch a swapped order", async () => {
    for (const method of ["PUT", "DELETE"]) await expectLookupForGoodOrigin(likeUrl("lk-a"), method);
  });
  it("answers the bad-origin refusal with its exact body", async () => {
    const r = await call(env, likeUrl("lk-a"), { method: "PUT", headers: { origin: OTHER } });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: "Bad request" });
  });
  it("stops at 120 likes an hour a reader, through the like:<id> throttle", async () => {
    await makeStory("lk-a");
    const cookie = await signIn("u_lk");
    await setThrottle("like:u_lk", 120, Date.now());
    const r = await like("lk-a", "PUT", cookie);
    expect(r.status).toBe(429);
    expect(await r.json()).toEqual({ error: "Too many likes. Try again later." });
    expect(await likeRows("lk-a")).toEqual([]);
  });
  it("allows the 120th like and stops the 121st", async () => {
    await makeStory("lk-a");
    const cookie = await signIn("u_lk");
    await setThrottle("like:u_lk", 119, Date.now());
    expect((await like("lk-a", "PUT", cookie)).status).toBe(200);
    expect(await likeRows("lk-a")).toHaveLength(1);
    const r = await like("lk-a", "DELETE", cookie);
    expect(r.status).toBe(429);
    expect(await r.json()).toEqual({ error: "Too many likes. Try again later." });
    expect(await likeRows("lk-a")).toHaveLength(1);
  });
  it("starts a fresh window once the last one is over an hour old", async () => {
    await makeStory("lk-a");
    const cookie = await signIn("u_lk");
    await setThrottle("like:u_lk", 120, Date.now() - HOUR - 1000);
    const r = await like("lk-a", "PUT", cookie);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ likes: { count: 1, mine: true } });
    expect(await env.DB.prepare("SELECT count FROM auth_throttle WHERE key = 'like:u_lk'").first<{ count: number }>()).toEqual({ count: 1 });
  });
  it("answers any other method with 405 and says which it allows", async () => {
    await makeStory("lk-a");
    for (const method of ["GET", "POST", "PATCH"]) {
      const r = await call(env, likeUrl("lk-a"), { method, headers: { origin: ORIGIN } });
      expect(r.status, method).toBe(405);
      expect(await r.json()).toEqual({ error: "Method not allowed" });
      const allowed = (r.headers.get("allow") || "").split(",").map(s => s.trim());
      expect(allowed).toContain("PUT");
      expect(allowed).toContain("DELETE");
    }
  });
});

describe("likes on the feed and the story page", () => {
  async function seedThree() {
    await makeStory("lk-one", { publishedAt: iso(HOUR) });
    await makeStory("lk-two", { publishedAt: iso(2 * HOUR) }, { stage: "archived" });
    await makeStory("lk-none", { publishedAt: iso(3 * HOUR) });
    for (const id of ["u_lk_x", "u_lk_y"]) await makeUser(id);
    await seedLike("lk-one", "u_lk_x");
    await seedLike("lk-two", "u_lk_x");
    await seedLike("lk-two", "u_lk_y");
  }
  it("gives every feed story its count, and mine false when signed out", async () => {
    await seedThree();
    const stories = await feed();
    for (const s of stories) {
      expect(Number.isInteger(s.likes.count), s.id).toBe(true);
      expect(s.likes.mine, s.id).toBe(false);
    }
    expect(likesOf(stories)).toEqual({ "lk-one": { count: 1, mine: false }, "lk-two": { count: 2, mine: false }, "lk-none": { count: 0, mine: false } });
  });
  it("marks mine only on the stories the signed-in reader liked", async () => {
    await seedThree();
    const liker = await signIn("u_lk_me");
    await seedLike("lk-two", "u_lk_me");
    expect(likesOf(await feed(liker))).toEqual({ "lk-one": { count: 1, mine: false }, "lk-two": { count: 3, mine: true }, "lk-none": { count: 0, mine: false } });
    const other = await signIn("u_lk_else");
    expect(likesOf(await feed(other))).toEqual({ "lk-one": { count: 1, mine: false }, "lk-two": { count: 3, mine: false }, "lk-none": { count: 0, mine: false } });
  });
  it("gives the story page the same, signed in and out", async () => {
    await seedThree();
    const liker = await signIn("u_lk_me");
    await seedLike("lk-two", "u_lk_me");
    const other = await signIn("u_lk_else");
    expect((await oneStory("lk-two")).likes).toEqual({ count: 3, mine: false });
    expect((await oneStory("lk-two", liker)).likes).toEqual({ count: 3, mine: true });
    expect((await oneStory("lk-two", other)).likes).toEqual({ count: 3, mine: false });
    expect((await oneStory("lk-one", liker)).likes).toEqual({ count: 1, mine: false });
    expect((await oneStory("lk-none")).likes).toEqual({ count: 0, mine: false });
    expect((await oneStory("lk-none", liker)).likes).toEqual({ count: 0, mine: false });
  });
  it("still gives notices and skip items likes, at none", async () => {
    await makeStory("lk-notice", { kind: "notice" });
    await makeStory("lk-skip", { kind: "skip" });
    const cookie = await signIn("u_lk");
    for (const c of [undefined, cookie]) {
      expect(likesOf(await feed(c))).toEqual({ "lk-notice": { count: 0, mine: false }, "lk-skip": { count: 0, mine: false } });
      expect((await oneStory("lk-notice", c)).likes).toEqual({ count: 0, mine: false });
      expect((await oneStory("lk-skip", c)).likes).toEqual({ count: 0, mine: false });
    }
  });
  it("keeps the story page's 404 as it was", async () => {
    const r = await call(env, `${ORIGIN}/api/stories/lk-nope`, {});
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: "Not found" });
  });
  it("asks the database the same number of statements for 1 story as for 6", async () => {
    const counted = () => {
      const prepared: string[] = [];
      const real = env.DB;
      const DB = new Proxy(real, {
        get(target, prop) {
          if (prop === "prepare") return (sql: string) => { prepared.push(sql); return target.prepare(sql); };
          const v = Reflect.get(target, prop);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      return { env: { ...env, DB } as Env, prepared };
    };
    // Every prepare counts, the session lookup included: signed out there is none, signed in there is one
    const run = async (cookie?: string) => {
      const c = counted();
      const r = await call(c.env, `${ORIGIN}/api/stories`, cookie ? { headers: { cookie } } : {});
      expect(r.status).toBe(200);
      return { n: (await r.json() as { stories: unknown[] }).stories.length, statements: c.prepared };
    };
    const cookie = await signIn("u_lk_q");
    // signIn stores the session raw, so the first request takes currentUser's one-time upgrade to a hashed id (two
    // more statements). Make it here, so the counts below are for a session as stored today.
    await feed(cookie);
    await makeStory("lk-q0");
    await makeUser("u_lk_x");
    await seedLike("lk-q0", "u_lk_x");
    const one = await run(), oneIn = await run(cookie);
    for (let i = 1; i < 6; i++) { await makeStory(`lk-q${i}`); await seedLike(`lk-q${i}`, "u_lk_x"); }
    const six = await run(), sixIn = await run(cookie);
    expect([one.n, oneIn.n, six.n, sixIn.n]).toEqual([1, 1, 6, 6]);
    expect(one.statements).toHaveLength(1);
    expect(six.statements).toHaveLength(1);
    expect(oneIn.statements).toHaveLength(2);
    expect(sixIn.statements).toHaveLength(2);
    expect(oneIn.statements[0]).toContain("FROM sessions");
    expect(sixIn.statements[0]).toContain("FROM sessions");
  });
  it("counts likes for exactly the stories the feed returns, across a published_at tie at the 200th place", { timeout: 60_000 }, async () => {
    const T = iso(1000 * HOUR);
    const ids: string[] = [];
    // 195 newer stories, then 12 sharing one published_at (places 196 to 207, across the cutoff), then 5 older ones
    for (let i = 0; i < 195; i++) { ids.push(`lk-b${i}`); await makeStory(`lk-b${i}`, { publishedAt: iso((i + 1) * HOUR) }, i % 2 ? { stage: "archived" } : {}); }
    for (let i = 195; i < 207; i++) { ids.push(`lk-b${i}`); await makeStory(`lk-b${i}`, { publishedAt: T }, i % 2 ? { stage: "archived" } : {}); }
    for (let i = 207; i < 212; i++) { ids.push(`lk-b${i}`); await makeStory(`lk-b${i}`, { publishedAt: iso((i + 1000) * HOUR) }); }
    const me = await signIn("u_lk_b0");
    const users = ["u_lk_b0", "u_lk_b1", "u_lk_b2"];
    for (const id of users.slice(1)) await makeUser(id);
    // Every story is liked: story i by users[i % 3 ..], so its count is 3 - i % 3 and it's mine when i % 3 is 0
    const want = new Map<string, { count: number; mine: boolean }>();
    const inserts: D1PreparedStatement[] = [];
    ids.forEach((id, i) => {
      const likers = users.slice(i % 3);
      for (const u of likers) inserts.push(env.DB.prepare("INSERT INTO story_likes (story_id, user_id, created_at) VALUES (?, ?, ?)").bind(id, u, Date.now()));
      want.set(id, { count: likers.length, mine: i % 3 === 0 });
    });
    await env.DB.batch(inserts);
    for (const cookie of [undefined, me]) {
      const stories = await feed(cookie);
      expect(stories).toHaveLength(200);
      const tied = stories.filter(s => Number(s.id.slice(4)) >= 195 && Number(s.id.slice(4)) < 207);
      // The cutoff really falls inside the tie: some tied stories are served and some are not
      expect(tied.length).toBe(5);
      for (const s of stories) {
        const w = want.get(s.id)!;
        expect(s.likes, s.id).toEqual({ count: w.count, mine: cookie ? w.mine : false });
        expect(s.likes.count, s.id).toBeGreaterThan(0);
      }
    }
  });
  it("leave a person's profile stories without a likes field", async () => {
    await makeUser("u_lk_desk", { provider: "newsroom", name: "The Desk" });
    await makeStory("lk-by-desk", {}, { author_id: "u_lk_desk" });
    await makeUser("u_lk_x");
    await seedLike("lk-by-desk", "u_lk_x");
    const r = await call(env, `${ORIGIN}/api/users/u_lk_desk`, {});
    expect(r.status).toBe(200);
    const { stories } = await r.json() as { stories: Record<string, unknown>[] };
    expect(stories.map(s => s.id)).toEqual(["lk-by-desk"]);
    expect(stories[0]).not.toHaveProperty("likes");
  });
  it("are never cached: the feed, the story page and both like answers", async () => {
    await makeStory("lk-a");
    const cookie = await signIn("u_lk");
    const answers = [
      await call(env, `${ORIGIN}/api/stories`, {}),
      await call(env, `${ORIGIN}/api/stories/lk-a`, {}),
      await like("lk-a", "PUT", cookie),
      await like("lk-a", "DELETE", cookie),
    ];
    for (const r of answers) {
      expect(r.status).toBe(200);
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
  });
});

// Issue #107: the feed, story page and profile no longer name the last reader who chatted in a story's room
describe("the public story feed carries no reader names", () => {
  type RoomStory = { id: string; room: unknown; comments?: unknown; likes?: unknown; author: { name: string } | null };
  async function seed() {
    await makeUser("u_reader", { name: "Reader Privatename" });
    await makeUser("u_writer", { provider: "newsroom", name: "Writer Person" });
    await makeStory("pf-a", {}, { author_id: "u_writer" });
    await makeStory("pf-b");
    await env.DB.prepare("INSERT INTO room_stats (story_id, message_count, here_now, last_message_at, last_author_id, updated_at) VALUES ('pf-a', 3, 2, ?, 'u_reader', ?)")
      .bind(Date.now(), Date.now()).run();
  }
  /** The raw text of a 200 answer, after checking it names no reader and has no lastAuthor field. */
  async function text(path: string) {
    const r = await call(env, `${ORIGIN}${path}`, {});
    expect(r.status, path).toBe(200);
    const body = await r.text();
    expect(body, path).not.toContain("Reader Privatename");
    expect(body, path).not.toContain("lastAuthor");
    return body;
  }
  it("gives the feed each room's counts only", async () => {
    await seed();
    const { stories } = JSON.parse(await text("/api/stories")) as { stories: RoomStory[] };
    const byId = Object.fromEntries(stories.map(s => [s.id, s]));
    expect(byId["pf-a"].room).toEqual({ messages: 3, here: 2 });
    expect(byId["pf-b"].room).toEqual({ messages: 0, here: 0 });
    expect(byId["pf-a"]).toHaveProperty("comments");
    expect(byId["pf-a"]).toHaveProperty("likes");
  });
  it("gives the story page the same", async () => {
    await seed();
    const { story } = JSON.parse(await text("/api/stories/pf-a")) as { story: RoomStory };
    expect(story.room).toEqual({ messages: 3, here: 2 });
    expect(story).toHaveProperty("comments");
    expect(story).toHaveProperty("likes");
  });
  it("still lists the writer's stories on their profile, with counts only", async () => {
    await seed();
    const { stories } = JSON.parse(await text("/api/users/u_writer")) as { stories: RoomStory[] };
    expect(stories.map(s => s.id)).toEqual(["pf-a"]);
    expect(stories[0].author?.name).toBe("Writer Person");
    expect(stories[0].room).toEqual({ messages: 3, here: 2 });
    expect(stories[0]).toHaveProperty("comments");
  });
});
