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
const readDemoEventSettings = () => page.evaluate(() => new Promise((resolve, reject) => {
  const request = indexedDB.open('buku-tamu-local-v1');
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const database = request.result;
    const read = database.transaction('events', 'readonly').objectStore('events').get('demo-event-nadia-bima');
    read.onerror = () => reject(read.error);
    read.onsuccess = () => {
      const event = read.result;
      database.close();
      resolve(event ? Object.fromEntries(['name', 'type', 'organizer', 'startsAt', 'endsAt', 'location', 'description', 'publicSlug', 'status', 'selfServiceEnabled', 'photoUrl', 'photoMediaId', 'profiles'].map((key) => [key, event[key]])) : null);
    };
  };
}));
// Keep the dashboard fixture deterministic after the second active demo event
// was introduced; time-based auto-selection otherwise changes throughout the day.
await page.evaluateOnNewDocument(() => localStorage.setItem('bukutamu.selected-event.demo-owner-rani', 'demo-event-nadia-bima'));
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => { if (message.type() === 'error' && !message.text().includes('ERR_INTERNET_DISCONNECTED')) errors.push(`console: ${message.text()}`); });

try {
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.stats-grid', { timeout: 30000 });
  await sleep(1200);
  const dashboardText = await page.$eval('body', (body) => body.innerText);
  assert(dashboardText.includes('Pernikahan Nadia & Bima') && dashboardText.includes('Total entri tamu'), 'Dashboard demo renders');
  const webWelcomeActions = await page.$eval('.welcome-actions', (actions) => ({
    labels: actions.innerText,
    publicLink: actions.querySelector('a[href^="/e/"]')?.getAttribute('href') || null,
  }));
  assert(webWelcomeActions.labels.includes('Halaman tamu') && webWelcomeActions.labels.includes('Bagikan QR') && Boolean(webWelcomeActions.publicLink), 'Web dashboard keeps its public guest-page and QR actions', JSON.stringify(webWelcomeActions));
  const sidebarPlan = await page.$eval('.plan-card', (card) => card.innerText);
  assert(sidebarPlan.includes('Paket Free') && sidebarPlan.includes('Demo') && sidebarPlan.includes('kuota production tidak diterapkan'), 'Sidebar plan uses entitlement and labels demo quota honestly', sidebarPlan);
  await page.screenshot({ path: '.cache/browser-check/dashboard.png', fullPage: true });
  await page.goto(`${base}/app/settings`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.settings-page', { timeout: 20000 });
  await page.evaluate(() => Array.from(document.querySelectorAll('.settings-tabs button')).find((button) => button.textContent.includes('Paket & data'))?.click());
  await page.waitForSelector('.current-plan-card');
  const planText = await page.$eval('.current-plan-card', (card) => card.innerText);
  assert(planText.includes('Akses acara: Free') && planText.includes('Modern Green · tema Free universal') && planText.includes('kuota production tidak diterapkan') && planText.includes('Kuota Free berisi 50 tamu') && !planText.includes('/2 acara'), 'Plan settings show the Free theme and guest allowance without a package event cap', planText);
  await page.waitForSelector('.payment-entitlement-status');
  const quotaStatus = await page.$eval('.payment-entitlement-status', (status) => status.innerText);
  assert(quotaStatus.includes('Data demo') && quotaStatus.includes('server tidak dihubungi'), 'Quota status does not claim server verification in demo mode', quotaStatus);
  await page.evaluate(() => Array.from(document.querySelectorAll('.settings-tabs button')).find((button) => button.textContent.includes('Profil saya'))?.click());
  await page.waitForSelector('button[aria-label="Peringatan sinkronisasi otomatis"]');
  await page.click('button[aria-label="Peringatan sinkronisasi otomatis"]');
  assert(await page.$eval('button[aria-label="Peringatan sinkronisasi otomatis"]', (toggle) => toggle.getAttribute('aria-checked')) === 'false', 'Automatic sync warning preference can be disabled');
  assert(await page.evaluate(() => localStorage.getItem('bukutamu.sync-failure-notifications.demo-owner-rani')) === '0', 'Sync warning preference persists per account');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('button[aria-label="Peringatan sinkronisasi otomatis"]', { timeout: 20000 });
  assert(await page.$eval('button[aria-label="Peringatan sinkronisasi otomatis"]', (toggle) => toggle.getAttribute('aria-checked')) === 'false', 'Sync warning preference survives a full reload');
  await page.click('button[aria-label="Peringatan sinkronisasi otomatis"]');
  await page.goto(`${base}/app`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.stats-grid', { timeout: 20000 });
  await page.click('.sidebar-user');
  await page.waitForSelector('.user-menu');
  assert(await page.$('.user-menu a[href="/platform"]') === null, 'User menu has no Super Admin entry');
  await page.click('.sidebar-user');
  await page.click('button[aria-label="Tampilkan QR acara"]');
  await page.waitForSelector('.qr-modal');
  assert(await page.$eval('.qr-code', (qr) => qr.dataset.qrValue?.endsWith('/e/nadia-bima#formulir')), 'QR code links directly to the guest form anchor');
  const modalA11y = await page.$eval('.modal', (modal) => {
    const titleId = modal.getAttribute('aria-labelledby') || '';
    const descriptionId = modal.getAttribute('aria-describedby') || '';
    return {
      title: document.getElementById(titleId)?.textContent,
      description: document.getElementById(descriptionId)?.textContent,
      uniqueTitle: titleId !== 'modal-title' && document.querySelectorAll(`[id="${titleId}"]`).length === 1,
    };
  });
  assert(modalA11y.title === 'Bagikan buku tamu' && modalA11y.description === 'Tamu dapat mengisi tanpa membuat akun.' && modalA11y.uniqueTitle, 'Modal exposes a unique accessible title and description');
  await page.waitForFunction(() => document.querySelector('.modal')?.contains(document.activeElement));
  assert(await page.$eval('.modal', (modal) => modal.contains(document.activeElement)), 'Modal moves keyboard focus inside the dialog');
  await page.evaluate(() => {
    const focusable = Array.from(document.querySelectorAll('.modal a[href], .modal button:not([disabled])')).filter((element) => element.getClientRects().length > 0);
    focusable[focusable.length - 1]?.focus();
  });
  await page.keyboard.press('Tab');
  assert(await page.evaluate(() => {
    const focusable = Array.from(document.querySelectorAll('.modal a[href], .modal button:not([disabled])')).filter((element) => element.getClientRects().length > 0);
    return document.activeElement === focusable[0];
  }), 'Tab wraps from the last dialog control to the first');
  await page.keyboard.down('Shift');
  try {
    await page.keyboard.press('Tab');
  } finally {
    await page.keyboard.up('Shift');
  }
  assert(await page.evaluate(() => {
    const focusable = Array.from(document.querySelectorAll('.modal a[href], .modal button:not([disabled])')).filter((element) => element.getClientRects().length > 0);
    return document.activeElement === focusable[focusable.length - 1];
  }), 'Shift+Tab wraps from the first dialog control to the last');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.modal', { hidden: true });
  assert(await page.$eval('button[aria-label="Tampilkan QR acara"]', (button) => document.activeElement === button), 'Closing a modal restores focus to its opener');

  await page.click('.topbar-add');
  await page.waitForSelector('.modal form');
  await page.waitForFunction(() => document.activeElement?.matches('.modal input[placeholder*="Keluarga Bapak"]'));
  assert(await page.$eval('.modal input[placeholder*="Keluarga Bapak"]', (input) => document.activeElement === input), 'Form modal preserves its explicit initial field focus');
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

  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('buku-tamu-local-v1');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const now = new Date().toISOString();
      const eventId = 'revoked-browser-event';
      const payload = { id: 'recovery-browser-guest', eventId, ownerId: 'demo-owner-rani', idempotencyKey: 'recovery-browser-guest', guestName: 'Tamu Terisolasi Browser', origin: '', attendeeCount: 1, inputMethod: 'staff', arrivedAt: now, createdAt: now, syncStatus: 'PENDING' };
      const write = database.transaction('outbox', 'readwrite').objectStore('outbox').add({ id: 'recovery-browser-outbox', ownerId: 'demo-owner-rani', eventId, deviceId: localStorage.getItem('bukutamu.device-id'), operation: 'guest.insert', payload, status: 'PENDING', attempts: 0, nextAttemptAt: now, createdAt: now, updatedAt: now });
      write.onerror = () => reject(write.error);
      write.onsuccess = () => { database.close(); resolve(true); };
    };
  }));
  await page.goto(`${base}/app/settings`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.settings-page', { timeout: 20000 });
  await page.evaluate(() => Array.from(document.querySelectorAll('.settings-tabs button')).find((button) => button.textContent.includes('Offline & sinkronisasi'))?.click());
  await page.waitForSelector('.offline-recovery', { timeout: 15000 });
  assert((await page.$eval('.offline-recovery', (panel) => panel.innerText)).includes('Tamu Terisolasi Browser'), 'Revoked-event outbox appears in the recovery UI');
  assert(await page.$eval('.recovery-actions .button--danger', (button) => button.disabled), 'Quarantined queue deletion is locked before JSON export');
  assert((await page.$eval('.storage-persistence', (panel) => panel.innerText)).includes('Perlindungan penyimpanan browser'), 'Browser persistence status is visible without assuming a guarantee');
  await page.click('.recovery-actions .button--secondary');
  await sleep(900);
  const recoveryDownloads = (await readdir(downloadPath)).filter((name) => name.endsWith('.json'));
  assert(recoveryDownloads.length === 1, 'Recovery export downloads one JSON file');
  const recoveryJson = JSON.parse(await readFile(`${downloadPath}/${recoveryDownloads[0]}`, 'utf8'));
  assert(recoveryJson.format === 'bukutamu.outbox-recovery' && recoveryJson.itemCount === 1 && recoveryJson.items[0].payload.guestName === 'Tamu Terisolasi Browser', 'Recovery JSON preserves the quarantined guest payload');
  assert(!(await page.$eval('.recovery-actions .button--danger', (button) => button.disabled)), 'Successful export unlocks the explicit deletion control');
  // The export toast can cover the right-hand action after Puppeteer scrolls it
  // into view. Dismiss notifications instead of clicking through an overlay.
  await page.evaluate(() => document.querySelectorAll('.toast-stack button[aria-label="Tutup notifikasi"]').forEach((button) => button.click()));
  await page.click('.recovery-actions .button--danger');
  await page.waitForSelector('.modal input[placeholder="HAPUS"]');
  await page.type('.modal input[placeholder="HAPUS"]', 'HAPUS');
  await page.click('.modal .button--danger');
  await page.waitForSelector('.offline-recovery', { hidden: true, timeout: 15000 });
  const recoveredQueue = await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('buku-tamu-local-v1');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const read = database.transaction('outbox', 'readonly').objectStore('outbox').get('recovery-browser-outbox');
      read.onerror = () => reject(read.error);
      read.onsuccess = () => { database.close(); resolve(read.result || null); };
    };
  }));
  assert(recoveredQueue === null, 'Explicit HAPUS removes only the approved quarantined outbox row');

  // Give the local demo event a different compatible visual preference so the
  // browser test can exercise an actual Free-theme change and its confirmation.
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

  await page.goto(`${base}/app/themes`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.theme-card-grid', { timeout: 20000 });
  assert(await page.$$eval('.theme-card', (cards) => cards.length) === 5 && (await page.$eval('.theme-gallery-meta', (meta) => meta.innerText)).includes('1 tema Free · 14 tema Premium'), 'Theme gallery shows compatible themes and the single-Free/14-Premium policy');
  await page.select('select[aria-label="Kategori tema"]', 'Semua');
  assert(await page.$$eval('.theme-card', (cards) => cards.length) === 5 && await page.$('[data-theme-id="sky-blue-joy"]') === null, 'The all-category filter never reveals designs incompatible with the selected wedding');
  const themeSearch = 'input[aria-label="Cari nama tema..."]';
  await page.type(themeSearch, 'Royal Gold');
  assert(await page.$$eval('.theme-card', (cards) => cards.length) === 1 && await page.$('[data-theme-id="royal-gold"]') !== null, 'Theme name search returns the matching compatible design');
  await page.click(themeSearch);
  await page.keyboard.down('Control');
  await page.keyboard.press('A');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  await page.type(themeSearch, 'Sky Blue');
  assert(await page.$$('.theme-card').then((cards) => cards.length) === 0, 'Name search cannot surface a theme incompatible with the selected event');
  await page.click(themeSearch);
  await page.keyboard.down('Control');
  await page.keyboard.press('A');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  await page.click('.theme-tier-filter button:nth-child(3)');
  assert(await page.$$eval('.theme-card', (cards) => cards.length) === 4, 'Premium filter applies within the event-compatible theme set');
  await page.click('.theme-tier-filter button:nth-child(2)');
  assert(await page.$$eval('.theme-card', (cards) => cards.length) === 1 && await page.$('[data-theme-id="modern-green"]') !== null, 'Free filter keeps the one universal Modern Green theme');
  await page.click('.theme-tier-filter button:first-child');
  await page.setViewport({ width: 320, height: 720, deviceScaleFactor: 1 });
  assert(await page.$eval('.theme-card-grid', (grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length) === 2, 'Narrow 320px gallery retains a two-column theme grid');
  assert(await page.$eval('.theme-card__preview .theme-preview', (preview) => preview.getBoundingClientRect().height >= 250) && await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Narrow mobile cards keep tall live previews without horizontal overflow');
  await page.$eval('[data-theme-id="burgundy-heritage"] .theme-card__preview', (button) => { button.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); button.click(); });
  await page.waitForSelector('.theme-detail');
  assert(await page.$eval('.modal:has(.theme-detail)', (modal) => Math.round(modal.getBoundingClientRect().width)) === 320 && await page.$eval('.modal:has(.theme-detail)', (modal) => Math.round(modal.getBoundingClientRect().height)) === 720, 'Theme detail opens as a full-screen mobile preview workspace');
  assert(await page.$$eval('.theme-preview-tabs button', (tabs) => tabs.length) === 4, 'Every theme exposes four independent preview modes');
  const themeDetailText = (await page.$eval('.theme-detail__info', (detail) => detail.innerText)).toLocaleLowerCase('id-ID');
  assert(themeDetailText.includes('cocok untuk') && themeDetailText.includes('palet warna') && themeDetailText.includes('dm serif display') && themeDetailText.includes('plus jakarta sans') && themeDetailText.includes('ornamen') && themeDetailText.includes('fitur tema'), 'Theme detail exposes suitability, palette, typography, ornaments, and features');
  assert(await page.$eval('.theme-detail__footer button', (button) => button.disabled && button.innerText.includes('Tidak tersedia di demo')), 'Free account can preview locked Premium themes, while demo-only purchase restore stays disabled and honest');
  await page.click('.theme-preview-tabs button:last-child');
  await page.waitForSelector('.theme-preview__signage canvas');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.modal', { hidden: true });
  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await page.click('[data-theme-id="modern-green"] .theme-card__preview');
  await page.waitForSelector('.theme-detail');
  const eventSettingsBeforeApply = await readDemoEventSettings();
  const activeThemeBeforeConfirm = await page.$eval('.theme-active-summary strong', (label) => label.innerText);
  const applyButton = '.theme-detail__footer button:not([disabled])';
  await page.waitForSelector(applyButton, { timeout: 15000 });
  await page.click(applyButton);
  await page.waitForSelector('.theme-apply-confirmation');
  assert((await page.$eval('.theme-apply-confirmation', (confirmation) => confirmation.innerText)).includes('Data acara tetap aman') && (await page.$eval('.theme-active-summary strong', (label) => label.innerText)) === activeThemeBeforeConfirm, 'Applying a theme requires confirmation and leaves the active theme unchanged beforehand');
  await page.click('.theme-apply-confirmation button:first-of-type');
  await page.waitForSelector('.theme-detail');
  await page.click(applyButton);
  await page.waitForSelector('.theme-apply-confirmation');
  await page.click('.theme-apply-confirmation button:last-child');
  await page.waitForSelector('.modal', { hidden: true, timeout: 15000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('.theme-card--active')?.textContent?.includes('Modern Green'), { timeout: 20000 });
  assert((await page.$eval('.theme-card--active', (card) => card.innerText)).includes('Modern Green'), 'The single Free theme persists after full reload');
  const eventSettingsAfterApply = await readDemoEventSettings();
  assert(JSON.stringify(eventSettingsAfterApply) === JSON.stringify(eventSettingsBeforeApply), 'Applying a theme preserves event details, settings, profiles, and media references');
  await sleep(700);
  await page.screenshot({ path: '.cache/browser-check/themes.png', fullPage: true });

  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await page.goto(`${base}/e/nadia-bima`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.public-guest-form', { timeout: 20000 });
  assert(await page.$eval('.public-event-page', (element) => element.dataset.theme) === 'modern-green', 'Selected Free theme reaches the public reception page');
  assert(await page.$('.public-purpose-options') === null && await page.$('.public-optional-details') === null, 'Public form starts with only the short identity step');
  await page.screenshot({ path: '.cache/browser-check/public-mobile-step-one.png', fullPage: true });
  await page.setViewport({ width: 320, height: 720, deviceScaleFactor: 1 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Small 320px guest form has no horizontal overflow');
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await page.type('.public-guest-form input[name="guestName"]', 'Tamu Publik Browser');
  await page.click('.public-next');
  await page.waitForSelector('.public-purpose-options', { timeout: 15000 });
  assert(await page.$$eval('.public-purpose-options input[name="visitPurpose"]', (options) => options.length) === 4, 'Wedding form offers four clear relationship choices');
  assert(await page.$eval('.public-purpose-options', (options) => getComputedStyle(options).gridTemplateColumns.split(' ').length) === 1, 'Mobile purpose choices remain one column');
  await page.evaluate(() => Array.from(document.querySelectorAll('.public-purpose-option')).find((option) => option.textContent.includes('Keluarga mempelai perempuan'))?.click());
  await page.click('.public-optional-details > summary');
  await page.type('.public-guest-form textarea[name="wishes"]', 'Semoga acara berjalan lancar dan penuh berkah.');
  assert(await page.$eval('.public-form-actions .public-submit', (button) => button.getBoundingClientRect().height) >= 52, 'Mobile public submit target is at least 52px high');
  await page.screenshot({ path: '.cache/browser-check/public-mobile-step-two.png', fullPage: true });
  await page.click('.public-form-actions .public-submit');
  await page.waitForSelector('.public-success', { timeout: 15000 });
  assert((await page.$eval('.public-success', (element) => element.innerText)).includes('Catatan tersimpan di mode demo'), 'Public guest demo success confirmation is explicit');
  assert((await page.$eval('.public-success', (element) => element.innerText)).includes('Keluarga mempelai perempuan'), 'Structured purpose appears in the success confirmation');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Public page has no horizontal overflow');
  await sleep(400);
  await page.screenshot({ path: '.cache/browser-check/public-success.png', fullPage: true });

  await page.goto(`${base}/e/pelayanan-desa`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.public-guest-form', { timeout: 20000 });
  await page.type('.public-guest-form input[name="guestName"]', 'Warga Uji Desa');
  await page.click('.public-next');
  await page.waitForSelector('.public-purpose-options', { timeout: 15000 });
  const villagePurposes = await page.$eval('.public-purpose-options', (options) => options.innerText);
  assert(villagePurposes.includes('Surat & administrasi') && villagePurposes.includes('Pelayanan kependudukan') && !villagePurposes.includes('mempelai'), 'Village office form adapts purposes and examples');
  await page.evaluate(() => Array.from(document.querySelectorAll('.public-purpose-option')).find((option) => option.textContent.includes('Surat & administrasi'))?.click());
  await page.click('.public-form-actions .public-submit');
  await page.waitForSelector('.public-success', { timeout: 15000 });
  assert((await page.$eval('.public-success', (element) => element.innerText)).includes('Surat & administrasi'), 'Village guest completes and confirms the selected service');
  await sleep(600);
  await page.screenshot({ path: '.cache/browser-check/public-village-success.png', fullPage: true });
  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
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
  assert(await page.$$eval('.system-health-card .health-row', (rows) => rows.length) === 4 && (await page.$eval('.system-health-card', (card) => card.innerText)).includes('Semua sistem operasional (demo)'), 'Admin overview renders the connected health panel with explicit demo status');
  await page.evaluate(() => Array.from(document.querySelectorAll('.platform-sidebar nav button')).find((button) => button.textContent.includes('Status sistem'))?.click());
  await page.waitForSelector('.system-health-card--full');
  const fullHealth = await page.$eval('.system-health-card--full', (card) => card.innerText);
  assert(await page.$$eval('.system-health-card--full .health-row', (rows) => rows.length) === 6 && fullHealth.includes('Konfigurasi KV') && fullHealth.includes('Rate limit KV'), 'Full health view includes database, Auth, Worker, R2, and KV probes');
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await sleep(400);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Mobile Super Admin has no horizontal page overflow');
  await page.screenshot({ path: '.cache/browser-check/platform-mobile.png', fullPage: true });
  await page.evaluate(() => Array.from(document.querySelectorAll('.platform-sidebar nav button')).find((button) => button.textContent.includes('Acara pengguna'))?.click());
  await page.waitForSelector('.platform-events-panel');
  await page.click('.admin-heading .button--secondary');
  await page.waitForSelector('.platform-event-table tbody tr');
  await page.waitForFunction(() => document.querySelector('.admin-toolbar')?.textContent?.includes('2 acara ditampilkan'));
  await page.type('.admin-toolbar input', 'desa');
  assert(await page.$$eval('.platform-event-table tbody tr', (rows) => rows.length) === 1, 'Super Admin can search user events');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Mobile event administration stays inside the viewport');
  await page.click('.platform-events-panel .admin-delete-button');
  await page.waitForSelector('.admin-deletion-warning');
  assert(await page.$eval('.modal .button--danger', (button) => button.disabled), 'Irreversible event deletion requires typed confirmation');
  await page.type('.modal input[placeholder="HAPUS"]', 'HAPUS');
  assert(!(await page.$eval('.modal .button--danger', (button) => button.disabled)), 'Typed HAPUS enables explicit event deletion');
  await page.screenshot({ path: '.cache/browser-check/platform-delete-event-mobile.png', fullPage: true });
  await page.click('.modal button[aria-label="Tutup dialog"]');
  await page.evaluate(() => Array.from(document.querySelectorAll('.platform-sidebar nav button')).find((button) => button.textContent.includes('Pengguna & paket'))?.click());
  await page.waitForSelector('.admin-user-table');
  const accountDelete = await page.$('.admin-user-table .admin-delete-button:not([disabled])');
  assert(Boolean(accountDelete), 'Eligible user account has an explicit delete control');
  await accountDelete.click();
  await page.waitForSelector('.admin-deletion-warning');
  assert((await page.$eval('.modal', (modal) => modal.innerText)).includes('Auth user') && (await page.$eval('.modal', (modal) => modal.innerText)).includes('tidak dapat dibatalkan'), 'Account deletion explains Auth and irreversible data removal');
  assert(await page.$eval('.modal .button--danger', (button) => button.disabled), 'Account deletion also requires HAPUS');
  await page.screenshot({ path: '.cache/browser-check/platform-delete-account-mobile.png', fullPage: true });
  await page.keyboard.press('Escape');
  await page.waitForSelector('.modal', { hidden: true });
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

  await page.goto(`${base}/app/settings`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.settings-page', { timeout: 20000 });
  await page.evaluate(() => { document.documentElement.dataset.appPlatform = 'android'; });
  const androidSettingsTabs = await page.evaluate(() => {
    const tabs = document.querySelector('.settings-tabs');
    const buttons = Array.from(document.querySelectorAll('.settings-tabs > button'));
    return { display: tabs ? getComputedStyle(tabs).display : '', count: buttons.length, allVisible: buttons.every((button) => button.getBoundingClientRect().height > 0), pageWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth };
  });
  assert(androidSettingsTabs.display === 'grid' && androidSettingsTabs.count === 4 && androidSettingsTabs.allVisible && androidSettingsTabs.pageWidth <= androidSettingsTabs.viewportWidth, 'Android settings exposes all four sections without horizontal scrolling', JSON.stringify(androidSettingsTabs));
  await page.evaluate(() => Array.from(document.querySelectorAll('.settings-tabs button')).find((button) => button.textContent.includes('Paket & data'))?.click());
  await page.waitForSelector('.current-plan-card');
  await sleep(350);
  const nativeSettingsLayout = await page.evaluate(() => {
    const content = document.querySelector('.page-content');
    const nav = document.querySelector('.mobile-bottom-nav');
    const navRect = nav?.getBoundingClientRect();
    return {
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      pageOverflowY: content ? getComputedStyle(content).overflowY : '',
      pageCanScroll: Boolean(content && content.scrollHeight > content.clientHeight),
      navFixed: nav ? getComputedStyle(nav).position === 'fixed' : false,
      navBottomGap: navRect ? Math.abs(window.innerHeight - navRect.bottom) : Infinity,
      documentScrollTop: document.scrollingElement?.scrollTop ?? 0,
    };
  });
  assert(nativeSettingsLayout.documentWidth <= nativeSettingsLayout.viewportWidth, 'Android settings plan has no horizontal overflow', JSON.stringify(nativeSettingsLayout));
  assert(nativeSettingsLayout.pageOverflowY === 'auto' && nativeSettingsLayout.pageCanScroll && nativeSettingsLayout.navFixed && nativeSettingsLayout.navBottomGap <= 1 && nativeSettingsLayout.documentScrollTop === 0, 'Android shell scrolls the page region independently above a fixed bottom navigation', JSON.stringify(nativeSettingsLayout));
  await page.screenshot({ path: '.cache/browser-check/android-settings-plan-390.png', fullPage: true });
  await page.setViewport({ width: 320, height: 720, deviceScaleFactor: 1 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Android plan card stays within a narrow 320px viewport');
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await page.evaluate(() => { const content = document.querySelector('.page-content'); if (content) content.scrollTop = 240; });
  await page.evaluate(() => Array.from(document.querySelectorAll('.settings-tabs button')).find((button) => button.textContent.includes('Profil saya'))?.click());
  await page.waitForFunction(() => document.querySelector('.page-content')?.scrollTop === 0);
  await page.evaluate(() => { const content = document.querySelector('.page-content'); if (content) content.scrollTop = 240; });
  await page.click('.mobile-bottom-nav a[href="/app/events"]');
  await page.waitForSelector('.events-page', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('.page-content')?.scrollTop === 0);
  assert(await page.evaluate(() => document.scrollingElement?.scrollTop === 0), 'Route changes reset the Android page-content scroll without scrolling the document');
  const androidNavigation = await page.$$eval('.mobile-bottom-nav > a', (links) => links.map((link) => link.textContent?.trim() || ''));
  assert(androidNavigation.length === 5 && androidNavigation.some((label) => label.includes('Pengaturan')), 'Android bottom navigation has five core destinations', androidNavigation.join(' · '));
  await page.click('.mobile-bottom-nav a[href="/app"]');
  await page.waitForSelector('.dashboard-shortcuts', { timeout: 20000 });
  const androidDashboardActions = await page.$eval('.welcome-actions', (actions) => actions.innerText);
  assert(androidDashboardActions.includes('Catat tamu') && androidDashboardActions.includes('Bagikan QR') && !androidDashboardActions.includes('Halaman tamu'), 'Android dashboard prioritizes guest entry and QR actions');
  await page.click('.topbar-add');
  await page.waitForSelector('.guest-entry-core', { timeout: 15000 });
  assert(await page.$('.guest-extra-fields:not([open])'), 'Android staff form starts with optional details collapsed');
  await page.click('.guest-extra-fields > summary');
  await page.waitForFunction(() => document.querySelector('.guest-extra-fields')?.open === true);
  assert(await page.$eval('.guest-extra-fields', (details) => details.innerText.includes('Nomor WhatsApp') && details.innerText.includes('Ucapan / doa')), 'Android staff form keeps optional details accessible on demand');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.modal', { hidden: true });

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
  await page.waitForFunction(() => document.querySelector('.theme-card--active')?.textContent?.includes('Modern Green'), { timeout: 20000 });
  assert((await page.$eval('.theme-card--active', (card) => card.innerText)).includes('Modern Green'), 'Selected Free theme and gallery remain available offline');

  await page.goto(`${base}/e/pelayanan-desa`, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForSelector('.public-guest-form', { timeout: 20000 });
  const offlineDiagnostic = await page.evaluate(() => ({ online: navigator.onLine, href: location.href, banner: document.querySelector('.public-offline')?.textContent || null }));
  assert(offlineDiagnostic.online === false, 'Browser is actually offline before public submission', JSON.stringify(offlineDiagnostic));
  await page.waitForSelector('.public-offline', { timeout: 15000 });
  await page.type('.public-guest-form input[name="guestName"]', 'Warga Offline Browser');
  await page.click('.public-next');
  await page.waitForSelector('.public-purpose-options', { timeout: 15000 });
  await page.evaluate(() => document.querySelector('.public-purpose-option')?.click());
  await page.click('.public-form-actions .public-submit');
  await page.waitForSelector('.public-success', { timeout: 15000 });
  assert((await page.$eval('.public-success', (success) => success.innerText)).includes('Menunggu sinkronisasi'), 'Public guest can complete the form and receive an offline queued confirmation');
  const offlineQueue = await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('buku-tamu-local-v1');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const read = database.transaction('outbox', 'readonly').objectStore('outbox').getAll();
      read.onerror = () => reject(read.error);
      read.onsuccess = () => {
        const item = read.result.find((entry) => entry.payload?.guestName === 'Warga Offline Browser');
        resolve(item ? { id: item.payload.id, key: item.payload.idempotencyKey, status: item.status, purpose: item.payload.visitPurpose } : null);
        database.close();
      };
    };
  }));
  assert(offlineQueue?.status === 'PENDING' && offlineQueue.id === offlineQueue.key && offlineQueue.purpose === 'Surat & administrasi', 'Offline IndexedDB queue preserves matching replay IDs and structured purpose');
  await page.screenshot({ path: '.cache/browser-check/public-offline-success.png', fullPage: true });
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
