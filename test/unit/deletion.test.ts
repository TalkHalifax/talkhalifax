import { afterEach, describe, expect, it, vi } from "vitest";
import { allow } from "../../src/auth";
import type { User } from "../../src/env";
import { listReports, report, resolveReport, setBanned } from "../../src/moderation";
import { addComment, archiveStory, deleteComment, listComments } from "../../src/stories";
import { env, makeStory, makeUser } from "./helpers";

// Deleting your own words erases them; a moderator removing someone else's, or a story being archived, only hides them.

const limit = (k: string, n: number, w: number) => allow(env, k, n, w);
const post = (body: unknown) => new Request("https://site/x", { method: "POST", body: JSON.stringify(body) });
const messageRow = (id: string) => env.DB.prepare("SELECT text, deleted FROM message_index WHERE id = ?").bind(id).first<{ text: string; deleted: number }>();
const commentRow = (id: string) => env.DB.prepare("SELECT text, deleted FROM comments WHERE id = ?").bind(id).first<{ text: string; deleted: number }>();
const openReports = async () => ((await (await listReports(env)).json()) as { reports: { id: string; kind: string; text: string }[] }).reports;
const resolvedAs = async (id: string) => (await env.DB.prepare("SELECT resolved, text FROM reports WHERE target_id = ?").bind(id).first<{ resolved: string | null; text: string }>());

async function comment(u: User, text: string, parentId?: string) {
  const res = await addComment(post({ text, parentId }), env, "s", u, limit);
  expect(res.status).toBe(200);
  return ((await res.json()) as { comment: { id: string } }).comment.id;
}

/** Someone with the story's live chat open: a real socket to its room, connected as the Worker does after signing them in. */
const sockets: WebSocket[] = [];
afterEach(() => { for (const ws of sockets.splice(0)) ws.close(); });
async function join(story: string, u: User) {
  const res = await env.ROOMS.get(env.ROOMS.idFromName(story)).fetch(new Request(`https://room/${story}`, {
    headers: { upgrade: "websocket", "x-th-story": story, "x-th-user": u.id, "x-th-role": u.role, "x-th-banned": "0" },
  }));
  const ws = res.webSocket!;
  const frames: any[] = [];
  ws.addEventListener("message", e => { frames.push(JSON.parse(String(e.data))); });
  ws.accept();
  sockets.push(ws);
  return {
    frames,
    async say(text: string): Promise<string> {
      ws.send(JSON.stringify({ t: "send", text }));
      const id: string = await vi.waitFor(() => {
        const f = frames.find(x => x.t === "msg" && x.m.text === text);
        if (!f) throw new Error("The message hasn't arrived");
        return f.m.id;
      });
      await vi.waitFor(async () => expect(await messageRow(id)).toEqual({ text, deleted: 0 }));
      return id;
    },
    del(id: string) { ws.send(JSON.stringify({ t: "del", id })); },
  };
}
const gone = (id: string) => vi.waitFor(async () => {
  const row = await messageRow(id);
  expect(row?.deleted).toBe(1);
  return row;
});

describe("deleting a chat message", () => {
  it("erases the words when its writer does it, and leaves their other messages", async () => {
    await makeStory("del-own");
    const a = await join("del-own", await makeUser("a"));
    const id = await a.say("Something personal"), other = await a.say("Still here");
    a.del(id);
    expect(await gone(id)).toEqual({ text: "", deleted: 1 });
    expect(a.frames).toContainEqual({ t: "del", id });
    expect(await messageRow(other)).toEqual({ text: "Still here", deleted: 0 });
  });
  it("erases a moderator's own words, and keeps someone else's that they remove", async () => {
    await makeStory("del-mod");
    const a = await join("del-mod", await makeUser("a"));
    const mod = await join("del-mod", await makeUser("mod", { role: "moderator" }));
    const theirs = await a.say("Out of line"), own = await mod.say("Sent by mistake");
    mod.del(theirs);
    mod.del(own);
    expect(await gone(theirs)).toEqual({ text: "Out of line", deleted: 1 });
    expect(await gone(own)).toEqual({ text: "", deleted: 1 });
  });
  it("changes nothing when another reader tries", async () => {
    await makeStory("del-other");
    const a = await join("del-other", await makeUser("a")), b = await join("del-other", await makeUser("b"));
    const id = await a.say("Mine alone");
    b.del(id);
    await vi.waitFor(() => expect(b.frames).toContainEqual({ t: "error", text: "You can only delete your own messages." }));
    expect(await messageRow(id)).toEqual({ text: "Mine alone", deleted: 0 });
  });
});

