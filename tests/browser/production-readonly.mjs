import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import { mkdir, writeFile } from 'node:fs/promises';

// Run against the production bundle served by production-proxy.mjs. This audit is
// deliberately read-only: it never fills or submits a real guest form, and aborts
// every non-GET browser request as a second line of defence.
const base = process.env.PRODUCTION_SMOKE_BASE || 'http://127.0.0.1:4175';
const slugs = (process.env.PRODUCTION_PUBLIC_SLUGS || 'ja-far-iklimah,desa-wanasigra')
  .split(',').map((slug) => slug.trim()).filter((slug) => /^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/.test(slug));
if (!slugs.length) throw new Error('PRODUCTION_PUBLIC_SLUGS must contain at least one valid public event slug.');
const output = process.env.PRODUCTION_SMOKE_OUTPUT || '.cache/production-readonly';
await mkdir(output, { recursive: true });

chromium.setGraphicsMode = false;
const browser = await puppeteer.launch({
  args: [...chromium.args, '--no-sandbox', '--disable-dev-shm-usage'],
  executablePath: await chromium.executablePath(),
  headless: true,
  protocolTimeout: 120000,
});
const results = [];
const failures = [];
const httpDiagnostics = [];
let activePage;
let crashDiagnostics = null;

try {
  for (const slug of slugs) {
    const page = await browser.newPage();
    activePage = page;
    // The first page can install the PWA service worker; bypass it for this
    // network audit so every slug must fetch its current production API payload.
    await page.setBypassServiceWorker(true);
    await page.setCacheEnabled(false);
    await page.setRequestInterception(true);
    const writes = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET' && request.method() !== 'HEAD') {
        writes.push(`${request.method()} ${request.url()}`);
        void request.abort('blockedbyclient');
      } else void request.continue();
    });
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const errors = [];
    const httpErrors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (response) => {
      if (response.status() >= 400) {
        httpErrors.push(`${response.status()} ${response.url()}`);
        httpDiagnostics.push({ url: response.url(), status: response.status(), cfRay: response.headers()['cf-ray'] || null });
      }
    });
    // Register the waiter before navigation and await both the response and its
    // JSON body. A fire-and-forget response.json() can race result construction
    // when rendering the next event, producing a false "payload missing" failure.
    const apiResponsePromise = page.waitForResponse((response) => {
      try {
        return response.request().method() === 'GET'
          && new URL(response.url()).pathname === `/api/public/events/${slug}`;
      } catch {
        return false;
      }
    }, { timeout: 30000 })
      .then((response) => ({ response }))
      .catch((error) => ({ error: error instanceof Error ? error.message : String(error) }));
    await page.goto(`${base}/e/${slug}`, { waitUntil: 'networkidle0', timeout: 90000 });
    await page.waitForSelector('.public-guest-form', { timeout: 30000 });
    const { response: apiResponse, error: apiResponseWaitError } = await apiResponsePromise;
    let apiPayload;
    let apiResponseJsonError = null;
    if (apiResponse) {
      try {
        apiPayload = await apiResponse.json();
      } catch (error) {
        apiResponseJsonError = error instanceof Error ? error.message : String(error);
      }
    }
    await page.evaluate(async () => {
      await Promise.all(Array.from(document.images).map((image) => image.complete ? Promise.resolve() : new Promise((resolve) => {
        image.addEventListener('load', resolve, { once: true });
        image.addEventListener('error', resolve, { once: true });
      })));
    });
    const audit = await page.evaluate(() => {
      const visible = (element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
      };
      const textElements = Array.from(document.querySelectorAll('p,label,span,strong,h1,h2,h3,h4,small,button,a,input,textarea'))
        .filter((element) => visible(element) && element.textContent?.trim());
      const fontSizes = textElements.map((element) => ({
        tag: element.tagName, className: String(element.className), size: Number.parseFloat(getComputedStyle(element).fontSize),
      }));
      const smallControls = Array.from(document.querySelectorAll('button:not(.toggle),a.button'))
        .filter(visible)
        .map((element) => ({ className: element.className, height: element.getBoundingClientRect().height }))
        .filter((item) => item.height < 44);
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        minFont: Math.min(...fontSizes.map((item) => item.size)),
        tooSmall: fontSizes.filter((item) => item.size < 12),
        smallControls,
        inputs: Array.from(document.querySelectorAll('input,textarea')).filter(visible)
          .map((element) => Number.parseFloat(getComputedStyle(element).fontSize)),
        brokenImages: Array.from(document.images).filter((image) => image.src && (!image.complete || image.naturalWidth === 0)).map((image) => image.src),
        title: document.querySelector('h1')?.textContent || '',
      };
    });
    await page.screenshot({ path: `${output}/${slug}-390.png`, fullPage: true });
    await page.setViewport({ width: 320, height: 720, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const narrowOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    await page.screenshot({ path: `${output}/${slug}-320.png`, fullPage: true });
    const result = {
      slug,
      apiResponse: {
        observed: Boolean(apiResponse),
        status: apiResponse?.status() ?? null,
        url: apiResponse?.url() ?? null,
        error: apiResponseJsonError || apiResponseWaitError || null,
      },
      productionPayload: {
        received: Boolean(apiPayload),
        uuid: typeof apiPayload?.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(apiPayload.id),
        active: apiPayload?.status === 'active',
        selfServiceSettingValid: typeof apiPayload?.selfServiceEnabled === 'boolean',
        selfServiceEnabled: typeof apiPayload?.selfServiceEnabled === 'boolean' ? apiPayload.selfServiceEnabled : null,
      },
      ...audit,
      narrowOverflow,
      errors,
      httpErrors,
      writes,
    };
    results.push(result);
    if (!result.apiResponse.observed) failures.push(`${slug}: public event API response not observed${result.apiResponse.error ? ` (${result.apiResponse.error})` : ''}`);
    else if (result.apiResponse.status !== 200) failures.push(`${slug}: public event API returned HTTP ${result.apiResponse.status}`);
    else if (result.apiResponse.error) failures.push(`${slug}: public event API response was not valid JSON (${result.apiResponse.error})`);
    else if (!result.productionPayload.received || !result.productionPayload.uuid || !result.productionPayload.active || !result.productionPayload.selfServiceSettingValid) failures.push(`${slug}: invalid production event payload`);
    if (!result.title || result.overflow || result.narrowOverflow) failures.push(`${slug}: missing title or horizontal overflow`);
    if (result.minFont < 12 || result.tooSmall.length) failures.push(`${slug}: text below 12px`);
    if (result.smallControls.length) failures.push(`${slug}: button below 44px`);
    if (result.inputs.some((size) => size < 16)) failures.push(`${slug}: form input below 16px`);
    if (result.brokenImages.length) failures.push(`${slug}: broken production media`);
    if (result.errors.length) failures.push(`${slug}: browser runtime errors`);
    if (result.httpErrors.length) failures.push(`${slug}: HTTP errors: ${result.httpErrors.join(', ')}`);
    if (writes.length) failures.push(`${slug}: attempted a write request`);
    await page.close();
    activePage = undefined;
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  failures.push(message);
  if (activePage) {
    crashDiagnostics = {
      url: activePage.url(),
      text: await activePage.evaluate(() => document.body.innerText.slice(0, 1500)).catch(() => ''),
      httpErrors: httpDiagnostics,
    };
    await activePage.screenshot({ path: `${output}/failure.png`, fullPage: true }).catch(() => undefined);
  }
} finally {
  await writeFile(`${output}/audit.json`, JSON.stringify({ base, readOnly: true, results, failures, httpDiagnostics, crashDiagnostics }, null, 2));
  await browser.close();
}

for (const result of results) {
  const payloadPass = result.apiResponse.status === 200
    && !result.apiResponse.error
    && result.productionPayload.received
    && result.productionPayload.uuid
    && result.productionPayload.active
    && result.productionPayload.selfServiceSettingValid;
  const layoutPass = !result.overflow && !result.narrowOverflow;
  const mediaPass = result.brokenImages.length === 0;
  console.log(`${result.slug}: production payload ${payloadPass ? 'PASS' : 'FAIL'} (HTTP ${result.apiResponse.status ?? 'no response'}); 390px/320px layout ${layoutPass ? 'PASS' : 'FAIL'}; media ${mediaPass ? 'PASS' : 'FAIL'}`);
}
const diagnosticReport = { readOnly: true, results, failures, httpDiagnostics, crashDiagnostics };
console.log(`PRODUCTION_SMOKE_DIAGNOSTICS=${JSON.stringify(diagnosticReport)}`);
if (failures.length) {
  const annotation = JSON.stringify(diagnosticReport)
    .replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  process.stdout.write(`::error title=Production%20smoke%20diagnostics::${annotation}\n`);
  throw new Error(`Production read-only audit failed:\n${failures.join('\n')}`);
}
console.log(`PASS: ${results.length} real production events rendered with no write requests.`);
