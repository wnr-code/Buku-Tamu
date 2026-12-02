import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';

// Verify the actual APK ZIP, not merely android/app/src/main/assets before Gradle.
// This catches a stale Capacitor sync or a bundle assembled from different Web sources.
const apk = resolve(process.argv[2] || 'android/app/build/outputs/apk/debug/app-debug.apk');
const dist = resolve('dist');
const prefix = 'assets/public/';
const nativeFiles = new Set(['cordova.js', 'cordova_plugins.js']);
const isNativeOnly = (path) => nativeFiles.has(path) || path.startsWith('plugins/');
const entries = execFileSync('unzip', ['-Z1', apk], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
  .split('\n').filter((entry) => entry.startsWith(prefix) && !entry.endsWith('/')).map((entry) => entry.slice(prefix.length));

async function filesUnder(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(path));
    else if (entry.isFile()) files.push(relative(dist, path).split(sep).join('/'));
  }
  return files;
}

const expected = (await filesUnder(dist)).sort();
const actual = entries.filter((entry) => !isNativeOnly(entry)).sort();
const missing = expected.filter((entry) => !actual.includes(entry));
const stale = actual.filter((entry) => !expected.includes(entry));
if (missing.length || stale.length) {
  throw new Error(`APK Web asset manifest differs from dist.\nMissing: ${missing.join(', ') || 'none'}\nStale: ${stale.join(', ') || 'none'}`);
}
let bytes = 0;
for (const path of expected) {
  const web = await readFile(resolve(dist, path));
  const packaged = execFileSync('unzip', ['-p', apk, `${prefix}${path}`], { maxBuffer: 10 * 1024 * 1024 });
  if (!web.equals(packaged)) throw new Error(`APK contains stale or modified Web asset: ${path}`);
  bytes += web.length;
}
if (!expected.includes('index.html') || !expected.some((path) => /^assets\/index-.*\.js$/.test(path)) || !expected.some((path) => /^assets\/index-.*\.css$/.test(path))) {
  throw new Error('APK is missing the application HTML, JavaScript, or CSS entry point.');
}
const publicRuntime = JSON.parse(await readFile('config/public-runtime.json', 'utf8'));
const bundledJavaScript = (await Promise.all(expected.filter((path) => path.endsWith('.js')).map((path) => readFile(resolve(dist, path), 'utf8')))).join('\n');
for (const [name, value] of Object.entries(publicRuntime)) {
  if (!bundledJavaScript.includes(value)) throw new Error(`APK production runtime configuration is missing ${name}; refusing to accept a silent demo/offline build.`);
}
console.log(`PASS: APK ${apk} contains all ${expected.length} current dist files byte-for-byte (${bytes} bytes), no stale Web assets, and explicit real-data runtime configuration.`);