describe("deleting a comment", () => {
  it("erases the words when its writer does it, and leaves the replies", async () => {
    await makeStory("s", {}, { stage: "archived" });
    const a = await makeUser("a"), b = await makeUser("b");
    const id = await comment(a, "Something personal"), reply = await comment(b, "A reply", id);
    const res = await deleteComment(env, id, a);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await commentRow(id)).toEqual({ text: "", deleted: 1 });
    expect(await commentRow(reply)).toEqual({ text: "A reply", deleted: 0 });
    expect(((await (await listComments(env, "s")).json()) as { comments: unknown[] }).comments).toMatchObject([{ id: reply, parentId: id, text: "A reply" }]);
  });
  it("erases a moderator's own words, and keeps someone else's that they remove", async () => {
    await makeStory("s", {}, { stage: "archived" });
    const a = await makeUser("a"), mod = await makeUser("mod", { role: "moderator" });
    const theirs = await comment(a, "Out of line"), own = await comment(mod, "Sent by mistake");
    expect((await deleteComment(env, theirs, mod)).status).toBe(200);
    expect((await deleteComment(env, own, mod)).status).toBe(200);
    expect(await commentRow(theirs)).toEqual({ text: "Out of line", deleted: 1 });
    expect(await commentRow(own)).toEqual({ text: "", deleted: 1 });
  });
  it("changes nothing when another reader tries", async () => {
    await makeStory("s", {}, { stage: "archived" });
    const a = await makeUser("a"), b = await makeUser("b");
    const id = await comment(a, "Mine alone");
    expect((await deleteComment(env, id, b)).status).toBe(403);
    expect(await commentRow(id)).toEqual({ text: "Mine alone", deleted: 0 });
  });
});

describe("removals that keep the words", () => {
  it("a moderator acting on a report", async () => {
    await makeStory("rep-live");
    await makeStory("s", {}, { stage: "archived" });
    const a = await makeUser("a"), b = await makeUser("b");
    const m = await (await join("rep-live", a)).say("Reported message"), c = await comment(a, "Reported comment");
    await report(post({ kind: "message", id: m }), env, b, limit);
    await report(post({ kind: "comment", id: c }), env, b, limit);
    expect(await resolveReport(env, m, "remove")).toBe(true);
    expect(await resolveReport(env, c, "remove")).toBe(true);
    expect(await messageRow(m)).toEqual({ text: "Reported message", deleted: 1 });
    expect(await commentRow(c)).toEqual({ text: "Reported comment", deleted: 1 });
  });
  it("a ban that removes everything they posted", async () => {
    await makeStory("ban-live");
    await makeStory("s", {}, { stage: "archived" });
    const a = await makeUser("a");
    const m = await (await join("ban-live", a)).say("Banned message"), c = await comment(a, "Banned comment");
    expect((await setBanned(env, "a", true, true)).status).toBe(200);
    expect(await messageRow(m)).toEqual({ text: "Banned message", deleted: 1 });
    expect(await commentRow(c)).toEqual({ text: "Banned comment", deleted: 1 });
  });
  it("a story moving to Articles", async () => {
    await makeStory("arc-live");
    const m = await (await join("arc-live", await makeUser("a"))).say("From the live chat");
    expect(await archiveStory(env, "arc-live", "quiet")).toBe(true);
    expect(await messageRow(m)).toEqual({ text: "From the live chat", deleted: 1 });
  });
});

describe("a report on something its writer then deletes", () => {
  for (const [action, resolved] of [["remove", "removed"], ["dismiss", "dismissed"]] as const) {
    it(`stays open with its own copy of a message, and can be resolved with ${action}`, async () => {
      const story = `later-${action}`;
      await makeStory(story);
      const a = await join(story, await makeUser("a")), b = await makeUser("b");
      const id = await a.say("Judge this message");
      expect((await report(post({ kind: "message", id }), env, b, limit)).status).toBe(200);
      a.del(id);
      expect(await gone(id)).toEqual({ text: "", deleted: 1 });
      expect(await openReports()).toMatchObject([{ id, kind: "message", text: "Judge this message" }]);
      expect(await resolveReport(env, id, action)).toBe(true);
      expect(await resolvedAs(id)).toEqual({ resolved, text: "Judge this message" });
      expect(await messageRow(id)).toEqual({ text: "", deleted: 1 });
      expect(await openReports()).toEqual([]);
    });
    it(`stays open with its own copy of a comment, and can be resolved with ${action}`, async () => {
      await makeStory("s", {}, { stage: "archived" });
      const a = await makeUser("a"), b = await makeUser("b");
      const id = await comment(a, "Judge this comment");
      expect((await report(post({ kind: "comment", id }), env, b, limit)).status).toBe(200);
      expect((await deleteComment(env, id, a)).status).toBe(200);
      expect(await commentRow(id)).toEqual({ text: "", deleted: 1 });
      expect(await openReports()).toMatchObject([{ id, kind: "comment", text: "Judge this comment" }]);
      expect(await resolveReport(env, id, action)).toBe(true);
      expect(await resolvedAs(id)).toEqual({ resolved, text: "Judge this comment" });
      expect(await commentRow(id)).toEqual({ text: "", deleted: 1 });
      expect(await openReports()).toEqual([]);
    });
  }
});
