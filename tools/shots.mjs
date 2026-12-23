// Screenshots of the card at chosen moments and screen sizes, with the system Chrome.
//   node tools/shots.mjs [baseUrl] [name=path?query ...]
// Without arguments it takes the standard set from a running dev server (npm run dev).
import puppeteer from 'puppeteer-core';
import { mkdir } from 'node:fs/promises';

const base = process.argv[2] ?? 'http://localhost:5173/';
const out = process.env.SHOTS_DIR ?? 'shots';
const sizes = { desktop: [1440, 900, 1], retina: [1440, 900, 2], phone: [390, 844, 2], tablet: [820, 1180, 1] };
const moments = [0, 0.18, 0.34, 0.5, 0.62, 0.75, 1];
const custom = process.argv.slice(3);

const jobs = custom.length
  ? custom.map((arg) => {
      const eq = arg.indexOf('=');
      const colon = arg.indexOf(':', eq);
      return { name: arg.slice(0, eq), device: arg.slice(eq + 1, colon), path: arg.slice(colon + 1) };
    })
  : Object.keys(sizes).flatMap((device) =>
      moments.map((t) => ({ name: `${device}-t${String(t).replace('.', '_')}`, device, path: `?t=${t}&time=7.3` })),
    );

await mkdir(out, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars'],
});
for (const job of jobs) {
  const [width, height, deviceScaleFactor] = sizes[job.device];
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor });
  page.on('console', (m) => ['error', 'warning', 'warn'].includes(m.type()) && console.log(`  [${job.name}] ${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => console.log(`  [${job.name}] page error: ${e.message}`));
  await page.goto(base + job.path, { waitUntil: 'networkidle0' });
  await page.waitForFunction('window.__cardReady === true || window.__ready === true', { timeout: 30000 }).catch(() => console.log(`  [${job.name}] not ready after 30s`));
  await new Promise((r) => setTimeout(r, 1300));
  await page.screenshot({ path: `${out}/${job.name}.png` });
  console.log('shot', job.name);
  await page.close();
}
await browser.close();
