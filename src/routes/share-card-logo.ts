// The TalkHalifax logo as SVG, for the top left of a story card: the app icon (drawn on a 512 grid) and the name beside it.

const PALE = "#e8eff6", FAR = "#a7bcd2", NAVY = "#17293e", WAVE = "#5f7d9c", INK = "#121417";

const rect = (x: number, y: number, width: number, height: number, fill: string) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`;

/** A grid of lit windows, 10 apart across and `gap` apart down. */
const windows = (x: number, y: number, cols: number, rows: number, gap = 16, height = 7) =>
  Array.from({ length: cols * rows }, (_, i) => rect(x + (i % cols) * 10, y + Math.floor(i / cols) * gap, 5, height, PALE)).join("");

const TOWERS = [
  rect(166, 162, 44, 194, FAR), windows(173, 174, 3, 8),
  rect(215, 125, 47, 231, FAR), windows(222, 137, 4, 11),
  rect(269, 188, 40, 168, FAR),
  rect(316, 147, 50, 209, FAR), windows(323, 159, 4, 9),
  rect(371, 193, 37, 163, FAR),
  rect(415, 168, 41, 188, FAR), windows(422, 180, 3, 8),
].join("");

const LIGHTHOUSE_AND_BRIDGE = `<g fill="${NAVY}"><path d="M64 356 L66 272 H76 L78 356Z"/><path d="M61 270 L70 254 L79 270Z"/><rect x="63" y="268" width="14" height="5"/>`
  + `<rect x="103" y="222" width="9" height="134"/><rect x="176" y="222" width="9" height="134"/><rect x="78" y="317" width="126" height="8"/></g>`
  + `<g fill="none" stroke="${NAVY}" stroke-width="3.2" stroke-linecap="round"><path d="M107.5 226 Q144 330 180.5 226"/><path d="M107.5 226 Q92 280 80 317"/><path d="M180.5 226 Q194 262 206 282"/>`
  + `<path d="M118 251.61 V317 M128 268.01 V317 M138 276.59 V317 M150 276.59 V317 M160 268.01 V317 M170 251.61 V317" stroke-width="1.8"/></g>`;

const WATERFRONT = `<g fill="${NAVY}"><rect x="197" y="283" width="100" height="73"/><rect x="238" y="213" width="20" height="72"/><path d="M236 214 L248 172 L260 214Z"/>`
  + `<path d="M197 284 L203.5 266 L210 284Z"/><path d="M283 284 L290 264 L297 284Z"/><rect x="302" y="305" width="55" height="51"/><rect x="318" y="278" width="22" height="28"/>`
  + `<path d="M316 280 Q329 258 342 280Z"/><rect x="328" y="252" width="2.5" height="10"/><path d="M364 356 V312 L384 292 L404 312 V356Z"/><rect x="401" y="262" width="16" height="94"/>`
  + `<path d="M399 264 L409 212 L419 264Z"/><rect x="422" y="318" width="34" height="38"/></g>`
  + `<circle cx="248" cy="232" r="5.5" fill="${PALE}"/>${windows(206, 308, 9, 2, 22, 8)}${windows(308, 320, 5, 2, 17)}<path d="M380 356 V338 Q385 330 390 338 V356Z" fill="${PALE}"/>`;

const HARBOUR = `<path d="M0 355 H512 V416 Q512 512 416 512 H96 Q0 512 0 416Z" fill="${NAVY}"/>`
  + `<g fill="none" stroke="${WAVE}" stroke-width="6" stroke-linecap="round"><path d="M68 400 q31 -12 62 0 t62 0"/><path d="M298 400 q31 -12 62 0 t62 0"/><path d="M178 443 q31 -12 62 0 t62 0"/></g>`;

export const LOGO = `<g transform="translate(64 56) scale(0.1)"><rect width="512" height="512" rx="96" fill="${PALE}"/>${TOWERS}${LIGHTHOUSE_AND_BRIDGE}${WATERFRONT}${HARBOUR}</g>`
  + `<text x="132.25" y="94.29" font-family="Inter Tight" font-size="34.125" font-weight="700" fill="${INK}" letter-spacing="-0.68">TalkHalifax</text>`;
