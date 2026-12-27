// Generates the PWA PNG icons from the brand SVG using the Chromium that Playwright already provides.
// Usage: node scripts/gen-icons.mjs
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const svg = readFileSync(join(root, "public/icons/icon.svg"), "utf8").replace(/<rect width="64" height="64" rx="18" fill="url\(#g\)"\/>/, "");
const bg = `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7a3fc4"/><stop offset="1" stop-color="#3a1670"/></linearGradient>`;

const html = (size, { rounded, scale }) => `<!doctype html><html><body style="margin:0;background:transparent">
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
<defs>${bg}</defs>
<rect width="64" height="64" rx="${rounded ? 18 : 0}" fill="url(#g)"/>
<g transform="translate(${32 - 32 * scale} ${32 - 32 * scale}) scale(${scale})">${svg.replace(/<\/?svg[^>]*>/g, "").replace(/<defs>[\s\S]*?<\/defs>/, (m) => m.replace(/<linearGradient id="g"[\s\S]*?<\/linearGradient>/, ""))}</g>
</svg></body></html>`;

const jobs = [
  ["public/icons/icon-192.png", 192, { rounded: true, scale: 1 }],
  ["public/icons/icon-512.png", 512, { rounded: true, scale: 1 }],
  ["public/icons/icon-maskable-512.png", 512, { rounded: false, scale: 0.7 }],
  ["public/icons/apple-touch-icon.png", 180, { rounded: false, scale: 0.86 }],
];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--no-sandbox"] });
for (const [out, size, opts] of jobs) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(html(size, opts));
  await page.screenshot({ path: join(root, out), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  await page.close();
  console.log("wrote", out);
}
await browser.close();
