// Reading official sources, shared by the newsroom's tools (mcp.ts) and the job that retires notices (notice-retire.ts).
import { NewsroomError } from "./stories";

export const NSPOWER = "https://outagemap.nspower.ca";

/** A source's page or data. One that takes over 20 seconds, body included, fails like any other. */
export async function fetchText(url: string) {
  const r = await fetch(url, { headers: { "user-agent": "TalkHalifax newsroom (Cloudflare Worker)" }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new NewsroomError(`Fetching ${url} failed: ${r.status}`);
  return r.text();
}

/** A title as part of a story id, e.g. "yellow-warning-wind". A weather notice's id is weather-<this>-<date>. */
export const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60);

/** Nova Scotia Power's newest summary for the whole province, as it publishes it. */
export async function powerSummary(): Promise<any> {
  const base = `${NSPOWER}/resources/data/external/interval_generation_data`;
  const dir = JSON.parse(await fetchText(`${base}/metadata.json`)).directory;
  return JSON.parse(await fetchText(`${base}/${dir}/data.json`)).summaryFileData;
}

/** Customers without power, or null when the summary doesn't give a real number. A missing total is never zero. */
export function customersOut(summary: any): number | null {
  const v = summary?.total_cust_a?.val ?? summary?.total_cust_a;
  const n = typeof v === "number" ? v : typeof v === "string" && /^\s*\d[\d,]*\s*$/.test(v) ? Number(v.replace(/,/g, "")) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}
