/**
 * Generate favicon/PWA icons + OG image (1200x630) from the supplied
 * Eclipse ticket SVG (brief §9.3) by rendering it in headless Chromium
 * with the real Sora font. Run once when the mark changes:
 *   npm run icons -w @shadowpass/web
 * Outputs are committed (public/icons/, public/og.png, app/icon.png,
 * app/apple-icon.png). No generated/AI imagery — just the SVG mark.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = join(here, "..");
const repoRoot = join(here, "../../..");
mkdirSync(join(webRoot, "public/icons"), { recursive: true });

const soraWoff2 = join(
  repoRoot,
  "node_modules/@fontsource/sora/files/sora-latin-600-normal.woff2",
);
const interWoff2 = join(
  repoRoot,
  "node_modules/@fontsource/inter/files/inter-latin-400-normal.woff2",
);

const mark = (scale = 1, { stub = true, perforation = true } = {}) => `
<svg viewBox="0 0 160 160" width="${160 * scale}" height="${160 * scale}" xmlns="http://www.w3.org/2000/svg">
  <defs><clipPath id="sun"><circle cx="60" cy="80" r="25"/></clipPath></defs>
  <path d="M24 36H136A14 14 0 0 1 150 50V70A10 10 0 0 0 150 90V110A14 14 0 0 1 136 124H24A14 14 0 0 1 10 110V90A10 10 0 0 0 10 70V50A14 14 0 0 1 24 36Z"
        fill="none" stroke="#D4FF3A" stroke-width="6" stroke-linejoin="round"/>
  ${perforation ? '<path d="M112 46V114" stroke="#D4FF3A" stroke-width="4" stroke-linecap="round" stroke-dasharray="1 9"/>' : ""}
  <circle cx="60" cy="80" r="24" fill="#D4FF3A"/>
  <g clip-path="url(#sun)">
    <circle cx="72" cy="74" r="20" fill="#09090F"/>
    <circle cx="72" cy="74" r="20" fill="none" stroke="#7C5CFF" stroke-width="3"/>
  </g>
  ${stub ? '<circle cx="131" cy="80" r="7" fill="#D4FF3A"/>' : ""}
</svg>`;

// Embed fonts as data URIs: setContent pages (about:blank) cannot load
// file:// subresources, which silently fell back to serif in the OG image.
const fontData = (path) =>
  `data:font/woff2;base64,${readFileSync(path).toString("base64")}`;
const page = (body, w, h) => `<!doctype html><html><head><meta charset="utf-8"><style>
  @font-face { font-family: Sora; src: url("${fontData(soraWoff2)}") format("woff2"); font-weight: 600; }
  @font-face { font-family: Inter; src: url("${fontData(interWoff2)}") format("woff2"); }
  * { margin: 0; box-sizing: border-box; }
  body { width: ${w}px; height: ${h}px; background: #09090F; display: flex;
         align-items: center; justify-content: center; overflow: hidden; }
</style></head><body>${body}</body></html>`;

const browser = await chromium.launch();
async function shot(html, w, h, out) {
  const p = await browser.newPage({ viewport: { width: w, height: h } });
  await p.setContent(html, { waitUntil: "networkidle" });
  await p.screenshot({ path: out });
  await p.close();
  console.log(`icons: ${out.replace(webRoot + "/", "")} ${w}x${h}`);
}

// App icons: rounded dark tile + mark (128/64/32 lifecycle per brief:
// smaller sizes drop stub + perforation).
for (const [size, opts] of [
  [512, {}],
  [192, {}],
  [180, {}],
  [64, { stub: false, perforation: false }],
  [32, { stub: false, perforation: false }],
]) {
  const inner = Math.round(size * 0.78);
  const html = page(
    `<div style="width:${size}px;height:${size}px;background:#09090F;border-radius:${Math.round(size * 0.22)}px;display:flex;align-items:center;justify-content:center">${mark(inner / 160, opts)}</div>`,
    size,
    size,
  );
  const name =
    size === 180 ? "apple-touch-icon.png" : `icon-${size}.png`;
  await shot(html, size, size, join(webRoot, "public/icons", name));
  if (size === 512) await shot(html, size, size, join(webRoot, "app/icon.png"));
  if (size === 180) await shot(html, size, size, join(webRoot, "app/apple-icon.png"));
}

// OG image 1200x630: mark + wordmark + tagline on Umbra.
const og = page(
  `<div style="text-align:left">
     <div style="display:flex;align-items:center;gap:28px">
       ${mark(1.15)}
       <div style="font-family:Sora;font-weight:600;font-size:92px;letter-spacing:-0.04em;color:#F2F1EE">Shadow<span style="color:#D4FF3A">Pass</span></div>
     </div>
     <div style="font-family:Inter;font-size:40px;color:#B9B7CC;margin-top:36px">Pay for any API. Leave no trail.</div>
     <div style="font-family:Inter;font-size:26px;color:#8E8CA3;margin-top:14px">Anonymous pay-per-request · zero-knowledge tickets · Stellar testnet</div>
   </div>`,
  1200,
  630,
);
await shot(og, 1200, 630, join(webRoot, "public/og.png"));
await browser.close();
console.log("done");
