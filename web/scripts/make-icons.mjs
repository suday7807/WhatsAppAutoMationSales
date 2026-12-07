// Generates the home-screen app icons (PNG) from the logo, using the Chrome that puppeteer already
// installed for WhatsApp. Run once after changing the logo:  node web/scripts/make-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/icons');
fs.mkdirSync(out, { recursive: true });

// White paper-plane on green. `pad` = share of the canvas kept empty around the plane
// (maskable icons need a bigger safe zone because phones crop them into circles).
const svg = (pad, rounded) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" rx="${rounded ? 22 : 0}" fill="#16a34a"/>
  <g transform="translate(${pad} ${pad}) scale(${(100 - 2 * pad) / 24})" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>
  </g>
</svg>`;

const icons = [
  { file: 'icon-192.png', size: 192, pad: 22, rounded: true },
  { file: 'icon-512.png', size: 512, pad: 22, rounded: true },
  { file: 'maskable-512.png', size: 512, pad: 30, rounded: false },
  { file: 'apple-touch-icon.png', size: 180, pad: 22, rounded: false },
];

const browser = await puppeteer.launch({ headless: true });
const page = await browser.newPage();
for (const i of icons) {
  await page.setViewport({ width: i.size, height: i.size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${svg(i.pad, i.rounded).replace('<svg ', `<svg width="${i.size}" height="${i.size}" `)}</body></html>`,
  );
  await page.screenshot({ path: path.join(out, i.file), omitBackground: true });
  console.log('wrote', i.file);
}
await browser.close();
