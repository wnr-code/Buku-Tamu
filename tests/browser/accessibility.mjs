import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const base = process.env.SMOKE_BASE || 'http://127.0.0.1:4173';
const outputDir = '.cache/browser-check/accessibility';
const require = createRequire(import.meta.url);
const axeSource = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
const reports = [];
const errors = [];
let fatal = null;

chromium.setGraphicsMode = false;
const browser = await puppeteer.launch({
  args: [...chromium.args, '--no-sandbox', '--disable-dev-shm-usage'],
  executablePath: await chromium.executablePath(),
  headless: true,
  defaultViewport: { width: 1440, height: 1000, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => localStorage.setItem('bukutamu.selected-event.demo-owner-rani', 'demo-event-nadia-bima'));
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });

async function audit(name) {
  await new Promise((resolve) => setTimeout(resolve, 400));
  if (!(await page.evaluate(() => Boolean(window.axe)))) await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async () => {
    const result = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations'],
    });
    return result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      helpUrl: violation.helpUrl,
      nodes: violation.nodes.map((node) => ({ target: node.target, html: node.html, failureSummary: node.failureSummary })),
    }));
  });
  const report = { name, url: page.url(), violationCount: violations.length, violations };
  reports.push(report);
  await writeFile(`${outputDir}/${name}.json`, JSON.stringify(report, null, 2));
  console.log(`AXE ${name}: ${violations.length} violation(s)`);
  for (const violation of violations) {
    console.error(`ACCESSIBILITY RULE ${name} ${violation.id}: ${violation.nodes.length} node(s); ${violation.helpUrl}`);
    // Keep every node on its own line: GitHub truncates long annotations.
    for (const node of violation.nodes) console.error(`ACCESSIBILITY NODE ${JSON.stringify({ state: name, rule: violation.id, ...node })}`);
  }
  if (violations.length) await page.screenshot({ path: `${outputDir}/${name}.png`, fullPage: true });
}

try {
  await mkdir(outputDir, { recursive: true });
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.stats-grid', { timeout: 30000 });
  await audit('dashboard');

  await page.click('button[aria-label="Tampilkan QR acara"]');
  await page.waitForSelector('.qr-modal', { timeout: 15000 });
  await audit('qr-dialog');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.modal', { hidden: true });

  // Seed a different demo-only theme so the gallery and confirmation can be audited
  // without changing any production entitlement or theme policy.
  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('buku-tamu-local-v1');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction('events', 'readwrite');
      const store = transaction.objectStore('events');
      const read = store.get('demo-event-nadia-bima');
      read.onerror = () => reject(read.error);
      read.onsuccess = () => {
        if (!read.result) { reject(new Error('Demo event fixture is missing.')); return; }
        store.put({ ...read.result, themeId: 'clean-ivory', requestedThemeId: 'clean-ivory' });
      };
      transaction.oncomplete = () => { database.close(); resolve(true); };
      transaction.onerror = () => reject(transaction.error);
    };
  }));

  await page.goto(`${base}/app/themes`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.theme-card-grid', { timeout: 20000 });
  await audit('theme-gallery');
  await page.click('[data-theme-id="burgundy-heritage"] .theme-card__preview');
  await page.waitForSelector('.theme-detail', { timeout: 15000 });
  await audit('theme-detail');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.modal', { hidden: true });
  await page.click('[data-theme-id="modern-green"] .theme-card__preview');
  await page.waitForSelector('.theme-detail__footer button:not([disabled])', { timeout: 15000 });
  await page.click('.theme-detail__footer button:not([disabled])');
  await page.waitForSelector('.theme-apply-confirmation', { timeout: 15000 });
  await audit('theme-confirmation');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.modal', { hidden: true });

  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await page.goto(`${base}/e/nadia-bima#formulir`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.public-guest-form', { timeout: 20000 });
  await audit('public-form-identity');
  await page.type('.public-guest-form input[name="guestName"]', 'Tamu Audit Aksesibilitas');
  await page.click('.public-next');
  await page.waitForSelector('.public-purpose-options', { timeout: 15000 });
  await audit('public-form-purpose');
} catch (error) {
  fatal = error instanceof Error ? error.stack || error.message : String(error);
} finally {
  const summary = {
    pages: reports.map(({ name, url, violationCount }) => ({ name, url, violationCount })),
    totalViolations: reports.reduce((total, report) => total + report.violationCount, 0),
    browserErrors: errors,
    fatal,
  };
  await mkdir(outputDir, { recursive: true });
  await writeFile(`${outputDir}/summary.json`, JSON.stringify(summary, null, 2));
  await browser.close();
  if (fatal) console.error(`ACCESSIBILITY FATAL ${fatal}`);
  if (errors.length) console.error('BROWSER ERRORS', JSON.stringify(errors));
  if (summary.totalViolations) console.error(`ACCESSIBILITY FAILURE ${summary.totalViolations} WCAG violation(s)`);
  if (fatal || errors.length || summary.totalViolations) process.exitCode = 1;
  else console.log(`ACCESSIBILITY PASS ${reports.length} audited states`);
}
