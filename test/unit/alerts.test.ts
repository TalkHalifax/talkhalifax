import { describe, expect, it, vi } from "vitest";
import { getAlerts, refreshAlerts } from "../../src/alerts";
import { env } from "./helpers";

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const warning = { properties: { url: { en: "https://weather.gc.ca/halifax" }, lastUpdated: "2026-11-05T12:00:00Z", warnings: [
  { events: [{ type: { en: "warning" }, description: { en: "Wind warning" }, expiryTime: { en: "2026-11-06T12:00:00Z" } }] },
  { events: [{ type: { en: "statement" }, description: { en: "Special weather statement" } }] },
] } };

/** Environment Canada answers with these warnings; any other request fails the test. */
function stubEccc(reply: () => Response) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string | URL | Request) => {
    const to = String(url instanceof Request ? url.url : url);
    asked.push(to);
    if (!to.includes("api.weather.gc.ca")) throw new Error(`Unexpected request to ${to}`);
    return reply();
  });
  return asked;
}
const ok = () => new Response(JSON.stringify({ features: [warning] }));

describe("weather warnings", () => {
  it("come from Environment Canada alone, as it words them", async () => {
    const asked = stubEccc(ok);
    const body = await refreshAlerts(env);
    expect(asked).toHaveLength(1);
    expect(body.items.map(i => [i.cat, i.kind, i.title])).toEqual([["Weather", "Warning", "Wind warning"], ["Weather", "Statement", "Special weather statement"]]);
    expect(body.items[0].url).toBe("https://weather.gc.ca/halifax");
    expect((await getAlerts(env, ctx)).items).toHaveLength(2);
  });
  it("stay up when a refresh fails, and the failure reaches the cron", async () => {
    stubEccc(ok);
    await refreshAlerts(env);
    stubEccc(() => new Response("down", { status: 503 }));
    await expect(refreshAlerts(env)).rejects.toThrow(/503/);
    expect((await getAlerts(env, ctx)).items).toHaveLength(2);
  });
});

describe("a warning's link (#110)", () => {
  const PARENT = "https://weather.gc.ca/halifax";
  const linkOf = async (entryUrl: unknown, parentUrl: unknown = { en: PARENT }) => {
    const feed = { properties: { url: parentUrl, lastUpdated: "2026-11-05T12:00:00Z", warnings: [
      { events: [{ type: { en: "warning" }, description: { en: "Wind warning" }, url: entryUrl }] },
    ] } };
    stubEccc(() => new Response(JSON.stringify({ features: [feed] })));
    return (await refreshAlerts(env)).items[0].url;
  };
  const bad = ["javascript:alert(1)", " JavaScript:alert(1)", "java\tscript:alert(1)", "data:text/html,<script>alert(1)</script>", "/en/warnings/index.html", "weather.gc.ca/halifax", "not a url ::", "ftp://weather.gc.ca/x"];

  it.each(bad)("falls back to the parent link when the entry's is %j", async (u) => expect(await linkOf({ en: u })).toBe(PARENT));
  it.each(bad)("falls back to weather.gc.ca when both are %j", async (u) => expect(await linkOf({ en: u }, { en: u })).toBe("https://weather.gc.ca"));
  it("falls back to weather.gc.ca when neither is given", async () => expect(await linkOf(null, null)).toBe("https://weather.gc.ca"));
  it.each(["https://weather.gc.ca/warnings/report_e.html?ns19=&lang=e#top", "http://weather.gc.ca/warnings/report_e.html?ns19"])(
    "passes %j through unchanged", async (u) => {
      expect(await linkOf({ en: u })).toBe(u);
      expect(await linkOf(null, { en: u })).toBe(u);
    });
});
