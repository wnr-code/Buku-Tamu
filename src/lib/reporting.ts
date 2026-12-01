import { Capacitor, registerPlugin } from '@capacitor/core';
import { publicApiUrl } from './supabase';
import packageInfo from '../../package.json';

interface NativeCrash {
  errorName: string;
  message: string;
  stack?: string;
  appVersion?: string;
}

interface NativeErrorReporter {
  consumeNativeCrash(): Promise<{ report: NativeCrash | null }>;
}

interface ErrorReport {
  fingerprint: string;
  errorName: string;
  message: string;
  stack?: string;
  route: string;
  platform: 'web' | 'pwa' | 'android';
  source: string;
  appVersion: string;
}

const NativeReporter = registerPlugin<NativeErrorReporter>('NativeErrorReporter');
const STORAGE_KEY = 'bukutamu:error-outbox:v1';
const reporterSecret = import.meta.env.VITE_ERROR_REPORTER_SECRET || '';
let initialized = false;
let flushing = false;

export function sanitizeDiagnostic(value: unknown, maxLength = 600): string {
  const withoutControls = Array.from(String(value || 'Unknown error'), (character) => {
    const code = character.charCodeAt(0);
    return code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31) ? '' : character;
  }).join('');
  return withoutControls
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[redacted-token]')
    .replace(/((?:password|token|secret|authorization|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[redacted]')
    .replace(/(https?:\/\/[^\s?]+)\?[^\s]+/g, '$1?[redacted-query]')
    .slice(0, maxLength);
}

function currentPlatform(): ErrorReport['platform'] {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') return 'android';
  return window.matchMedia('(display-mode: standalone)').matches ? 'pwa' : 'web';
}

function readOutbox(): ErrorReport[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(value) ? value.filter((item) => item && typeof item.fingerprint === 'string' && typeof item.message === 'string').slice(-5) : [];
  } catch { return []; }
}

function writeOutbox(reports: ErrorReport[]): void {
  try {
    if (reports.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(reports.slice(-5)));
    else localStorage.removeItem(STORAGE_KEY);
  } catch { /* Storage failure must never affect guest entry. */ }
}

async function fingerprint(report: Omit<ErrorReport, 'fingerprint'>): Promise<string> {
  const input = [report.errorName, report.message, report.route, report.platform, report.source].join('|');
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function reportError(error: unknown, source = 'manual', explicit?: Partial<NativeCrash>): Promise<void> {
  try {
    const candidate = error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'Unexpected application error');
    const route = window.location.pathname.slice(0, 240) || '/';
    const base = {
      errorName: sanitizeDiagnostic(explicit?.errorName || candidate.name || 'Error', 120),
      message: sanitizeDiagnostic(explicit?.message || candidate.message, 600),
      stack: sanitizeDiagnostic(explicit?.stack || candidate.stack || '', 5000) || undefined,
      route,
      platform: currentPlatform(),
      source: sanitizeDiagnostic(source, 40).replace(/[^a-zA-Z0-9:_-]/g, '-').slice(0, 40) || 'manual',
      appVersion: sanitizeDiagnostic(explicit?.appVersion || packageInfo.version, 50),
    };
    const report: ErrorReport = { ...base, fingerprint: await fingerprint(base) };
    const outbox = readOutbox();
    const index = outbox.findIndex((item) => item.fingerprint === report.fingerprint);
    if (index >= 0) outbox.splice(index, 1);
    outbox.push(report);
    writeOutbox(outbox);
    void flushErrorReports();
  } catch { /* Diagnostics are deliberately fail-safe. */ }
}

export async function flushErrorReports(): Promise<void> {
  if (flushing || !navigator.onLine) return;
  const outbox = readOutbox();
  const report = outbox[0];
  if (!report) return;
  flushing = true;
  try {
    const response = await fetch(`${publicApiUrl}/api/errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(reporterSecret ? { Authorization: `ErrorReporter ${reporterSecret}` } : {}) },
      body: JSON.stringify(report),
    });
    if (response.ok) {
      const latest = readOutbox();
      writeOutbox(latest.filter((item) => item.fingerprint !== report.fingerprint));
      flushing = false;
      void flushErrorReports();
      return;
    }
  } catch { /* Keep the bounded outbox for the next online event. */ }
  flushing = false;
}

async function consumeNativeCrash(): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  try {
    const { report } = await NativeReporter.consumeNativeCrash();
    if (report) await reportError(new Error(report.message), 'native-crash', report);
  } catch { /* Older Android builds simply do not expose this optional plugin. */ }
}

export function initializeErrorReporting(): void {
  if (initialized) return;
  initialized = true;
  window.addEventListener('error', (event) => {
    void reportError(event.error || event.message, 'window');
  });
  window.addEventListener('unhandledrejection', (event) => {
    void reportError(event.reason, 'unhandled-rejection');
  });
  window.addEventListener('online', () => { void flushErrorReports(); });
  void consumeNativeCrash();
  void flushErrorReports();
}
