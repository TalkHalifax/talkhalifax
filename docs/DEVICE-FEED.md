# The device feed

`GET https://talkhalifax.ca/api/device/v1` gives a small screen everything it needs in one answer: the weather, Environment
Canada's warnings, current notices and the next library events. It's public and read-only, needs no sign-in, and is usually
2 to 4 KB. With badly broken source data it could reach about 62 KB. It was made for small home screens (#192). The code is `src/routes/device.ts`.

## What's in it

```json
{
  "v": 1,
  "generatedAt": "2026-12-17T13:19:35-04:00",
  "weather": { "tempC": 3, "feelsLikeC": 3, "condition": "Light Rainshower", "icon": "rain", "night": false, "observedAt": "2026-12-17T12:59:35-04:00" },
  "warnings": [{ "kind": "Warning", "title": "Wind warning in effect", "until": "2026-12-17T19:19:35-04:00" }],
  "notices": [{ "id": "boil-water-bedford", "section": "Halifax Water", "status": "", "headline": "Boil water advisory for part of Bedford", "urgent": true, "publishedAt": "2026-12-16T11:19:35-04:00", "startsAt": null, "endsAt": null }],
  "events": [{ "title": "Story Time", "startsAt": "2026-12-17T14:19:00-04:00", "endsAt": "2026-12-17T15:19:00-04:00", "allDay": false, "place": "Halifax Central Library" }],
  "updatedAt": { "weather": "2026-12-17T13:10:35-04:00", "warnings": "2026-12-17T13:10:35-04:00", "notices": "2026-12-17T13:19:35-04:00", "events": "2026-12-17T13:10:35-04:00" }
}
```

| Part | What it holds |
|---|---|
| `weather` | The current conditions. `icon` is `clear`, `partly`, `cloud`, `rain`, `snow`, `storm` or `fog`; treat anything else as `cloud` |
| `warnings` | Environment Canada's warnings, then watches, then statements, at most 20. `until` is null when it gives no end. One whose `until` has passed may have ended or been extended |
| `notices` | Up to 8 current notices, each group newest first: urgent ones, then weather notices the warnings list doesn't cover, then the rest. With more than 8 urgent ones, the newest 8. `status` can be empty |
| `events` | The next 8 library events: today's still to start, then those under way, then today's all-day ones, then later days. They come from Halifax Public Libraries only |
| `updatedAt` | When each source was last refreshed, or null when that isn't known. For `notices` it's when the list was read |

## Rules for a device

1. **`null` and `[]` mean different things.** `null` means we don't know: the source failed, or what we have is too old to
   trust. `[]` means there are none. Never show `null` as "no warnings".
2. **Say when something is old.** Use `updatedAt`, and `generatedAt` if the device has been offline.
3. **Text is text.** Draw it as plain text, never as HTML or any other markup. Each is at most 300 characters, and a longer one ends in "…",
   so wrap or cut it to fit.
4. **Don't reword a status.** "Scheduled time over" means the planned time has passed. It doesn't mean the work is finished.
5. **Ignore fields you don't know.** New ones can appear.
6. **Keep your last good answer.** If a new one is too big for the device or can't be read, go on showing the last, with its
   age.

## Times

Times are ISO 8601 with Halifax's own offset at that moment (`-04:00` or `-03:00`), so a device needs no time zone rules.
An all-day event has `allDay: true` and plain dates instead. The library doesn't say whether its end date is the last day
or the day after.

## How often to ask

Every 5 minutes is plenty. Answers are kept for a minute at Cloudflare and can be kept for a minute by the device (15
seconds when a part is missing), so a change can take about two minutes to arrive, plus the time until the device next asks.
Use `talkhalifax.ca`, not any other address.

Each answer has an `ETag`. Send it back as `If-None-Match`, and if nothing has changed the reply is `304` with no body, and
what you have is still right. Only `GET` and `HEAD` are allowed. Any web page may read it, with a plain `fetch`: the browser
handles the `ETag` itself, and setting `If-None-Match` from a page is refused.

## Changes

Within version 1, fields are only ever added. None is renamed, removed or given another meaning. A change that would break a
device becomes `/api/device/v2`, with version 1 kept running beside it.

## Privacy

The feed holds nothing about any reader, sets no cookie and records nothing itself. Cloudflare's request logs do record each
request, with the home's IP address, its approximate location and the type of device, for up to 7 days, as they do for the
site. TalkHalifax's editor can read those logs, and so can tools the editor gives access to the Cloudflare account. A device asks even when nobody is looking, so the pattern can show when a home's power or internet was off.

Whoever sells or gives out a device has to tell its owner this, and how to turn it off. Don't put a serial number, a name or
any other household detail in the address or the `User-Agent`.
