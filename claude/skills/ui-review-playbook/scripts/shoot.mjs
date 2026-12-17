#!/usr/bin/env node
// Headless screenshot helper for UI reviews and design proposals.
// Uses a Playwright that is ALREADY installed. It looks, in this order, in: the folder named in
// PLAYWRIGHT_DIR, the project's node_modules (run this from the project root), and the user-level
// install in ~/.claude/tools/playwright (shared by all projects and sessions of this user).
// It never installs or downloads anything.
//
// Usage:
//   node shoot.mjs --url <url> --out <dir> [--sizes 1440x900,375x812] [--steps steps.json]
//                  [--mock mock.js] [--tab <count>] [--full-page]
//
// steps.json: array of actions, run in order for every size. An unknown action is an error.
//   {"click":"<selector>"} {"fill":["<selector>","<value>"]} {"press":"Enter"}
//   {"hover":"<selector>"} {"waitFor":"<selector>"} {"shot":"<name>"} {"wait":<ms>}
// mock.js: plain JavaScript run in the page after load. Use it to mock a design proposal
//   (move or hide nodes, change labels) on the real page, with no project code changes.
// --tab N: press Tab N times and report the focus order. "focusStyleLikely" is only a hint
//   (outline or box-shadow present); look at the screenshot before you trust it.
//
// Output: PNG files in <dir>, plus a JSON report on stdout and in <dir>/report.json.
// Exit code: 0 ok, 1 usage or a failed step, 2 Playwright or the browser is missing.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// User-level install folder: set up once with the commands printed below, reused by every session.
const USER_PLAYWRIGHT_DIR = path.join(os.homedir(), '.claude', 'tools', 'playwright');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const key = a.slice(2);
  const next = process.argv[i + 1];
  if (next === undefined || next.startsWith('--')) args[key] = true;
  else { args[key] = next; i++; }
}

function fail(code, message) {
  console.error(message);
  process.exit(code);
}

const USAGE = 'Usage: node shoot.mjs --url <url> --out <dir> [--sizes 1440x900,375x812] [--steps steps.json] [--mock mock.js] [--tab N] [--full-page]';
if (typeof args.url !== 'string' || typeof args.out !== 'string') fail(1, USAGE);
args.out = path.resolve(args.out);

function loadPlaywright() {
  const dirs = [process.env.PLAYWRIGHT_DIR, process.cwd(), USER_PLAYWRIGHT_DIR].filter(Boolean);
  for (const dir of dirs) {
    const req = createRequire(path.join(path.resolve(dir), 'noop.js'));
    for (const name of ['playwright', 'playwright-core', '@playwright/test']) {
      try { return req(name); } catch { /* try next */ }
    }
  }
  return null;
}

const pw = loadPlaywright();
if (!pw) {
  fail(2, [
    'Playwright is not installed here, and this script does not install anything.',
    'Put this in your report, for the user to run ONCE. It installs for the user only (not the system),',
    'so every future session and project can use it:',
    `  npm install --prefix ${USER_PLAYWRIGHT_DIR} playwright@<VERSION>`,
    `  ${USER_PLAYWRIGHT_DIR}/node_modules/.bin/playwright install chromium`,
    '    replace <VERSION> with the version in the project\'s package.json or lockfile; if none, write "<VERSION>: the user must pick one".',
    '    Use the playwright binary from that folder (not a bare npx), so the browser matches the library version.',
    'Then mark the browser check as "not possible" with this message.',
  ].join('\n'));
}

const sizes = String(args.sizes || '1440x900,375x812').split(',').map((s) => {
  const [width, height] = s.split('x').map(Number);
  if (!width || !height) fail(1, `Bad size "${s}". ${USAGE}`);
  return { width, height };
});
const tabCount = args.tab === undefined ? 0 : args.tab === true ? 10 : Number(args.tab);
if (!Number.isInteger(tabCount) || tabCount < 0) fail(1, `Bad --tab value. ${USAGE}`);

let steps = [];
let mock = null;
try {
  if (args.steps) steps = JSON.parse(readFileSync(args.steps, 'utf8'));
  if (args.mock) mock = readFileSync(args.mock, 'utf8');
} catch (err) {
  fail(1, `Cannot read --steps or --mock: ${err.message}`);
}
mkdirSync(args.out, { recursive: true });

// Remove query strings and fragments (they can hold tokens) from anything we report.
const clean = (text) => String(text).replace(/[?#][^\s"')]*/g, '');

let browser;
try {
  browser = await pw.chromium.launch({ headless: true });
} catch (err) {
  fail(2, `Could not start Chromium: ${String(err.message).split('\n')[0]}\nPut this in your report: the user should run "${USER_PLAYWRIGHT_DIR}/node_modules/.bin/playwright install chromium" once (use the playwright binary of the Playwright that was found, so the browser matches).`);
}

const report = {
  url: clean(args.url),
  shots: [],
  errors: [],
  consoleErrors: [],
  failedRequests: [],
  focusOrder: [],
};

for (const size of sizes) {
  const label = `${size.width}x${size.height}`;
  const page = await browser.newPage({ viewport: size });
  page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(`[${label}] ${clean(m.text())}`); });
  page.on('pageerror', (e) => report.consoleErrors.push(`[${label}] ${clean(e.message)}`));
  page.on('response', (r) => { if (r.status() >= 400) report.failedRequests.push(`[${label}] ${r.status()} ${clean(r.url())}`); });
  page.on('requestfailed', (r) => report.failedRequests.push(`[${label}] failed ${clean(r.url())}: ${r.failure()?.errorText ?? 'unknown'}`));

  const shot = async (name) => {
    const file = path.join(args.out, `${name}-${label}.png`);
    await page.screenshot({ path: file, fullPage: Boolean(args['full-page']) });
    report.shots.push(file);
  };

  try {
    await page.goto(args.url, { waitUntil: 'load' });
    // Dev servers with HMR or polling may never go idle, so this wait is best effort.
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
    if (mock) await page.addScriptTag({ content: mock });
    let n = 0;
    for (const step of steps) {
      if ('click' in step) await page.click(step.click);
      else if ('fill' in step) await page.fill(step.fill[0], step.fill[1]);
      else if ('press' in step) await page.keyboard.press(step.press);
      else if ('hover' in step) await page.hover(step.hover);
      else if ('waitFor' in step) await page.waitForSelector(step.waitFor);
      else if ('wait' in step) await page.waitForTimeout(step.wait);
      else if ('shot' in step) { n++; await shot(`${String(n).padStart(2, '0')}-${step.shot}`); }
      else throw new Error(`unknown step ${JSON.stringify(step)}`);
    }
    if (!steps.some((s) => 'shot' in s)) await shot('01-page');

    for (let i = 0; i < tabCount; i++) {
      await page.keyboard.press('Tab');
      report.focusOrder.push({
        size: label,
        ...(await page.evaluate(() => {
          const el = document.activeElement;
          if (!el || el === document.body) return { tag: 'body' };
          const cs = getComputedStyle(el);
          return {
            tag: el.tagName.toLowerCase(),
            text: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40),
            focusStyleLikely: cs.outlineStyle !== 'none' || cs.boxShadow !== 'none',
          };
        })),
      });
    }
    if (tabCount) await shot('focus-after-tabs');
  } catch (err) {
    report.errors.push(`[${label}] ${clean(String(err.message).split('\n')[0])}`);
    await shot('failed').catch(() => {});
  } finally {
    await page.close();
  }
}

await browser.close();
writeFileSync(path.join(args.out, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (report.errors.length) process.exit(1);
