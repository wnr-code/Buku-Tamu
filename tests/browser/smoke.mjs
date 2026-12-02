import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import { mkdir, readFile, readdir, rm } from 'node:fs/promises';

const base = process.env.SMOKE_BASE || 'http://127.0.0.1:4173';
const results = [];
const errors = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pass = (name, detail = '') => { results.push({ name, status: 'PASS', detail }); console.log('PASS', name, detail); };
const assert = (condition, name, detail = '') => { if (!condition) throw new Error(`${name}: ${detail || 'assertion failed'}`); pass(name, detail); };

chromium.setGraphicsMode = false;
const browser = await puppeteer.launch({
  args: [...chromium.args, '--no-sandbox', '--disable-dev-shm-usage'],
  executablePath: await chromium.executablePath(),
  headless: true,
  defaultViewport: { width: 1440, height: 1000, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => { if (message.type() === 'error' && !message.text().includes('ERR_INTERNET_DISCONNECTED')) errors.push(`console: ${message.text()}`); });

try {
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.stats-grid', { timeout: 30000 });
  await sleep(1200);
  const dashboardText = await page.$eval('body', (body) => body.innerText);
  assert(dashboardText.includes('Pernikahan Nadia & Bima') && dashboardText.includes('Total entri tamu'), 'Dashboard demo renders');
  await page.screenshot({ path: '.cache/browser-check/dashboard.png', fullPage: true });
  await page.click('.sidebar-user');
  await page.waitForSelector('.user-menu');
  assert(await page.$('.user-menu a[href="/platform"]') === null, 'User menu has no Super Admin entry');
  await page.click('.sidebar-user');

  await page.click('.topbar-add');
  await page.waitForSelector('.modal form');
  await page.type('.modal input[placeholder*="Keluarga Bapak"]', 'Tamu Uji Browser');
  await page.click('.number-stepper button:last-child');
  await page.click('.modal form button[type="submit"]');
  await page.waitForSelector('.modal', { hidden: true, timeout: 15000 });
  await sleep(400);
  assert((await page.$eval('body', (body) => body.innerText)).includes('Tamu Uji Browser'), 'Staff guest entry appears in recap');

  await page.goto(`${base}/app/guests`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.guest-book-panel', { timeout: 20000 });
  await page.type('.guest-search input', 'Tamu Uji Browser');
  await sleep(500);
  assert((await page.$eval('.guest-book-panel', (panel) => panel.innerText)).includes('Tamu Uji Browser'), 'Guest persists after full reload and search');
  const downloadPath = '.cache/browser-check/downloads';
  await rm(downloadPath, { recursive: true, force: true });
  await mkdir(downloadPath, { recursive: true });
  const cdp = await page.createCDPSession();
  await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath });
  await page.click('.page-heading .button--secondary');
  await sleep(900);
  const downloads = (await readdir(downloadPath)).filter((name) => name.endsWith('.csv'));
  assert(downloads.length === 1, 'CSV export downloads one file');
  const csv = await readFile(`${downloadPath}/${downloads[0]}`, 'utf8');
  assert(csv.includes('Tamu Uji Browser') && !csv.includes('Bapak Aang'), 'CSV export contains only the filtered guest');

  await page.goto(`${base}/app/themes`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.theme-card-grid', { timeout: 20000 });
  assert(await page.$$eval('.theme-card', (cards) => cards.length) === 4, 'Theme gallery filters wedding category plus universal Free theme');
  await page.click('button[aria-label="Buka preview Burgundy"]');
  await page.waitForSelector('.theme-detail');
  assert(await page.$$eval('.theme-preview-tabs button', (tabs) => tabs.length) === 4, 'Every theme exposes four independent preview modes');
  assert(await page.$eval('.theme-detail__footer button', (button) => button.disabled), 'Free account can preview but cannot apply Premium');
  await page.click('.theme-preview-tabs button:last-child');
  await page.waitForSelector('.theme-preview__signage canvas');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.modal', { hidden: true });
  await page.click('button[aria-label="Buka preview Clean Ivory"]');
  await page.waitForSelector('.theme-detail__footer button:not([disabled])');
  await page.click('.theme-detail__footer button');
  await page.waitForSelector('.modal', { hidden: true, timeout: 15000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('.theme-card--active')?.textContent?.includes('Clean Ivory'), { timeout: 20000 });
  assert((await page.$eval('.theme-card--active', (card) => card.innerText)).includes('Clean Ivory'), 'Free theme persists after full reload');
  await sleep(700);
  await page.screenshot({ path: '.cache/browser-check/themes.png', fullPage: true });

  await page.goto(`${base}/e/nadia-bima`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.public-guest-form', { timeout: 20000 });
  assert(await page.$eval('.public-event-page', (element) => element.dataset.theme) === 'clean-ivory', 'Selected Free theme reaches the public reception page');
  await page.type('.public-guest-form input[placeholder*="nama lengkap"]', 'Tamu Publik Browser');
  await page.type('.public-guest-form textarea', 'Semoga acara berjalan lancar dan penuh berkah.');
  await page.click('.public-submit');
  await page.waitForSelector('.public-success', { timeout: 15000 });
  assert((await page.$eval('.public-success', (element) => element.innerText)).includes('Kehadiran Anda sangat berarti'), 'Public guest success confirmation');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Public page has no horizontal overflow');
  await sleep(600);
  await page.screenshot({ path: '.cache/browser-check/public-success.png', fullPage: true });
  await page.goto(`${base}/app/guests`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.guest-book-panel', { timeout: 20000 });
  assert((await page.$eval('.guest-book-panel', (panel) => panel.innerText)).includes('Tamu Uji Browser'), 'Theme changes preserve guest records');

  await page.goto(`${base}/platform`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.platform-access__card', { timeout: 20000 });
  assert(await page.evaluate(() => location.pathname === '/platform/access' && !document.querySelector('.admin-kpis')), 'Ordinary demo user cannot open Super Admin directly');
  await page.screenshot({ path: '.cache/browser-check/platform-access.png', fullPage: true });
  await page.click('.platform-access__primary');
  await page.waitForSelector('.admin-kpis', { timeout: 20000 });
  assert((await page.$eval('body', (body) => body.innerText)).includes('DATA DEMO') && (await page.$eval('body', (body) => body.innerText)).includes('CONTROL CENTER'), 'Separate Super Admin demo portal');
  await page.screenshot({ path: '.cache/browser-check/platform.png', fullPage: true });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await sleep(400);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Mobile Super Admin has no horizontal page overflow');
  await page.screenshot({ path: '.cache/browser-check/platform-mobile.png', fullPage: true });
  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await page.goto(`${base}/app`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.admin-kpis', { timeout: 20000 });
  assert(await page.evaluate(() => location.pathname === '/platform'), 'Active admin preview locks the user workspace');
  await page.evaluate(() => Array.from(document.querySelectorAll('.platform-sidebar nav button')).find((button) => button.textContent.includes('Error & issue'))?.click());
  await page.waitForSelector('.admin-error-card');
  assert((await page.$eval('.admin-error-card', (card) => card.innerText)).includes('GitHub: belum dikonfigurasi'), 'Developer portal reports GitHub status honestly');
  await page.click('.platform-exit');
  await page.waitForSelector('.stats-grid', { timeout: 20000 });
  assert(await page.evaluate(() => location.pathname === '/app' && sessionStorage.getItem('demo.platform-admin-preview') === null), 'Exiting admin preview restores the user workspace');

  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await page.goto(`${base}/app`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.stats-grid', { timeout: 20000 });
  await sleep(500);
  assert(await page.$eval('.mobile-bottom-nav', (nav) => getComputedStyle(nav).display) === 'flex', 'Mobile bottom navigation is visible');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Mobile dashboard has no horizontal page overflow');
  await page.screenshot({ path: '.cache/browser-check/mobile.png', fullPage: true });
  await page.goto(`${base}/app/themes`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.theme-card-grid', { timeout: 20000 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Android-sized theme gallery has no horizontal overflow');
  await sleep(800);
  await page.screenshot({ path: '.cache/browser-check/mobile-themes.png', fullPage: true });

  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await page.goto(`${base}/app`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.stats-grid', { timeout: 20000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await sleep(1800);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.stats-grid', { timeout: 20000 });
  await page.setOfflineMode(true);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForSelector('.stats-grid', { timeout: 20000 });
  await sleep(600);
  assert((await page.$eval('body', (body) => body.innerText)).includes('Tamu Uji Browser'), 'PWA app shell and IndexedDB data load while offline');
  await page.screenshot({ path: '.cache/browser-check/offline.png', fullPage: true });
  await page.goto(`${base}/app/themes`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('.theme-card--active')?.textContent?.includes('Clean Ivory'), { timeout: 20000 });
  assert((await page.$eval('.theme-card--active', (card) => card.innerText)).includes('Clean Ivory'), 'Selected theme and gallery remain available offline');
  await page.setOfflineMode(false);

  assert(errors.length === 0, 'No browser runtime/page errors', errors.join(' | '));
} catch (error) {
  console.error('SMOKE FAILURE', error);
  await page.setOfflineMode(false).catch(() => {});
  await page.screenshot({ path: '.cache/browser-check/failure.png', fullPage: true }).catch(() => {});
  console.error('BROWSER ERRORS', errors);
  process.exitCode = 1;
} finally {
  console.log(JSON.stringify({ results, errors }, null, 2));
  await browser.close();
}
